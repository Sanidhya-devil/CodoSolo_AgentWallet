# AgentVault — Technical Requirements Document (TRD)

**Phase 1 + Phase 2 — Implementation Architecture & Verification**  
**Track:** W3-02 | **Team:** CodoSolo | **Author:** Sanidhya Gupta

> **Cryptography Framing:** Built for QDay's post-quantum network; EVM smart-account and transaction signatures currently use `secp256k1` ECDSA (EIP-191 / EIP-712).

---

## 1. Technical Stack

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Contracts** | Solidity `0.8.24`, OpenZeppelin `4.9.6` (`shanghai` EVM, `optimizer = true`, `runs = 1000`) | Smart account, `tUSD8`/ETH policy engine, EIP-3009/EIP-2612 deposits, guardian recovery, ERC-8004-inspired registries |
| **Contract Tooling** | Foundry (`forge`, `cast`, `anvil`) & Hardhat + Ethers.js v6 | Unit tests (`AevumAgentVault.t.sol`, `AgentVault.test.ts`), `StdInvariant` fuzzing (`AgentVaultInvariant.t.sol`), Shanghai opcode check, `DeployAevum.s.sol` |
| **Account Abstraction & Direct Execution** | ERC-4337 (`IAccount`, `IEntryPoint`, `IPaymaster`) + `executeByAgent` | UserOperation validation (`validateUserOp`) plus direct Aevum execution (`executeByAgent`) |
| **Backend API** | Python `3.12`, FastAPI, SQLite 3, `bcrypt`, HS256 JWT, `uvicorn` (`:8000`) | Authenticated policy/activity/alert persistence and protected `/api/detector/evaluate` endpoint |
| **Agent & Anomaly Detector** | Python `3.12`, `web3.py`, `eth_account`, `detector/rules.py` | On-chain attack scenario harness (`agent/run_scenarios.py`) and rule engine (`3 consecutive rejections` or `4 requests in 5.0s`) |
| **Dashboard** | React 18, TypeScript, Vite (`http://localhost:3000`), Tailwind CSS, Lucide | Owner cockpit wired to root `deployments.json`, Aevum RPC, MetaMask, and FastAPI backend |

---

## 2. Core Invariant & Validation Order

### Core Security Invariant
> **"Funds move only through valid owner authorization, an in-policy agent operation, or approved recovery."**

### Validation Order in `AgentVault.validateUserOp` & `executeByAgent`:
1. **Caller & Signer Check:**
   - `validateUserOp`: Verify `msg.sender == address(entryPoint)`. Recover signer using `ECDSA.tryRecover(ethHash, userOp.signature)` — if `RecoverError != NoError`, return `SIG_VALIDATION_FAILED` (never reverts bundler batch). Owner signature bypasses agent constraints; otherwise signer must equal active non-zero `agentKey`.
   - `executeByAgent`: Require `msg.sender == agentKey || msg.sender == owner`.
2. **Lifecycle State Checks (both paths):**
   - Reject if `agentStatus == RECOVERY_PENDING` (`RECOVERY_PENDING`).
   - Reject if `agentStatus == FROZEN` (`AGENT_FROZEN`).
   - Reject if `agentStatus == REVOKED` (`AGENT_REVOKED`).
   - Reject if `agentStatus == RECOVERED` (`AGENT_RECOVERED`).
   - Reject if `policy.agentExpiry != 0 && block.timestamp > policy.agentExpiry` (`AGENT_EXPIRED`).
