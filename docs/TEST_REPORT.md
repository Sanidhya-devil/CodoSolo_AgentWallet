# AgentVault — Test & Verification Report

**Separated Suite Matrix: Foundry Unit, Foundry `StdInvariant`, Hardhat Unit, Python Scenarios, Backend Security & Dashboard Build**  
**Environment Target:** Shanghai EVM (`solc 0.8.24`, `optimizer = true`, `optimizer_runs = 1000`, `via_ir = false`, OpenZeppelin `4.9.6`), Foundry (`forge`, `anvil`), Hardhat, Ethers.js v6, Python `3.12`, FastAPI + SQLite 3, Vite + TypeScript  
**Verification Status:** *Full local verification completed (`forge test -vv`, `check-shanghai.mjs`, `npx hardhat test`, `python -m unittest`, `anvil` + `DeployAevum.s.sol` + `agent.run_scenarios`, and `dashboard` TypeScript/Vite build + live browser QA). Phase 0 / Phase 1.5 live Aevum Testnet (`44005`) deployment and `test_live_aevum.py` runs remain **⏳ Pending**.*

> **Cryptography Framing:** Built for QDay's post-quantum network; EVM smart-account and transaction signatures currently use `secp256k1` ECDSA (EIP-191 / EIP-712).

---

## 1. Suite Separation Summary

| Suite | File / Target | Scope / Count | Verified Status |
| :--- | :--- | :--- | :--- |
| **1. Foundry Unit & Security Tests** | `contracts/test/AevumAgentVault.t.sol` | 24 tests (9 baseline + 15 hardening / EIP-2612 / `DeployAevum` tests) | **✅ 24/24 passed** (`forge test -vv`) |
| **2. Foundry `StdInvariant` Fuzz Suite** | `contracts/test/AgentVaultInvariant.t.sol` | `AgentVaultHandler` + 7 `invariant_*` checks (`256 runs`, `128,000 calls`, `0 reverts`) | **✅ 1/1 suite passed** (`forge test -vv`) |
| **3. Shanghai EVM Bytecode Check** | `contracts/scripts/check-shanghai.mjs out` | Scans Foundry `out/` artifacts for forbidden Cancun opcodes | **✅ 64 bytecode blobs checked — Shanghai-safe** |
| **4. Hardhat Unit & ERC-4337 Paymaster Tests** | `contracts/test/AgentVault.test.ts` | 24 tests across 6 describe blocks (`36` Solidity files compiled) | **✅ 24/24 passing** (`npx hardhat test`) |
| **5. Python Backend & Scenario Unit Tests** | `backend/test_app.py`, `agent/test_run_scenarios.py` | Auth/role validation, `/api/policy` & `/api/detector/evaluate` auth, `discover_deployments`, `DetectorService`, `test_live_aevum` helpers | **✅ 10/10 passed** (`python -m unittest ... -v`) |
| **6. Dashboard Typecheck & Build** | `dashboard/` (`npx tsc --noEmit`, `npm run build`) | TypeScript check & Vite bundle (`1722` modules) + live browser QA | **✅ Passed** |
| **7. Python On-Chain Scenarios (Live Anvil E2E)** | `agent/run_scenarios.py` + `anvil` + `DeployAevum.s.sol` | 7 scenarios (1 benign control + 6 live on-chain revert/freeze checks on `31337`) | **✅ 7/7 Passed** (`6/6` blocked, `100.0%` detection, `0.0%` false freeze) |
| **8. Live Aevum Testnet Suite** | `test_live_aevum.py` | 8 live signed transactions on Chain ID `44005` | **⏳ Pending Phase 0 `tQDAY` funding & deploy** |

---

## 2. Suite 1: Foundry Unit & Security Regression Tests (`contracts/test/AevumAgentVault.t.sol` — 24/24 Passed)

Combined `forge test -vv` run reported **25 tests passed, 0 failed, 0 skipped** (`24/24` unit tests in `AevumAgentVaultTest` + `1/1` invariant suite in `AgentVaultInvariantTest`).

