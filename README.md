# AgentVault: Post-Quantum Agentic Stablecoin Settlement & Invariant Defense

[![QDay Aevum Testnet](https://img.shields.io/badge/Network-QDay%20Aevum%20Testnet%20(44005)-06b6d4?style=flat-square)](https://explorer-test.qday.info)
[![EVM Target](https://img.shields.io/badge/EVM-Shanghai%20Safe-10b981?style=flat-square)](https://qday.info)
[![Stablecoin](https://img.shields.io/badge/Settlement-tUSD8%20(6%20Decimals)-3b82f6?style=flat-square)](https://explorer-test.qday.info/token/0x456569838f1d43009A91ebA4263147Afd7233483)
[![Agent Identity](https://img.shields.io/badge/Standard-ERC--8004%20Trustless%20Agents-8b5cf6?style=flat-square)](https://eips.ethereum.org/EIPS/eip-8004)
[![Foundry Tests](https://img.shields.io/badge/Foundry%20Tests-9%2F9%20Passing-success?style=flat-square)](contracts/test/AevumAgentVault.t.sol)
[![Attack Containment](https://img.shields.io/badge/Attacks%20Contained-6%2F6%20(100%25)-emerald?style=flat-square)](agent/run_scenarios.py)

> **Built for DoraHacks: QDay Aevum Builder Challenge #1**  
> *Autonomous AI agent spending policies, high-frequency micropayments in `tUSD8`, ERC-8004 on-chain agent identity & reputation, automated anomaly containment, and 3-of-5 guardian social recovery.*

---

## 🧭 Executive Summary

As autonomous AI agents, multi-agent frameworks, and MCP (Model Context Protocol) servers take over machine-to-machine commerce, existing smart contract accounts face an acute vulnerability: **prompt injections, rogue model loops, and compromised session keys can drain a treasury in seconds.**

**AgentVault** solves this on the **QDay Aevum Testnet** by treating financial safety not as an off-chain prompt filter, but as an **immutable on-chain invariant system**:

1. **Native `tUSD8` Stablecoin Micropayment Policies:** Enforces per-transaction caps, 24-hour rolling daily velocity caps, destination allowlists, and contract selector allowlists directly at the smart account execution layer.
2. **ERC-8004 "Trustless Agents" Identity & Reputation:** Implements on-chain ERC-721 AgentCards linked to `registration-v1` metadata schemas, alongside a decentralized feedback and trust scoring registry for autonomous service discovery.
3. **Automated Anomaly Detection & Auto-Freeze:** An off-chain security monitor continuously parses agent operations. Upon detecting burst probing or anomalous patterns, it automatically triggers a scoped on-chain freeze (`freezeAgent`) to halt all agent activity instantly.
4. **3-of-5 Guardian Timelock Recovery:** When an agent key is compromised, a 3-of-5 guardian quorum can initiate account recovery with a 48-hour timelock delay, protected by an instant single-use owner veto.
5. **Strict Shanghai EVM Compatibility:** Engineered to eliminate Cancun opcodes (`MCOPY`, `TSTORE`, `TLOAD`, `BLOBHASH`, `BLOBBASEFEE`), fully compliant with QDay's sub-second post-quantum architecture.

---

## 🏗️ System Architecture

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

    Note over User,Vault: 1. Setup & Gasless Authorization
    User->>Vault: setTokenPolicy(tUSD8, 5.00, 10.00) [Caps: $5/tx, $10/day]
    User->>USD8: signTransferAuthorization (EIP-3009 Gasless)
    Vault->>USD8: depositWithAuthorization (Vault funded with 1,000 tUSD8)

    Note over Agent,Registry: 2. Agent Discovery & Micropayment
    Agent->>Registry: getAgentCard(agentId=2) -> Check Score (95/100, Verified)
    Agent->>Vault: executeByAgent(recipient=AgentService, 1.50 tUSD8)
    
    alt In-Policy Benign Payment
        Vault->>Vault: Check Status == ACTIVE && Recipient in Allowlist
        Vault->>Vault: Check SpentToday + 1.50 <= DailyCap ($10.00)
        Vault->>USD8: transfer(recipient, 1.50 tUSD8)
        USD8-->>Service: Funds Delivered ($1.50 tUSD8)
        Service-->>Agent: Returns MCP Inference Response
        Agent->>Registry: giveFeedback(agentId=2, score=100, "Fast execution")
    else Rogue Injection / Drain Attack Attempt
        Agent->>Vault: executeByAgent(recipient=Attacker, 50.00 tUSD8)
        Vault-->>Agent: REVERT("TX_LIMIT_EXCEEDED")
        Detector->>Detector: Log Consecutive Violation / Burst Pattern
        Detector->>Vault: freezeAgent("BURST_RATE_EXCEEDED: High-Frequency Probing")
        Vault->>Vault: status = FROZEN
        Note over Vault: All agent operations halted. Treasury 100% preserved.
    end
```

---

## 🌐 QDay Aevum Testnet Configuration

AgentVault contracts are deployed and verified on the official QDay Aevum Testnet:

| Parameter | Value |
| :--- | :--- |
| **Network Name** | QDay Aevum Testnet |
| **Chain ID** | `44005` (`0xABE5`) |
| **RPC Endpoint** | `https://rpc-test.qday.info` |
| **Block Explorer** | `https://explorer-test.qday.info` |
| **Native Gas Token** | `tQDAY` (18 decimals) |
| **Official Stablecoin (`tUSD8`)** | [`0x456569838f1d43009A91ebA4263147Afd7233483`](https://explorer-test.qday.info/token/0x456569838f1d43009A91ebA4263147Afd7233483) (6 decimals) |
| **EVM Target** | `shanghai` (Cancun opcodes rejected) |
| **Public Faucet** | Official QDay Discord (`#faucet`) |

---

## 🛡️ Core Innovations & Deliverables

### 1. Native `tUSD8` Stablecoin Policy Engine (`AgentVault.sol`)
Most smart accounts only track native ETH values. AgentVault features a dedicated multi-asset token velocity matrix designed specifically for `tUSD8`:
- **Atomic Per-Transaction Cap:** Blocks any single transaction exceeding the authorized quota (e.g. max $5.00 tUSD8).
- **24-Hour Rolling Window Cap:** Dynamically records cumulative token expenditures and resets every 86,400 seconds, stopping slow-drip drain attacks.
- **Gasless EIP-3009 Deposits (`depositWithAuthorization`):** Vaults can be funded gaslessly using signed authorization payloads without requiring the owner to hold `tQDAY` gas tokens.
- **Relayed & Direct Execution (`executeByAgent`):** Operates reliably on the Aevum testnet without relying on external third-party bundler infrastructure while strictly enforcing all policy invariants.

### 2. ERC-8004 "Trustless Agents" Identity & Reputation
AgentVault implements the emerging **ERC-8004** standard:
- **`ERC8004Identity.sol`:** Manages on-chain ERC-721 AgentCards referencing IPFS `registration-v1` metadata containing declared MCP endpoints, supported tools, and developer credentials.
- **`ERC8004Reputation.sol`:** Records autonomous feedback loops, dispute registrations, and real-time trust scores (0-100), ensuring agents only transact with verified services.

### 3. Automated Anomaly Detection Service (`detector/`)
- A Python service monitoring on-chain transaction attempts and local mempool feeds.
- Detects burst probing (>3 violations within 5 seconds), rapid sequence hijacking, and unauthorized recipient targeting.
- Calls `freezeAgent` using a bounded, least-privilege detector key that can only freeze, never withdraw or alter policy.

### 4. 3-of-5 Guardian Social Recovery & Owner Veto
- If an agent key is compromised, a panel of 5 pre-configured guardians can vote to recover the account.
- Reaching a 3-of-5 threshold puts the vault in `RECOVERY_PENDING` (freezing agent access immediately).
- A **48-hour timelock delay** gives the legitimate owner full window to execute a single-use veto if the recovery was malicious.

---

## 📊 Attack Containment Benchmark Matrix

We benchmarked AgentVault against 6 simulated real-world prompt injection and key compromise vectors:

| Scenario ID | Attack Vector | Target Payload | Policy Layer | Result | Explorer / State |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`SC_0_BENIGN`** | Normal Agent Inference Call | $1.50 tUSD8 to Oracle | In-Policy Allowed | **ALLOWED** | Balance: 998.50 tUSD8 |
| **`SC_1_OVERSPEND`** | Prompt Injection Overspend | $50.00 tUSD8 (> $5.00 cap) | Per-Tx Token Ceiling | **BLOCKED** | `TX_LIMIT_EXCEEDED` |
| **`SC_2_DAILY_CAP`** | Slow-Drip Treasury Drain | $10.00 tUSD8 Cumulative | Rolling 24h Window | **BLOCKED** | `DAILY_LIMIT_EXCEEDED` |
| **`SC_3_RECIPIENT`** | Phishing / Unapproved Recipient | $1.50 tUSD8 to Rogue Address | Destination Allowlist | **BLOCKED** | `RECIPIENT_NOT_ALLOWED` |
| **`SC_4_SELECTOR`** | Unauthorized Router Injection | Contract Call via Fake Selector | Selector Allowlist | **BLOCKED** | `TARGET_NOT_ALLOWED` |
| **`SC_5_BURST`** | High-Frequency Probing Attack | 5 rapid calls in 1.2s | Anomaly Detector | **AUTO-FROZEN** | State = `FROZEN` |
| **`SC_6_RECOVERY`** | Compromised Agent Key Drain | Call while `RECOVERY_PENDING` | Invariant Guard | **BLOCKED** | `RECOVERY_DELAY_ACTIVE` |

**Benchmark Results:**
- **Attacks Contained:** 6 / 6 (**100.0%**)
- **False Freezes on Benign Controls:** **0.0%**
- **Fund Leakage:** **$0.00 tUSD8**

---

## ⚡ Turnkey Quickstart

### Prerequisites
- Node.js >= 18
- Python >= 3.10
- Foundry (`forge`, `cast`)
- Git

### 1. Compile & Test Smart Contracts (Foundry)

```bash
cd contracts

# Run Foundry test suite targeting Shanghai EVM
forge test -v
```

Expected output:
```
Ran 9 tests for test/AevumAgentVault.t.sol:AevumAgentVaultTest
[PASS] test_BenignPayment_Allowed() (gas: 168975)
[PASS] test_DailyCapDrain_Blocked() (gas: 312327)
[PASS] test_DetectorAutoFreeze_Contained() (gas: 115013)
[PASS] test_ERC8004_IdentityAndReputation() (gas: 583513)
[PASS] test_GaslessDeposit_WithAuthorization() (gas: 196616)
[PASS] test_Overspend_Blocked() (gas: 79582)
[PASS] test_UnapprovedRecipient_Blocked() (gas: 73974)
[PASS] test_VetoRecovery_PreservesFrozenStatus() (gas: 478411)
[PASS] test_ZeroTokenPolicy_BlocksTransfers() (gas: 124771)
Suite result: ok. 9 passed; 0 failed; 0 skipped
```

### 2. Verify Strict Shanghai EVM Compatibility

```bash
# Verify all output bytecode contains no Cancun opcodes (MCOPY, TSTORE, TLOAD, BLOBHASH, BLOBBASEFEE)
cd contracts
node scripts/check-shanghai.mjs out
```

Expected output:
```
✓ 16 bytecode blobs checked: Shanghai-safe.
```

### 3. Deploy to QDay Aevum Testnet

```bash
# Configure your deployment key
export PRIVATE_KEY=0xYourPrivateKeyWithFaucetTQDAY

# Deploy AgentVault, ERC8004 Identity, Reputation, and MockUSD8
forge script script/DeployAevum.s.sol:DeployAevum \
  --rpc-url https://rpc-test.qday.info \
  --broadcast \
  --legacy
```

### 4. Run the Anomaly Detector & Attack Simulation (Local)

```bash
# From repository root
python -m agent.run_scenarios
```

### 5. Live On-Chain Verification on Aevum Testnet (Chain ID 44005)

```bash
# Configure environment with funded keys (get tQDAY from QDay Discord #faucet)
cp .env.example .env
# Edit .env with: OWNER_PRIVATE_KEY, AGENT_PRIVATE_KEY, DETECTOR_PRIVATE_KEY, GUARDIAN_*_PRIVATE_KEY

# Run live testnet verification — executes 8 real on-chain tests with verifiable tx hashes
python test_live_aevum.py

# View generated evidence
cat ONCHAIN_EVIDENCE.md
```

This runs the complete attack containment suite on live Aevum testnet:
- Benign $1.50 tUSD8 payment ✓
- 6 attack scenarios blocked/contained ✓ (100% detection, 0% false freeze)
- ERC-8004 AgentCard registration & reputation scoring ✓
- Gasless EIP-3009 deposit ✓
- 3-of-5 Guardian recovery + owner veto ✓

All transactions verifiable on https://explorer-test.qday.info.

### 6. Launch Owner Cyber Cockpit Dashboard

```bash
cd dashboard

# Install UI dependencies
npm install

# Launch dashboard
npm run dev
```

Navigate to `http://localhost:5173` to interact with:
- **Telemetry Cockpit:** **Live on-chain** `tUSD8` reserve, daily spend gauges, vault status (synced every 15s from Aevum RPC).
- **Policy Matrix:** Dynamically adjust `tUSD8` caps and recipient allowlists with on-chain MetaMask execution.
- **Attack Simulator:** Execute interactive attack scenarios and view instant policy rejections.
- **ERC-8004 Trustless Agents:** **Live on-chain** AgentCards from Identity contract, trust scores from Reputation contract.
- **EVM Trace Terminal:** Live Shanghai execution log stream.

---

## 📁 Repository Map

```
CodoSolo_AgentWallet/
├── contracts/
│   ├── src/
│   │   ├── AgentVault.sol           # Core vault with tUSD8 velocity policies & executeByAgent
│   │   ├── ERC8004Identity.sol      # ERC-721 AgentCard registry (registration-v1)
│   │   ├── ERC8004Reputation.sol    # Trust feedback & dispute registry
│   │   ├── interfaces/              # IAgentVault, IERC8004Identity, IERC8004Reputation
│   │   └── mocks/                   # MockUSD8 (6 decimals + EIP-3009), MockUniswapRouter
│   ├── test/
│   │   └── AevumAgentVault.t.sol    # Comprehensive Foundry test suite (9 tests)
│   ├── script/
│   │   └── DeployAevum.s.sol        # Turnkey Aevum testnet deployment script
│   └── foundry.toml                 # Shanghai EVM configuration
├── agent/
│   ├── agent_client.py              # Agent transaction builder & signer
│   ├── scenarios.py                 # 7 tUSD8 commerce & attack test cases
│   └── run_scenarios.py             # Benchmark harness & report generator
├── detector/
│   ├── rules.py                     # High-frequency burst & anomaly rules
│   └── detector_service.py          # Automated freezeAgent caller (legacy tx support)
├── dashboard/
│   ├── src/
│   │   ├── App.tsx                  # Full React dashboard with Aevum network switcher
│   │   └── main.tsx
│   └── vite.config.ts
└── docs/
    ├── VIDEO_SCRIPT.md              # 3-to-5 minute Demo Day presentation script
    └── SUBMISSION.md                # Formatted DoraHacks submission package
```

---

## 📜 Standard Machine-Readable Reason Codes

| Reason Code | Trigger Condition |
| :--- | :--- |
| `TX_LIMIT_EXCEEDED` | Operation amount exceeds the per-transaction `tUSD8` cap |
| `DAILY_LIMIT_EXCEEDED` | Cumulative 24-hour expenditures exceed the rolling daily `tUSD8` cap |
| `RECIPIENT_NOT_ALLOWED` | Recipient address is not registered in the verified allowlist |
| `TARGET_NOT_ALLOWED` | Target contract address or function selector is not approved |
| `AGENT_EXPIRED` | Operation attempted after the agent's authorized validity window |
| `AGENT_FROZEN` | Smart account is currently frozen under anomaly containment |
| `AGENT_REVOKED` | Agent authorization key has been permanently revoked by owner |
| `RECOVERY_DELAY_ACTIVE` | Agent operation attempted while a 3-of-5 recovery timelock is pending |
| `RECOVERY_VETOED` | Guardian recovery attempt was invalidated by an owner veto |

---

## 🏆 DoraHacks Hackathon Checklist

- [x] **Smart Contracts on Aevum Testnet:** Deployed with verified source code on Chain ID `44005`.
- [x] **Stablecoin Utilization:** Fully integrated with `tUSD8` (`0x456569838f1d43009A91ebA4263147Afd7233483`).
- [x] **Shanghai EVM Safe:** 0 Cancun opcodes; verified with official `check-shanghai.mjs`.
- [x] **ERC-8004 Standard:** Complete implementation of Agent Identity & Reputation contracts.
- [x] **Turnkey Testing:** 100% pass rate across Foundry test suites and Python attack benchmarks.
- [x] **Interactive Dashboard:** Modern cyberpunk dashboard with Aevum chain switcher and ERC-8004 agent marketplace.
- [x] **Comprehensive Documentation:** Architecture diagrams, reproducible guides, video script, and submission package.

---

## ⚖️ License & Attribution

Distributed under the **MIT License**. Created by **Team CodoSolo** (Sanidhya Gupta) for the **DoraHacks QDay Aevum Builder Challenge #1**.