3. **Payload Inspection & Policy Constraints:**
   - **Native ETH / `tQDAY` Transfers:** Check `val <= policy.perTxCap` (`TX_LIMIT_EXCEEDED`) and `currentSpend + val <= policy.dailyCap` (`DAILY_LIMIT_EXCEEDED`). If `innerFunc.length == 0`, verify `allowedRecipients[dest]` (`RECIPIENT_NOT_ALLOWED`).
   - **Contract & Token Transfers (`ERC20_TRANSFER`):**
     - Verify `allowedTargets[dest]` (`TARGET_NOT_ALLOWED`) and `allowedSelectors[dest][selector]` (`TARGET_NOT_ALLOWED` in `validateUserOp`, `SELECTOR_NOT_ALLOWED` in `executeByAgent`).
     - If selector is `0xa9059cbb` (`transfer(address,uint256)`): decode token recipient and amount; revert/block if recipient is not in `allowedRecipients` (`RECIPIENT_NOT_ALLOWED`), if amount exceeds `tokenPerTxCap` (`TX_LIMIT_EXCEEDED` event / `TOKEN_TX_LIMIT_EXCEEDED` revert), or if cumulative window spend exceeds `tokenDailyCap` (`DAILY_LIMIT_EXCEEDED` event / `TOKEN_DAILY_LIMIT_EXCEEDED` revert).
     - Unapproved ERC-20 `approve(...)` calls are rejected unless explicitly allowlisted.
4. **Atomic Accounting:** Update `policy.spentInWindow` and `tokenSpentInWindow[token]` before external calls.
5. **Prefund Settlement (`validateUserOp`):** Fulfill `missingAccountFunds` if required by `entryPoint`.

---

## 3. Key Hardening & Deposit Paths

### Cryptographic Owner Exception Flow (`executeWithApproval`)
- Authorizes a single out-of-policy action via EIP-191 signature over `(address(this), dest, value, keccak256(func), nonce, expiry, block.chainid)`.
- Uses `ECDSA.tryRecover`, checks `block.timestamp <= expiry` (`APPROVAL_EXPIRED`), and enforces `usedOwnerApprovals[approvalHash]` replay protection (`APPROVAL_ALREADY_USED`).

### Gasless Vault Funding (`depositWithAuthorization` & `depositWithPermit`)
- **EIP-3009 (`depositWithAuthorization`):** Calls `IERC3009(token).receiveWithAuthorization(...)` and emits `VaultDeposited`.
- **EIP-2612 (`depositWithPermit`):** Calls `IERC20Permit(token).permit(...)` followed by `IERC20(token).transferFrom(from, address(this), amount)` and emits `VaultDeposited`.

### State & Concurrent Recovery Guards
- **Constructor:** Enforces `_entryPoint != address(0)`, `_owner != address(0)`, distinct non-zero guardians with `_guardians[i] != _owner`.
- **`setAgentKey`:** Reverts when `agentStatus == FROZEN || agentStatus == RECOVERY_PENDING` so key rotation cannot silently clear active containment.
- **Concurrent Recovery Tracking:** Maintains `pendingRecoveryCount` (and per-request `thresholdMet` state) so vetoing or executing one recovery does not exit `RECOVERY_PENDING` while another threshold-met recovery request remains pending.

---

## 4. Paymaster Batch Atomic Reservations (`AgentVaultPaymaster.sol`)
- Implemented and tested in the Hardhat ERC-4337 unit suite (`contracts/test/AgentVault.test.ts`):
  - `validatePaymasterUserOp` reserves `1` op and `maxCost` in `reservedOps` / `reservedGasValue` before execution.
  - `postOp` releases the reservation and reconciles `actualGasCost` into `opsUsed` / `gasValueUsed`.
- **Aevum Scope:** Omitted from `contracts/script/DeployAevum.s.sol` deployment on QDay Aevum Testnet, where `executeByAgent` and gasless deposits run without an external ERC-4337 bundler/paymaster.

---

## 5. Anomaly Detector & Backend Auth Boundaries
- **Detector Rules (`detector/rules.py`):** Triggers on **`3 consecutive policy rejections`** (`THRESHOLD_EXCEEDED`) or **`4 requests in a 5.0s window`** (`BURST_RATE_EXCEEDED`).
- **On-Chain Trust Boundary:** `authorizedDetector` can only call `freezeAgent(reason)`; it cannot transfer funds, change caps/allowlists, veto/execute recovery, or call `unfreezeAgent()`.
- **Backend Security (`backend/app.py`):** Restricts `ALLOWED_ORIGINS` explicitly, enforces `SignupRequest.role in {"owner", "agent", "viewer"}`, and requires valid JWT Bearer auth on `POST /api/policy`, `POST /api/detector/evaluate`, `/api/activity` (POST), and `/api/alerts`.
