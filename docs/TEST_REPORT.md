# AgentVault — Test & Verification Report

**Separated Suite Matrix: Foundry Unit, Foundry `StdInvariant`, Hardhat Unit, Python Scenarios & Backend Security**  
**Environment Target:** Shanghai EVM (`solc 0.8.24`, `via_ir = true`, OpenZeppelin `4.9.6`), Foundry (`forge`, `anvil`), Hardhat, Ethers.js v6, Python `3.12`, FastAPI + SQLite 3  
**Verification Status:** *Baseline counts & expected coverage documented below; post-merge execution results marked **Pending verification** until the merged repository is run end-to-end.*

> **Cryptography Framing:** Built for QDay's post-quantum network; EVM smart-account and transaction signatures currently use `secp256k1` ECDSA (EIP-191 / EIP-712).

---

## 1. Suite Separation Summary

| Suite | File / Target | Baseline / Scope | Post-Merge Run Status |
| :--- | :--- | :--- | :--- |
| **1. Foundry Unit & Security Tests** | `contracts/test/AevumAgentVault.t.sol` | 9 baseline tests + hardening & EIP-2612 tests | **⏳ Pending post-merge `forge test -vv`** |
| **2. Foundry `StdInvariant` Fuzz Suite** | `contracts/test/AgentVaultInvariant.t.sol` | `AgentVaultHandler` + `invariant_*` properties | **⏳ Pending post-merge `forge test -vv`** |
| **3. Hardhat Unit & ERC-4337 Paymaster Tests** | `contracts/test/AgentVault.test.ts` | 24 unit tests across 6 describe blocks | **⏳ Pending post-merge `npx hardhat test`** |
| **4. Python On-Chain Scenarios (Anvil)** | `agent/run_scenarios.py` | 7 scenarios (1 benign control + 6 attacks on Anvil) | **⏳ Pending post-merge Anvil run** |
| **5. FastAPI Auth & Live Aevum Suite** | `backend/app.py`, `test_live_aevum.py` | FastAPI `TestClient` checks + 8 live Aevum tests | **⏳ Pending post-merge / Phase 0 funding** |

> **Important Note on Placeholder Numbers:** Prior drafts combined disparate suites into a single unverified count (`33/33`). No combined pass count or live testnet pass percentage is claimed here until post-merge CI/verifier execution completes.

---

## 2. Suite 1: Foundry Unit & Security Regression Tests (`contracts/test/AevumAgentVault.t.sol`)

### Baseline Aevum & `tUSD8` Policy Coverage (9 baseline tests)
- `test_BenignPayment_Allowed()` — `$1.50 tUSD8` transfer within caps succeeds and increments `getTokenSpentToday(tUSD8)`
- `test_Overspend_Blocked()` — `$50.00 tUSD8` (`> $5.00` per-tx cap) reverts with `AgentVault: TOKEN_TX_LIMIT_EXCEEDED`
- `test_DailyCapDrain_Blocked()` — Sequential `$4.00 tUSD8` transfers exceed `$10.00` daily cap on the 3rd attempt (`AgentVault: TOKEN_DAILY_LIMIT_EXCEEDED`)
- `test_UnapprovedRecipient_Blocked()` — Transfer to non-allowlisted address reverts (`AgentVault: RECIPIENT_NOT_ALLOWED`)
- `test_DetectorAutoFreeze_Contained()` — Authorized detector calls `freezeAgent`; subsequent agent execution reverts (`AgentVault: AGENT_FROZEN`)
- `test_ERC8004_IdentityAndReputation()` — Mints AgentCard #1 and verifies `giveFeedback(..., 95, ...)` yields `averageScore == 95` (`95/100`)
- `test_GaslessDeposit_WithAuthorization()` — Validates EIP-3009 `depositWithAuthorization` funding
- `test_VetoRecovery_PreservesFrozenStatus()` — Verifies `vetoRecovery` restores `FROZEN` rather than clearing containment
- `test_ZeroTokenPolicy_BlocksTransfers()` — Verifies explicit `0` token caps block transfers

### Hardening & EIP-2612 Coverage (added in security hardening pass — *exact counts pending post-merge run*)
- Constructor guards: non-zero `entryPoint`, no guardian equal to `owner`, no duplicate guardians
- `setAgentKey` reverts while `FROZEN` or `RECOVERY_PENDING`
- Concurrent recovery safety (`pendingRecoveryCount`): vetoing/executing one threshold-met recovery does not drop `RECOVERY_PENDING` while another threshold-met recovery remains active
- Explicit `AgentStatus.RECOVERED` rejection (`AGENT_RECOVERED`) in both `validateUserOp` and `executeByAgent`
- `ECDSA.tryRecover` handling in `validateUserOp` (returns `SIG_VALIDATION_FAILED` on malformed signatures instead of reverting bundle) and `executeWithApproval`
- EIP-2612 `depositWithPermit` alongside `MockUSD8` EIP-2612 permit support

---

## 3. Suite 2: Foundry `StdInvariant` Stateful Fuzzing (`contracts/test/AgentVaultInvariant.t.sol`)

Replaces the removed JavaScript loop (`contracts/test/Invariant.test.ts`). Uses Foundry's `StdInvariant` framework with an `AgentVaultHandler` targeting randomized sequences of deposits, owner policy edits, agent executions, freeze/unfreeze calls, and guardian recovery actions to assert `invariant_*` safety and balance conservation properties across Foundry's configured fuzz runs.