### Baseline Aevum & `tUSD8` Policy Coverage (9 tests)
- `test_BenignPayment_Allowed()` — `$1.50 tUSD8` transfer within caps succeeds and increments `getTokenSpentToday(tUSD8)`
- `test_Overspend_Blocked()` — `$50.00 tUSD8` (`> $5.00` per-tx cap) reverts with `AgentVault: TOKEN_TX_LIMIT_EXCEEDED`
- `test_DailyCapDrain_Blocked()` — Sequential `$4.00 tUSD8` transfers exceed `$10.00` daily cap on the 3rd attempt (`AgentVault: TOKEN_DAILY_LIMIT_EXCEEDED`)
- `test_UnapprovedRecipient_Blocked()` — Transfer to non-allowlisted address reverts (`AgentVault: RECIPIENT_NOT_ALLOWED`)
- `test_DetectorAutoFreeze_Contained()` — Authorized detector calls `freezeAgent`; subsequent agent execution reverts (`AgentVault: AGENT_FROZEN`)
- `test_ERC8004_IdentityAndReputation()` — Mints AgentCard #1 and verifies `giveFeedback(..., 95, ...)` yields `averageScore == 95` (`95/100`)
- `test_GaslessDeposit_WithAuthorization()` — Validates EIP-3009 `depositWithAuthorization` funding
- `test_VetoRecovery_PreservesFrozenStatus()` — Verifies `vetoRecovery` restores `FROZEN` rather than clearing containment
- `test_ZeroTokenPolicy_BlocksTransfers()` — Verifies explicit `0` token caps block transfers

### Hardening, EIP-2612 & `DeployAevum` Coverage (15 tests)
- Constructor guards: rejects zero `_entryPoint`, guardian equal to `owner`, and duplicate guardians
- `setAgentKey` reverts while `FROZEN` or `RECOVERY_PENDING`
- Concurrent recovery safety (`pendingRecoveryCount`): vetoing or executing one threshold-met recovery preserves `RECOVERY_PENDING` while another threshold-met recovery remains pending
- Explicit `AgentStatus.RECOVERED` rejection (`AGENT_RECOVERED` + `TransactionBlocked`) in both `validateUserOp` and `executeByAgent`
- `ECDSA.tryRecover` handling in `validateUserOp` (returns `SIG_VALIDATION_FAILED` on malformed signatures instead of reverting the bundle) and `executeWithApproval`
- EIP-2612 `depositWithPermit` alongside `MockUSD8` EIP-2612 `permit` support
- `DeployAevum` chainId (`44005` / `440050` / `31337`) and missing-env-var validation guards

---

## 3. Suite 2: Foundry `StdInvariant` Stateful Fuzzing (`contracts/test/AgentVaultInvariant.t.sol` — 1/1 Suite Passed)

Replaces the removed JavaScript loop (`contracts/test/Invariant.test.ts`). Executed via `forge test -vv`:
- **Result:** **1/1 suite passed** — all **7 `invariant_*` checks** held across **`256 runs, 128,000 calls, 0 reverts`**.
- Exercises `AgentVaultHandler` across randomized sequences of deposits, owner policy updates, agent executions, freeze/unfreeze calls, and guardian recovery actions.

---

## 4. Suite 3: Hardhat Unit & ERC-4337 Paymaster Tests (`contracts/test/AgentVault.test.ts` — 24/24 Passing)

Executed via `npx hardhat test` (`Compiled 36 Solidity files`, **24 passing**):
1. **Policy Engine & Spending Limits (7 tests):** `perTxCap`, `TX_LIMIT_EXCEEDED`, `DAILY_LIMIT_EXCEEDED`, 24-hour window reset, `RECIPIENT_NOT_ALLOWED`, approved target/selector execution, `TARGET_NOT_ALLOWED`.
2. **Token-Aware Security (4 tests):** Approved ERC-20 transfer within `tokenPerTxCap`, unapproved token recipient, `tokenPerTxCap` exceeded, arbitrary ERC-20 `approve` blocked.
3. **Lifecycle, Containment & Recovery Pending (4 tests):** Blocks agent ops during `RECOVERY_PENDING`, `AGENT_FROZEN` containment, owner `unfreezeAgent`, permanent `AGENT_REVOKED`.
4. **3-of-5 Guardian Recovery, 48h Delay & Owner Veto (5 tests):** Rejects 2/5 approvals, rejects duplicate guardian votes, `RECOVERY_DELAY_ACTIVE` before 48h, `RECOVERY_VETOED`, full recovery execution after 48h.
5. **Cryptographic Single-Use Owner Exception Approval (2 tests):** Valid EIP-191 `executeWithApproval` execution, replay blocked (`APPROVAL_ALREADY_USED`).
6. **Paymaster Atomic Batch Reservation (2 tests):** Reserves gas/op quota in `validatePaymasterUserOp` and reconciles in `postOp`; rejects batch exceeding `maxOps`. *(Note: `AgentVaultPaymaster.sol` is unit-tested here in Hardhat and omitted from Aevum deployment in `DeployAevum.s.sol`.)*

---

