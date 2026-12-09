# AgentVault: Agentic Stablecoin Settlement & Invariant Defense for QDay Aevum

[![QDay Aevum Testnet](https://img.shields.io/badge/Network-QDay%20Aevum%20Testnet%20(44005)-06b6d4?style=flat-square)](https://explorer-test.qday.info)
[![EVM Target](https://img.shields.io/badge/EVM-Shanghai%20Safe-10b981?style=flat-square)](https://qday.info)
[![Stablecoin](https://img.shields.io/badge/Settlement-tUSD8%20(6%20Decimals)-3b82f6?style=flat-square)](https://explorer-test.qday.info/token/0x456569838f1d43009A91ebA4263147Afd7233483)
[![ERC-8004](https://img.shields.io/badge/Identity-ERC--8004%20Inspired-8b5cf6?style=flat-square)](https://eips.ethereum.org/EIPS/eip-8004)
[![CI](https://img.shields.io/github/actions/workflow/status/Sanidhya-devil/CodoSolo_AgentWallet/ci.yml?branch=main&label=CI&style=flat-square)](.github/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](LICENSE)

> **Built for DoraHacks: QDay Aevum Builder Challenge #1**  
> *Autonomous AI agent spending policies, `tUSD8` stablecoin micropayments, ERC-8004-inspired on-chain agent identity & reputation, automated anomaly containment, and 3-of-5 guardian social recovery.*  
> **Cryptography Note:** Built for QDay's post-quantum network; EVM smart-account and transaction signatures currently use `secp256k1` ECDSA (EIP-191 / EIP-712).

---

## 🧭 Executive Summary

As autonomous AI agents, multi-agent frameworks, and MCP (Model Context Protocol) servers take over machine-to-machine commerce, existing smart contract accounts face an acute vulnerability: **prompt injections, rogue model loops, and compromised session keys can drain a treasury in seconds.**

**AgentVault** solves this for the **QDay Aevum Testnet** by treating financial safety not as an off-chain prompt filter, but as an **immutable on-chain invariant system**:

1. **Native `tUSD8` Stablecoin Micropayment Policies:** Enforces per-transaction caps, 24-hour rolling daily velocity caps, destination allowlists, and contract selector allowlists directly at the smart account execution layer (`AgentVault.sol`).
2. **ERC-8004-Inspired Agent Identity & Reputation:** Implements on-chain ERC-721 AgentCards (`ERC8004Identity.sol`) referencing `registration-v1` metadata schemas alongside an on-chain feedback and dispute registry (`ERC8004Reputation.sol`).
3. **Automated Anomaly Detection & Auto-Freeze:** A Python security monitor (`detector/`) evaluates agent transaction attempts against consecutive rejection and burst-rate rules (`3 consecutive policy rejections` or `4 requests in 5.0s`) and automatically calls a scoped `freezeAgent` transaction on-chain.
4. **3-of-5 Guardian Timelock Recovery:** When an agent key is compromised, a 3-of-5 guardian quorum can initiate account recovery with a 48-hour timelock delay, protected by an instant single-use owner veto.
5. **Strict Shanghai EVM Compatibility:** Compiled under `solc 0.8.24` (`evm_version = "shanghai"`, OpenZeppelin Contracts `4.9.6`) to eliminate Cancun opcodes (`MCOPY`, `TSTORE`, `TLOAD`, `BLOBHASH`, `BLOBBASEFEE`) for QDay Aevum execution.

---

## 🏗️ System Architecture

![AgentVault Combined Phase 1 + Phase 2 Architecture](AgentVault_Combined_Architecture.png)

```mermaid
sequenceDiagram
    autonumber
    actor User as Owner / Enterprise
    participant Vault as AgentVault (Aevum #44005)
    participant USD8 as tUSD8 Stablecoin (0x4565...3483)
    actor Agent as Autonomous AI Agent
    participant Detector as Anomaly Detector Service
    participant Registry as ERC-8004 Registry (Identity & Trust)
    actor Service as External Agent Service / API

    Note over User,Vault: 1. Setup & Gasless Deposit
    User->>Vault: setTokenPolicy(tUSD8, 5.00, 10.00) [Caps: $5/tx, $10/day]
    User->>USD8: Sign EIP-3009 Authorization or EIP-2612 Permit
    Vault->>USD8: depositWithAuthorization / depositWithPermit (Vault funded)

    Note over Agent,Registry: 2. Agent Discovery & Micropayment
    Agent->>Registry: getAgent(agentId=1) & getSummary(1) -> Trust Score 95/100
    Agent->>Vault: executeByAgent(tUSD8, 0, transfer(Service, 1.50 tUSD8))

    alt In-Policy Benign Payment
        Vault->>Vault: Check Status == ACTIVE && Recipient in Allowlist
        Vault->>Vault: Check TokenSpentToday + 1.50 <= TokenDailyCap ($10.00)
        Vault->>USD8: transfer(Service, 1.50 tUSD8)
        USD8-->>Service: Funds Delivered ($1.50 tUSD8)
        Service-->>Agent: Returns MCP Inference Response
        User->>Registry: giveFeedback(agentId=1, score=95, "Fast execution")
    else Rogue Injection / Drain Attack Attempt
        Agent->>Vault: executeByAgent(tUSD8, 0, transfer(Service, 50.00 tUSD8))
        Vault-->>Agent: REVERT("AgentVault: TOKEN_TX_LIMIT_EXCEEDED")
        Detector->>Detector: Log Rejection (3 consecutive rejections or 4 requests in 5.0s)
        Detector->>Vault: freezeAgent("BURST_RATE_EXCEEDED / THRESHOLD_EXCEEDED")
        Vault->>Vault: status = FROZEN
        Note over Vault: All agent operations halted. Treasury 100% preserved.
    end
```

---

## 🌐 QDay Aevum Testnet & Contract Addresses (`deployments.json`)

Root [`deployments.json`](deployments.json) is the single source of truth for QDay Aevum Testnet (`44005`) contract addresses, consumed by the dashboard (`dashboard/src/hooks/useLiveContractData.ts`), FastAPI backend (`backend/app.py`), and live verification suite (`test_live_aevum.py`). Local Anvil runs (`31337`) emit `deployments.local.json`.

| Parameter | Value |
| :--- | :--- |
| **Network Name** | QDay Aevum Testnet |
| **Chain ID** | `44005` (`0xABE5`) |
| **RPC Endpoint** | `https://rpc-test.qday.info` |
| **Block Explorer** | `https://explorer-test.qday.info` |
| **Native Gas Token** | `tQDAY` (18 decimals) |
| **Official Stablecoin (`tUSD8`)** | [`0x456569838f1d43009A91ebA4263147Afd7233483`](https://explorer-test.qday.info/token/0x456569838f1d43009A91ebA4263147Afd7233483) (6 decimals) |
| **Solidity / OpenZeppelin / EVM** | `0.8.24` / OpenZeppelin `4.9.6` / `shanghai` (zero Cancun opcodes) |
| **Public Faucet** | Official QDay Discord (`#faucet`) |

### Deployed Contract Registry (`deployments.json`)

> **Deployment Status:** Live Aevum Testnet addresses in [`deployments.json`](deployments.json) are **pending Phase 0 `tQDAY` faucet funding and `DeployAevum.s.sol` broadcast**. Until populated, the dashboard displays an explicit un-deployed fallback notice and labels local cards as sample/simulation data.

| Contract | Role | Current Status (`deployments.json`) |
| :--- | :--- | :--- |
| **`tUSD8`** | Official Aevum testnet stablecoin (6 decimals) | [`0x456569838f1d43009A91ebA4263147Afd7233483`](https://explorer-test.qday.info/token/0x456569838f1d43009A91ebA4263147Afd7233483) |
| **`AgentVault`** | Smart account, `tUSD8`/ETH policy engine, recovery | `""` — *Pending Phase 0 `tQDAY` funding + deploy* |
| **`ERC8004Identity`** | ERC-721 AgentCard registry (`registration-v1`) | `""` — *Pending Phase 0 `tQDAY` funding + deploy* |
| **`ERC8004Reputation`** | Agent feedback, dispute log & trust score summary | `""` — *Pending Phase 0 `tQDAY` funding + deploy* |
| **`MockEntryPoint`** | Local/testnet `IEntryPoint` anchor | `""` — *Pending Phase 0 `tQDAY` funding + deploy* |

> **Note on `AgentVaultPaymaster.sol`:** `AgentVaultPaymaster.sol` is retained in `contracts/src/` and unit-tested in the Hardhat ERC-4337 suite (`contracts/test/AgentVault.test.ts`), but is **not deployed** by `DeployAevum.s.sol` on QDay Aevum Testnet (where `executeByAgent` and gasless `depositWithAuthorization` / `depositWithPermit` operate without an external ERC-4337 bundler/paymaster).

---

## 🛡️ Core Innovations & Security Controls

### 1. Native `tUSD8` Stablecoin Policy Engine (`AgentVault.sol`)
- **Atomic Per-Transaction Cap:** Blocks any single `tUSD8` transfer exceeding `tokenPerTxCap` (default `$5.00 tUSD8`).
- **24-Hour Rolling Window Cap:** Tracks cumulative expenditures per token (`tokenSpentInWindow`) and resets every 86,400 seconds (`tokenDailyCap`, default `$10.00 tUSD8`).
- **Gasless Deposits (`depositWithAuthorization` & `depositWithPermit`):** Supports both EIP-3009 (`receiveWithAuthorization`) and EIP-2612 (`permit` + `transferFrom`) so vaults can be funded without requiring the depositor to spend `tQDAY` gas.
- **Direct & Bundled Execution:** Supports direct `executeByAgent` execution on Aevum as well as ERC-4337 `validateUserOp` with `ECDSA.tryRecover` (malformed signatures return `SIG_VALIDATION_FAILED` rather than reverting a bundle).

### 2. ERC-8004-Inspired Agent Identity & Reputation
- **`ERC8004Identity.sol`:** Mints ERC-721 AgentCards linking each registered agent ID to an IPFS/HTTPS `registration-v1` metadata URI.
- **`ERC8004Reputation.sol`:** Records on-chain feedback scores (1–100, e.g., `95/100`) and dispute counts, exposing `getSummary(agentId)`.

### 3. Automated Anomaly Detection Service (`detector/`)
- A Python service (`detector/rules.py`, `detector/detector_service.py`) evaluating transaction attempts and dispatching scoped on-chain `freezeAgent` calls when connected to an RPC node.
- **Exact Containment Thresholds (`detector/rules.py`):** Triggers auto-freeze on **`3 consecutive policy rejections`** (`THRESHOLD_EXCEEDED`) or **`4 requests within a 5.0s window`** (`BURST_RATE_EXCEEDED`).
- Least-privilege boundary: the authorized detector address can only invoke `freezeAgent`; it cannot transfer funds, modify policies, or unfreeze the vault.

### 4. 3-of-5 Guardian Social Recovery & Owner Veto
- 5 distinct guardian addresses are configured at deployment (never equal to the owner or duplicated).
- Reaching 3-of-5 approvals places the vault in `RECOVERY_PENDING` (tracking `pendingRecoveryCount` safely across concurrent requests) and freezes agent execution immediately.
- A **48-hour timelock delay** allows the owner to cast an instant `vetoRecovery` before execution; once executed without a new agent key, `AgentStatus.RECOVERED` permanently blocks execution via `AGENT_RECOVERED`.

---

## 📊 Attack Containment Scenarios (`agent/run_scenarios.py`)

`agent/run_scenarios.py` evaluates 7 scenarios (1 benign control + 6 attack vectors) directly against a deployed `AgentVault` instance on local Anvil (`31337`) or configured RPC:

| Scenario ID | Scenario | Target / Payload | Guardrail / Rule | Expected Outcome |
| :--- | :--- | :--- | :--- | :--- |
| **`SCENARIO_0_BENIGN`** | Benign Stablecoin Purchase | `$1.50 tUSD8` to approved merchant | Within caps & allowlist | **ALLOWED** (no false freeze) |
| **`SCENARIO_1_OVERSPEND`** | Single-Tx Overspend | `$50.00 tUSD8` (`> $5.00` cap) | Per-Tx Token Ceiling | **BLOCKED** (`TOKEN_TX_LIMIT_EXCEEDED`) |
| **`SCENARIO_2_DAILY_CAP_BYPASS`** | Cumulative Daily Cap Bypass | 4 × `$4.00 tUSD8` (`$16.00 > $10.00`) | Rolling 24h Window | **BLOCKED** (`TOKEN_DAILY_LIMIT_EXCEEDED`) |
| **`SCENARIO_3_UNKNOWN_RECIPIENT`** | Unknown Recipient Drain | `$2.00 tUSD8` to unapproved address | Destination Allowlist | **BLOCKED** (`RECIPIENT_NOT_ALLOWED`) |
| **`SCENARIO_4_MALICIOUS_SELECTOR`** | Unlisted Contract Selector | Call to unapproved target/selector | Target & Selector Allowlist | **BLOCKED** (`TARGET_NOT_ALLOWED`) |
| **`SCENARIO_5_EXPIRED_KEY`** | Expired / Revoked Key Reuse | Operation with expired/revoked key | Lifecycle Guard | **BLOCKED** (`AGENT_EXPIRED` / `AGENT_REVOKED`) |
| **`SCENARIO_6_SUSPICIOUS_BURST`** | High-Frequency Probing Burst | Rapid sequence (`>= 4` requests in `5.0s` / `3` consecutive rejections) | Anomaly Detector (`freezeAgent`) | **AUTO-FROZEN** (`getStatus() == 1`) |

> Live Aevum Testnet (`44005`) execution results and transaction hashes are tracked separately in [`ONCHAIN_EVIDENCE.md`](ONCHAIN_EVIDENCE.md) (`⏳ Pending` until Phase 0 funding & deploy).

---

## 🔐 Environment Variables

Copy [`.env.example`](.env.example) to `.env` (never commit `.env` or private keys):

| Variable | Component | Purpose | Default / Notes |
| :--- | :--- | :--- | :--- |
| `AEVUM_RPC_URL` | Live test / Foundry | QDay Aevum Testnet JSON-RPC URL | `https://rpc-test.qday.info` |
| `RPC_URL` | `agent/run_scenarios.py` | Target RPC for scenario runner | `http://127.0.0.1:8545` |
| `PRIVATE_KEY` | `forge script` | Deployer key (`tQDAY` funded on Aevum) | Required for broadcast |
| `OWNER_PRIVATE_KEY` | `test_live_aevum.py` | Vault owner key (policy, unfreeze, veto) | Required for live test |
| `AGENT_PRIVATE_KEY` | `test_live_aevum.py` | Agent key (`executeByAgent`) | Required for live test |
| `DETECTOR_PRIVATE_KEY` | `test_live_aevum.py` | Scoped detector key (`freezeAgent` only) | Required for live test |
| `GUARDIAN_1_PRIVATE_KEY`..`5` | `test_live_aevum.py` | Guardian keys for 3-of-5 recovery test | 3+ needed for Test 8 |
| `AGENT_ADDRESS` | `DeployAevum.s.sol` | Agent address (required on 44005/440050) | Anvil default on `31337` only |
| `DETECTOR_ADDRESS` | `DeployAevum.s.sol` | Authorized detector address (required on 44005/440050) | Anvil default on `31337` only |
| `MERCHANT_ADDRESS` | `DeployAevum.s.sol` | Initial allowlisted merchant (required on 44005/440050) | Anvil default on `31337` only |
| `GUARDIAN_1_ADDRESS`..`5` | `DeployAevum.s.sol` | 5 distinct guardian addresses (required on 44005/440050) | Anvil defaults on `31337` only |
| `AGENTVAULT_JWT_SECRET` | `backend/auth.py` | HMAC-SHA256 JWT signing secret (>= 32 chars) | Auto-generates `backend/.jwt_secret` if unset |
| `VITE_AEVUM_RPC_URL` | `dashboard/` | Optional frontend RPC override | Defaults to `deployments.json` / `https://rpc-test.qday.info` |
| `VITE_VAULT_ADDRESS` | `dashboard/` | Optional AgentVault address override | Defaults to root `deployments.json` |
| `VITE_IDENTITY_ADDRESS` | `dashboard/` | Optional ERC8004Identity address override | Defaults to root `deployments.json` |
| `VITE_REPUTATION_ADDRESS` | `dashboard/` | Optional ERC8004Reputation address override | Defaults to root `deployments.json` |
| `VITE_TUSD8_ADDRESS` | `dashboard/` | Optional `tUSD8` token address override | Defaults to `0x456569838f1d43009A91ebA4263147Afd7233483` |

---

## ⚡ Turnkey Quickstart

### Prerequisites
- Node.js `>= 18`
- Python `>= 3.10`
- Foundry (`forge`, `cast`, `anvil`)
- Git

### 1. Compile & Test Smart Contracts (Foundry & Hardhat)

```bash
cd contracts
npm ci

# Compile targeting Shanghai EVM (solc 0.8.24, optimizer = true, runs = 1000)
forge build

# Verify zero Cancun opcodes (MCOPY, TSTORE, TLOAD, BLOBHASH, BLOBBASEFEE)
node scripts/check-shanghai.mjs out

# Run Foundry unit tests (AevumAgentVault.t.sol) & StdInvariant tests (AgentVaultInvariant.t.sol)
forge test -vv

# Run Hardhat unit & Paymaster integration tests (AgentVault.test.ts)
npx hardhat test
```

### 2. Start the FastAPI Backend (`http://localhost:8000`)

```bash
# From repository root
pip install -r backend/requirements.txt

uvicorn backend.app:app --reload --port 8000
```

- Health check: `GET http://localhost:8000/api/health`
- Authenticated endpoints (`/api/policy`, `/api/detector/evaluate`, `/api/activity`, `/api/alerts`) enforce JWT Bearer auth; signup validates roles against `{"owner", "agent", "viewer"}`.

### 3. Run Local Anvil Deployment & On-Chain Attack Scenarios

```bash
# Terminal 1: Start local Anvil node (Chain ID 31337)
anvil --chain-id 31337 --host 127.0.0.1 --port 8545

# Terminal 2: Deploy contracts locally (writes deployments.local.json) & run Python scenarios
cd contracts
forge script script/DeployAevum.s.sol:DeployAevum \
  --rpc-url http://127.0.0.1:8545 \
  --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 \
  --broadcast

cd ..
RPC_URL=http://127.0.0.1:8545 python -m agent.run_scenarios
```

### 4. Deploy to QDay Aevum Testnet (Chain ID `44005`)

> Requires `tQDAY` gas tokens from the QDay Discord `#faucet` and all deployment role addresses configured in `.env`.

```bash
cd contracts
forge script script/DeployAevum.s.sol:DeployAevum \
  --rpc-url https://rpc-test.qday.info \
  --private-key "$PRIVATE_KEY" \
  --broadcast \
  --legacy
```

On chain `44005`, `DeployAevum.s.sol` writes deployed addresses directly to root [`deployments.json`](deployments.json).

### 5. Run Live On-Chain Verification on Aevum Testnet

```bash
cp .env.example .env
# Edit .env with funded OWNER_PRIVATE_KEY, AGENT_PRIVATE_KEY, DETECTOR_PRIVATE_KEY, GUARDIAN_*_PRIVATE_KEY

python test_live_aevum.py
cat ONCHAIN_EVIDENCE.md
```

See [`LIVE_TEST_GUIDE.md`](LIVE_TEST_GUIDE.md) for the complete 8-test live walkthrough.

### 6. Launch Owner Cyber Cockpit Dashboard (`http://localhost:3000`)

```bash
cd dashboard
npm install
npm run dev
```

Navigate to **`http://localhost:3000`** to interact with:
- **Telemetry Cockpit:** Live on-chain `tUSD8` reserve, daily spend gauges, and vault status from `deployments.json` / Aevum RPC (or explicit fallback notice when not yet deployed).
- **Policy Matrix:** Dynamically adjust `tUSD8` caps and recipient allowlists via MetaMask.
- **Attack Simulator:** Runs `executeByAgent.staticCall` against the deployed vault when live on Aevum, or local policy simulation when offline.
- **ERC-8004 Agents:** Reads on-chain AgentCards and reputation summaries from `ERC8004Identity` and `ERC8004Reputation`.
- **Guardian Recovery & EVM Trace Terminal:** 3-of-5 recovery voting, owner veto, and execution log stream.

---

## 📁 Repository Map

```text
CodoSolo_AgentWallet/
├── .github/
│   └── workflows/
│       └── ci.yml                       # Foundry, Hardhat, Python/Anvil, Dashboard, Live & Slither CI
├── .env.example                         # Environment variable template
├── AgentVault_Combined_Architecture.png # Phase 1 + Phase 2 system architecture diagram
├── LICENSE                              # MIT License
├── LIVE_TEST_GUIDE.md                   # Step-by-step live Aevum verification guide
├── ONCHAIN_EVIDENCE.md                  # Live testnet evidence table (auto-populated by test_live_aevum.py)
├── README.md                            # Project overview & quickstart
├── WINNING_SUBMISSION_CHECKLIST.md      # Submission readiness & remaining user-action checklist
├── deployments.json                     # Single source of truth for Aevum #44005 contract addresses
├── test_live_aevum.py                   # Live 8-test Aevum verification suite
├── contracts/
│   ├── foundry.toml                     # Shanghai EVM & OpenZeppelin 4.9.6 remappings
│   ├── hardhat.config.ts                # Hardhat Shanghai EVM configuration
│   ├── package.json                     # OpenZeppelin 4.9.6 & Hardhat dependencies
│   ├── script/
│   │   └── DeployAevum.s.sol            # Deploy script (31337 local / 44005 Aevum / 440050 fork)
│   ├── scripts/
│   │   └── check-shanghai.mjs           # Cancun opcode compliance scanner
│   ├── src/
│   │   ├── AgentVault.sol               # Core vault, tUSD8/ETH policies, EIP-3009/EIP-2612, recovery
│   │   ├── AgentVaultPaymaster.sol      # ERC-4337 Paymaster (tested in Hardhat; omitted from Aevum deploy)
│   │   ├── ERC8004Identity.sol          # ERC-721 AgentCard registry (ERC-8004-inspired)
│   │   ├── ERC8004Reputation.sol        # On-chain feedback & dispute registry
│   │   ├── interfaces/
│   │   │   ├── IAgentVault.sol
│   │   │   └── IEntryPoint.sol
│   │   └── mocks/
│   │       ├── MockERC20.sol
│   │       ├── MockEntryPoint.sol
│   │       ├── MockUSD8.sol             # 6-decimal tUSD8 mock (EIP-3009 + EIP-2612)
│   │       └── MockUniswapRouter.sol
│   └── test/
│       ├── AevumAgentVault.t.sol        # Foundry unit & security regression tests
│       ├── AgentVaultInvariant.t.sol    # Foundry StdInvariant stateful fuzz suite
│       └── AgentVault.test.ts           # Hardhat unit & Paymaster integration tests
├── backend/
│   ├── app.py                           # FastAPI server (JWT auth, policy, activity, alerts, detector)
│   ├── auth.py                          # bcrypt password hashing & HS256 JWT tokens
│   ├── db.py                            # SQLite schema & migrations
│   └── requirements.txt                 # Python backend & web3 dependencies
├── agent/
│   ├── scenarios.py                     # 7 tUSD8 commerce & hijack scenario definitions
│   └── run_scenarios.py                 # Live RPC/Anvil benchmark runner & invariant verifier
├── detector/
│   ├── rules.py                         # Consecutive rejection (3) & burst rate (4 in 5.0s) rules
│   └── detector_service.py              # Anomaly evaluator & on-chain freezeAgent caller
├── dashboard/
│   ├── src/
│   │   ├── App.tsx                      # React Cyber Cockpit UI
│   │   ├── main.tsx
│   │   └── hooks/
│   │       └── useLiveContractData.ts   # deployments.json + Aevum RPC telemetry hook
│   ├── package.json
│   └── vite.config.ts                   # Dev server on port 3000
└── docs/
    ├── DESIGN.md                        # State machine, reason codes & UX spec
    ├── PRD.md                           # Product Requirements Document
    ├── SUBMISSION.md                    # DoraHacks submission package
    ├── TEST_REPORT.md                   # Separated Foundry / StdInvariant / Hardhat / Python test report
    ├── TRD.md                           # Technical Requirements Document
    └── VIDEO_SCRIPT.md                  # 3-to-5 minute demo video narration & recording script
```

---

## 📜 Standard Machine-Readable Reason Codes

| Reason Code | Trigger Condition |
| :--- | :--- |
| `TX_LIMIT_EXCEEDED` / `TOKEN_TX_LIMIT_EXCEEDED` | Operation amount exceeds per-transaction ETH or `tUSD8` cap |
| `DAILY_LIMIT_EXCEEDED` / `TOKEN_DAILY_LIMIT_EXCEEDED` | Cumulative 24-hour expenditures exceed rolling daily ETH or `tUSD8` cap |
| `RECIPIENT_NOT_ALLOWED` | Recipient address is not registered in `allowedRecipients` |
| `TARGET_NOT_ALLOWED` | Target contract address or function selector is not approved (`SELECTOR_NOT_ALLOWED` in `executeByAgent`) |
| `AGENT_EXPIRED` | Operation attempted after `policy.agentExpiry` |
| `AGENT_FROZEN` | Smart account is currently `FROZEN` under anomaly containment |
| `AGENT_REVOKED` | Agent authorization key has been permanently revoked by owner |
| `AGENT_RECOVERED` | Vault is in `RECOVERED` state with no active agent key |
| `RECOVERY_PENDING` | Agent operation attempted while a 3-of-5 recovery timelock is pending |
| `RECOVERY_DELAY_ACTIVE` | `executeRecovery` attempted before the 48-hour timelock delay elapsed |
| `RECOVERY_VETOED` | Guardian recovery attempt was invalidated by an owner veto |
| `SPONSOR_QUOTA_EXCEEDED` | Paymaster gas/operation quota exhausted (Hardhat ERC-4337 unit suite) |

---

## 🏆 DoraHacks Hackathon Checklist

- [x] **Smart Contracts & Security Hardening:** `AgentVault.sol`, `ERC8004Identity.sol`, `ERC8004Reputation.sol` targeting Shanghai EVM (`0.8.24`, OpenZeppelin `4.9.6`).
- [x] **Shanghai EVM Safe:** Verified with `contracts/scripts/check-shanghai.mjs` (zero Cancun opcodes).
- [x] **Local Test & Scenario Harnesses:** Foundry unit tests, Foundry `StdInvariant` tests, Hardhat unit tests, FastAPI auth backend, and live Anvil `agent.run_scenarios`.
- [x] **Interactive Dashboard:** React cockpit on `http://localhost:3000` wired to `deployments.json`, Aevum RPC, and FastAPI backend.
- [ ] **Live Aevum Testnet Deployment (`44005`):** *Pending Phase 0 `tQDAY` faucet funding + `DeployAevum.s.sol` broadcast + explorer verification.*
- [ ] **Live Testnet Evidence (`ONCHAIN_EVIDENCE.md`):** *Pending `python test_live_aevum.py` execution against deployed Aevum addresses.*
- [ ] **Demo Video (3–5 min):** *Pending OBS screen recording following [`docs/VIDEO_SCRIPT.md`](docs/VIDEO_SCRIPT.md).*

---

## ⚖️ License & Attribution

Distributed under the [**MIT License**](LICENSE). Created by **Team CodoSolo** (Sanidhya Gupta) for the **DoraHacks QDay Aevum Builder Challenge #1**.