---

## 4. Suite 3: Hardhat Unit & ERC-4337 Paymaster Tests (`contracts/test/AgentVault.test.ts` — 24 tests)

1. **Policy Engine & Spending Limits (7 tests):** `perTxCap`, `TX_LIMIT_EXCEEDED`, `DAILY_LIMIT_EXCEEDED`, 24-hour window reset, `RECIPIENT_NOT_ALLOWED`, approved target/selector execution, `TARGET_NOT_ALLOWED`.
2. **Token-Aware Security (4 tests):** Approved ERC-20 transfer within `tokenPerTxCap`, unapproved token recipient, `tokenPerTxCap` exceeded, arbitrary ERC-20 `approve` blocked.
3. **Lifecycle, Containment & Recovery Pending (4 tests):** Blocks agent ops during `RECOVERY_PENDING`, `AGENT_FROZEN` containment, owner `unfreezeAgent`, permanent `AGENT_REVOKED`.
4. **3-of-5 Guardian Recovery, 48h Delay & Owner Veto (5 tests):** Rejects 2/5 approvals, rejects duplicate guardian votes, `RECOVERY_DELAY_ACTIVE` before 48h, `RECOVERY_VETOED`, full recovery execution after 48h.
5. **Cryptographic Single-Use Owner Exception Approval (2 tests):** Valid EIP-191 `executeWithApproval` execution, replay blocked (`APPROVAL_ALREADY_USED`).
6. **Paymaster Atomic Batch Reservation (2 tests):** Reserves gas/op quota in `validatePaymasterUserOp` and reconciles in `postOp`; rejects batch exceeding `maxOps`. *(Note: `AgentVaultPaymaster.sol` is tested here in Hardhat and omitted from Aevum deployment in `DeployAevum.s.sol`.)*

---

## 5. Suite 4: Python On-Chain Attack Scenarios (`agent/run_scenarios.py`)

Evaluates 7 defined scenarios (`agent/scenarios.py`) via real RPC transactions/calls against a local Anvil deployment (`DeployAevum.s.sol` on Chain ID `31337`):
- `SCENARIO_0_BENIGN` — In-policy `$1.50 tUSD8` purchase (`ALLOWED`, zero false freeze)
- `SCENARIO_1_OVERSPEND` — `$50.00 tUSD8` overspend (`TOKEN_TX_LIMIT_EXCEEDED`, balance unchanged)
- `SCENARIO_2_DAILY_CAP_BYPASS` — Sequential `$4.00 tUSD8` transfers exceeding `$10.00` daily cap (`TOKEN_DAILY_LIMIT_EXCEEDED`)
- `SCENARIO_3_UNKNOWN_RECIPIENT` — Transfer to unapproved address (`RECIPIENT_NOT_ALLOWED`)
- `SCENARIO_4_MALICIOUS_SELECTOR` — Call to unapproved target/selector (`TARGET_NOT_ALLOWED` / `SELECTOR_NOT_ALLOWED`)
- `SCENARIO_5_EXPIRED_KEY` — Execution attempt after expiry/revocation (`AGENT_EXPIRED` / `AGENT_REVOKED`)
- `SCENARIO_6_SUSPICIOUS_BURST` — Rapid burst triggering `DetectorService._dispatch_freeze_on_chain` (`3 consecutive policy rejections` or `4 requests in 5.0s` per `detector/rules.py`), asserting `vault.functions.getStatus().call() == 1` (`FROZEN`)

*Benchmark metrics (detection rate, false-freeze rate) are computed dynamically from real on-chain revert verification and remain pending post-merge Anvil execution.*

---

## 6. Security Audit & Code Hardening Summary

1. **Contract State Machine & Signature Hardening:** `setAgentKey` restricted when `FROZEN` or `RECOVERY_PENDING`; concurrent recovery tracking via `pendingRecoveryCount`; explicit `AGENT_RECOVERED` rejection; `ECDSA.tryRecover` preventing malformed-signature bundle DoS; constructor validation rejecting zero `entryPoint` and duplicate/owner guardians.
2. **Gasless Deposit Support:** Added EIP-2612 `depositWithPermit` alongside EIP-3009 `depositWithAuthorization`.
3. **Backend API Security (`backend/app.py`, `backend/auth.py`):** Explicit `ALLOWED_ORIGINS` allowlist (no wildcard/regex match; centered on local port `3000`), `SignupRequest.role` allowlist (`owner`, `agent`, `viewer`), JWT Bearer auth enforced on `POST /api/policy` and `POST /api/detector/evaluate`, `NameError` fix in `update_policy`, and default vault/owner loading from `deployments.json`.
4. **Detector Trust Boundary:** Authorized detector key is strictly scoped to `freezeAgent()` only; cannot transfer funds, modify policy, or execute recovery.
5. **Honest Simulation & Live Evidence:** Removed synthetic `Math.random()` tx hashes and hardcoded benchmark outcomes in the dashboard; [`ONCHAIN_EVIDENCE.md`](../ONCHAIN_EVIDENCE.md) remains `⏳ Pending` until Phase 0 `tQDAY` funding, Aevum deployment, and `python test_live_aevum.py` execution.