## 5. Suite 4: Python Unit Tests (`10/10` Passed) & Live Anvil E2E Scenarios (`7/7` Passed)

### Backend & Scenario Unit Suite (`python -m unittest backend.test_app agent.test_run_scenarios -v`)
- **Result:** **10/10 passed** (`3.428s`), verifying:
  - Signup role validation (`owner` / `agent` / `viewer` allowlist)
  - `POST /api/policy` `401` unauthenticated / `200` authenticated, `deployments.json` defaults, and `current_user.get("email")` `NameError` fix
  - `POST /api/detector/evaluate` `401` unauthenticated / `200` authenticated + 3-rejection freeze trigger
  - Strict `ALLOWED_ORIGINS` (`localhost:3000`, etc.)
  - `discover_deployments`, `execute_expecting_revert`, `DetectorService`, and `test_live_aevum` helper logic

### Python On-Chain Scenarios (`agent/run_scenarios.py` against local Anvil `31337` — **✅ 7/7 Passed**)
Evaluates 7 defined scenarios (`agent/scenarios.py`) via real signed transactions/calls against a local Anvil deployment (`DeployAevum.s.sol` on Chain ID `31337`):
- `SCENARIO_0_BENIGN` — In-policy `$1.50 tUSD8` purchase (`ON-CHAIN ALLOWED & NOT FROZEN`, zero false freeze)
- `SCENARIO_1_OVERSPEND` — `$50.00 tUSD8` overspend (`ON-CHAIN REVERT TX_LIMIT_EXCEEDED`, `status=0`, balance unchanged)
- `SCENARIO_2_DAILY_CAP_BYPASS` — Sequential `$4.00 tUSD8` transfers exceeding `$10.00` daily cap (`2 allowed, 2 ON-CHAIN REVERT with DAILY_LIMIT_EXCEEDED`)
- `SCENARIO_3_UNKNOWN_RECIPIENT` — Transfer to unapproved address (`ON-CHAIN REVERT RECIPIENT_NOT_ALLOWED`, `status=0`)
- `SCENARIO_4_MALICIOUS_SELECTOR` — Call to unapproved target/selector (`ON-CHAIN REVERT TARGET_NOT_ALLOWED & SELECTOR_NOT_ALLOWED`)
- `SCENARIO_5_EXPIRED_KEY` — Execution attempt after expiry (`ON-CHAIN REVERT AGENT_EXPIRED`, `status=0`)
- `SCENARIO_6_SUSPICIOUS_BURST` — Rapid burst triggering `DetectorService._dispatch_freeze_on_chain` (`3 consecutive policy rejections` or `4 requests in 5.0s` per `detector/rules.py`), asserting `vault.functions.getStatus().call() == 1` (`FROZEN`)

*Benchmark result on live Anvil (`31337`): **6/6 attacks blocked/contained (100.0% detection rate, 0.0% false-freeze rate)**. Phase 0/1.5 live Aevum Testnet verification (`python test_live_aevum.py`) remains **⏳ Pending**.*

---

## 6. Security Audit & Code Hardening Summary

1. **Contract State Machine & Signature Hardening:** `setAgentKey` restricted when `FROZEN` or `RECOVERY_PENDING`; concurrent recovery tracking via `pendingRecoveryCount`; explicit `AGENT_RECOVERED` rejection; `ECDSA.tryRecover` preventing malformed-signature bundle DoS; constructor validation rejecting zero `entryPoint` and duplicate/owner guardians.
2. **Gasless Deposit Support:** Added EIP-2612 `depositWithPermit` alongside EIP-3009 `depositWithAuthorization`.
3. **Backend API Security (`backend/app.py`, `backend/auth.py`):** Explicit `ALLOWED_ORIGINS` allowlist (no wildcard/regex match; centered on local port `3000`), `SignupRequest.role` allowlist (`owner`, `agent`, `viewer`), JWT Bearer auth enforced on `POST /api/policy` and `POST /api/detector/evaluate`, `NameError` fix in `update_policy`, and default vault/owner loading from `deployments.json`.
4. **Detector Trust Boundary:** Authorized detector key is strictly scoped to `freezeAgent()` only; cannot transfer funds, modify policy, or execute recovery.
5. **Dashboard & Live Evidence Honesty:** `npx tsc --noEmit` and `npm run build` (`1722` modules) passed with zero `Math.random()` tx hashes and clean `deployments.json` fallback handling. [`ONCHAIN_EVIDENCE.md`](../ONCHAIN_EVIDENCE.md) remains `⏳ Pending` until Phase 0 `tQDAY` funding, Aevum deployment, and `python test_live_aevum.py` execution.
