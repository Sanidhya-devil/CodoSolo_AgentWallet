# AgentVault — System Design Specification

**Phase 1 + Phase 2 — UX, States, Threats & Reason Codes**  
**Track:** W3-02 | **Team:** CodoSolo | **Author:** Sanidhya Gupta

> **Cryptography Framing:** Built for QDay's post-quantum network; EVM smart-account and transaction signatures currently use `secp256k1` ECDSA (EIP-191 / EIP-712).

---

## 1. State Model (`IAgentVault.AgentStatus`)

| State | Meaning | Agent Permitted? | Transition Trigger |
| :--- | :--- | :---: | :--- |
| `ACTIVE` | Normal operating status | Yes (within policy) | Owner provisions key (`setAgentKey`) or `unfreezeAgent()` |
| `FROZEN` | Emergency containment | **No** | Anomaly detector (`3 consecutive rejections` or `4 requests in 5.0s`) or owner `freezeAgent()` |
| `REVOKED` | Key permanently revoked | **No** | Owner calls `revokeAgent()` (zeroes `agentKey`) |
| `EXPIRED` | Permission lifetime ended | **No** | `block.timestamp > policy.agentExpiry` (when non-zero) |
| `RECOVERY_PENDING` | Timelock delay in progress | **No** | 3-of-5 distinct guardian approvals collected (`pendingRecoveryCount > 0`) |
| `RECOVERED` | Recovery finalized without a new agent key | **No** (`AGENT_RECOVERED`) | `executeRecovery` completes with `proposedNewAgent == address(0)` |

---

## 2. Standard Policy & Containment Reason Codes

| Reason Code | Meaning | Outcome |
| :--- | :--- | :--- |
| `TX_LIMIT_EXCEEDED` / `TOKEN_TX_LIMIT_EXCEEDED` | Amount exceeds ETH or `tUSD8` per-transaction cap | Blocked / reverted |
| `DAILY_LIMIT_EXCEEDED` / `TOKEN_DAILY_LIMIT_EXCEEDED` | Cumulative 24h spend exceeds rolling ETH or `tUSD8` daily cap | Blocked / reverted |
| `RECIPIENT_NOT_ALLOWED` | Destination or ERC-20 transfer recipient not in `allowedRecipients` | Blocked / reverted |
| `TARGET_NOT_ALLOWED` / `SELECTOR_NOT_ALLOWED` | Target contract or 4-byte selector not approved | Blocked / reverted |
| `AGENT_EXPIRED` | Agent key permission timestamp (`agentExpiry`) has elapsed | Blocked / reverted |
| `AGENT_FROZEN` | Agent key is suspended in `FROZEN` containment state | Blocked / reverted |
| `AGENT_REVOKED` | Agent key was permanently revoked | Blocked / reverted |
| `AGENT_RECOVERED` | Vault is in `RECOVERED` state with no active agent key | Blocked / reverted |
| `RECOVERY_PENDING` | Agent operation attempted while a 3-of-5 recovery is pending | Blocked / reverted |
| `RECOVERY_DELAY_ACTIVE` | `executeRecovery` attempted before 48h timelock elapsed | Reverted |
| `RECOVERY_VETOED` | Guardian recovery cancelled by owner veto | Reverted |
| `SPONSOR_QUOTA_EXCEEDED` | Paymaster gas/op quota exhausted *(Hardhat ERC-4337 unit suite; Paymaster omitted from Aevum deploy)* | Paymaster rejected |

---

## 3. Anomaly Detection Thresholds (`detector/rules.py`)

| Rule | Condition | Action |
| :--- | :--- | :--- |
| `THRESHOLD_EXCEEDED` | `consecutive_rejections >= 3` | Triggers `freezeAgent(...)` via scoped detector key |
| `BURST_RATE_EXCEEDED` | `>= 4` requests within `5.0s` sliding window | Triggers `freezeAgent(...)` via scoped detector key |

---

## 4. Visual, Runtime & UX Direction

- **Operational Loop:** `DETECT` → `FREEZE` → `RECOVER`
- **Dashboard & Backend:** React + Vite Cyber Cockpit at **`http://localhost:3000`** communicating with the authenticated FastAPI server at **`http://localhost:8000`** and reading deployed Aevum addresses from root [`../deployments.json`](../deployments.json).
- **Truthful Telemetry:** Live on-chain explorer links and transaction hashes are shown only for confirmed on-chain receipts (`isOnChain === true`); local or un-deployed states are explicitly labeled `SIMULATION` / `SAMPLE DATA`.
- **Color Palette:** Navy/Dark base (`#0b132b`, `#1c2541`), Cyan/Blue for active states, Purple for guardian recovery, Red/Amber for alerts and containment.
