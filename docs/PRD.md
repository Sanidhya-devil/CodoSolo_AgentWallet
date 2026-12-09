# AgentVault — Product Requirements Document (PRD)

**Phase 1 + Phase 2 — Safe AI-agent spending, containment, and recovery**  
**Track:** W3-02 | **Team:** CodoSolo | **Author:** Sanidhya Gupta  
**Status:** Implemented Specification *(Live Aevum Testnet deployment pending Phase 0 `tQDAY` funding)*

> **Cryptography Framing:** Built for QDay's post-quantum network; EVM smart-account and transaction signatures currently use `secp256k1` ECDSA (EIP-191 / EIP-712).

---

## 1. Executive Summary
AgentVault is an ERC-4337-compatible smart-account wallet (`AgentVault.sol`) built for the **QDay Aevum Testnet** (`shanghai` EVM, Solidity `0.8.24`, OpenZeppelin `4.9.6`) that lets an AI agent transact strictly within owner-defined policy limits.
- **Phase 1** enforces constrained spending authority (per-transaction caps and rolling 24-hour daily caps for both native gas tokens and ERC-20 stablecoins like `tUSD8`, recipient allowlists, contract/selector allowlists, and time-based permission expiry).
- **Phase 2** assumes the agent key or prompt environment may become compromised and introduces rule-based anomaly detection (`detector/rules.py`), bounded automated freeze/revocation, 3-of-5 guardian recovery with a 48-hour timelock and owner veto, gasless EIP-3009/EIP-2612 deposits, and Foundry `StdInvariant` security-invariant testing.

---

## 2. Problem and Vision
AI agents increasingly manage micro-transactions (purchasing API credits, inference, datasets, or interacting with smart contracts). Granting an agent unrestricted wallet access is catastrophic if:
1. The agent's private key is leaked or stolen.
2. The agent is misled via prompt injection or rogue instructions.
3. An external integration or dependency behaves maliciously.

**Vision:** Give AI agents constrained, auditable transaction authority while guaranteeing that the human owner retains cryptographic control before, during, and after a compromise.

---

## 3. Scope & Requirements

### Phase 1: Safe Spending
- **FR-01 (Spending Caps):** Enforces per-transaction caps and cumulative 24-hour daily spending caps for native ETH/`tQDAY` (`perTxCap`, `dailyCap`) and tokens such as `tUSD8` (`tokenPerTxCap`, `tokenDailyCap`).
- **FR-02 (Recipient Allowlist):** Disallows transfers to any destination not present in `allowedRecipients` (`RECIPIENT_NOT_ALLOWED`).
- **FR-03 (Contract / Selector Allowlist):** Restricts contract invocations to authorized contract addresses and specific 4-byte function selectors (`TARGET_NOT_ALLOWED` / `SELECTOR_NOT_ALLOWED`).
- **FR-04 (Permission Expiry):** Enforces automated time expiration on agent keys (`AGENT_EXPIRED`).
- **FR-05 (Context Validation):** Validates `secp256k1` ECDSA signatures (`ECDSA.tryRecover`), replay-protected nonces, chain ID, and EntryPoint/direct-execution caller constraints, plus gasless deposits via EIP-3009 (`depositWithAuthorization`) and EIP-2612 (`depositWithPermit`).

### Phase 2: Compromise Containment & Recovery
- **FR-06 (Freeze / Revoke / Recovered):** Immediate containment state (`FROZEN`), permanent key cancellation (`REVOKED`), and post-recovery key-absent lockout (`RECOVERED` / `AGENT_RECOVERED`).
- **FR-07 (Automated Detection):** Rule-based Python anomaly detector (`detector/rules.py`) triggering `freezeAgent` upon **`3 consecutive policy rejections`** or **`4 requests within a 5.0s window`**.
- **FR-08 (3-of-5 Guardian Threshold):** Requires 3 distinct guardian approvals out of 5 configured distinct guardians (none equal to `owner`) to enter `RECOVERY_PENDING`, tracking `pendingRecoveryCount` safely across concurrent requests.
- **FR-09 (48-Hour Delay & Owner Veto):** Mandatory 48-hour timelock countdown before recovery execution, during which the owner can exercise an immediate single-use veto.
- **FR-10 (Gas Quota / Paymaster):** `AgentVaultPaymaster.sol` implements atomic per-vault operation/gas quotas and is verified in the Hardhat ERC-4337 unit suite (`contracts/test/AgentVault.test.ts`). *(Note: Paymaster deployment is omitted from `DeployAevum.s.sol` on Aevum Testnet, where `executeByAgent` and gasless `depositWithAuthorization` / `depositWithPermit` are used directly.)*
- **FR-11 (Owner Dashboard & Backend):** React dashboard (`http://localhost:3000`) and authenticated FastAPI/SQLite backend (`http://localhost:8000`) displaying real-time policy state from `deployments.json` / Aevum RPC, spending progress, alert feeds, ERC-8004-inspired agent registries, and recovery controls.
- **FR-12 (Security Invariant Fuzzing):** Foundry `StdInvariant` stateful fuzzing (`contracts/test/AgentVaultInvariant.t.sol`) verifying that funds move exclusively via valid owner authorization, in-policy agent operations, or approved recovery.
