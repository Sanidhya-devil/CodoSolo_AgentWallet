# DoraHacks Submission Package: Aevum Builder Challenge #1

> **Project Name:** AgentVault — Agentic Stablecoin Settlement & Invariant Defense for QDay Aevum  
> **Tagline:** Safe autonomous AI agent spending policies, `tUSD8` micropayments, ERC-8004-inspired on-chain agent identities, and automated anomaly containment for the QDay Aevum Testnet.  
> **Hackathon:** DoraHacks Aevum Builder Challenge #1 (QDay.io)  
> **Track:** AI / Stablecoin / Payments / Solidity / Foundry  
> **Cryptography Framing:** Built for QDay's post-quantum network; EVM smart-account and transaction signatures currently use `secp256k1` ECDSA (EIP-191 / EIP-712).  
> **Repository:** `https://github.com/Sanidhya-devil/CodoSolo_AgentWallet`  
> **Team:** Team CodoSolo (Solo Developer: Sanidhya Gupta)

---

## 1. Project Overview & Problem Statement

### The Problem
Autonomous AI agents and Model Context Protocol (MCP) servers are moving from read-only assistants to active participants in on-chain commerce—purchasing datasets, calling inference oracles, paying compute providers, and executing transactions.

However, existing smart accounts and session keys create a fatal vulnerability: **prompt injections, rogue model loops, and leaked session keys can drain a treasury in seconds.** Relying on LLM system prompts or off-chain safety filters is inherently fragile because probabilistic models cannot guarantee financial safety.

### The Solution: AgentVault
**AgentVault** transforms financial defense into an **immutable on-chain invariant system** built for the **QDay Aevum Testnet**:
- **Native `tUSD8` Velocity Policies:** Implements atomic per-transaction caps (`$5.00 tUSD8`), 24-hour rolling daily spend caps (`$10.00 tUSD8`), destination allowlists, and contract/selector allowlists directly at the smart contract level (`AgentVault.sol`).
- **Gasless Deposits (EIP-3009 & EIP-2612):** Supports both `depositWithAuthorization` (EIP-3009) and `depositWithPermit` (EIP-2612) for gasless vault funding.
- **ERC-8004-Inspired Identity & Reputation:** Implements ERC-721 AgentCards (`ERC8004Identity.sol`) referencing `registration-v1` metadata alongside an on-chain feedback and dispute registry (`ERC8004Reputation.sol`, e.g., `95/100` trust score).
- **Automated Anomaly Detection & Scoped Auto-Freeze:** A Python monitoring service (`detector/rules.py`) triggers a scoped `freezeAgent` call when **`3 consecutive policy rejections`** or **`4 requests in a 5.0s window`** are observed.
- **3-of-5 Guardian Social Recovery & Owner Veto:** A 3-of-5 guardian quorum initiates recovery with a 48-hour timelock delay (`RECOVERY_PENDING`), protected by an instant single-use owner veto and concurrent-recovery safety tracking (`pendingRecoveryCount`).

---

## 2. Technical Deliverables & Aevum Blockchain Integration

### Aevum Network Integration
- **Target Network:** QDay Aevum Testnet
- **Chain ID:** `44005` (`0xABE5`)
- **RPC Endpoint:** `https://rpc-test.qday.info`
- **Block Explorer:** `https://explorer-test.qday.info`
- **Official Stablecoin (`tUSD8`):** [`0x456569838f1d43009A91ebA4263147Afd7233483`](https://explorer-test.qday.info/token/0x456569838f1d43009A91ebA4263147Afd7233483) (6 decimals)
- **Native Gas Token:** `tQDAY` (18 decimals)

### Strict Shanghai EVM Compliance
The QDay Aevum Testnet rejects Cancun opcodes (`MCOPY`, `TSTORE`, `TLOAD`, `BLOBHASH`, `BLOBBASEFEE`). All AgentVault smart contracts are compiled under Solidity `0.8.24` with `evm_version = "shanghai"` (`via_ir = true`, OpenZeppelin Contracts `4.9.6`) and verified using `contracts/scripts/check-shanghai.mjs` (zero Cancun opcodes).

### Smart Contract Addresses (`deployments.json`)
Contract addresses are managed through root [`deployments.json`](../deployments.json) (populated automatically by `contracts/script/DeployAevum.s.sol` on Chain ID `44005`):

| Contract Name | Function / Standard | Status on Aevum (`44005`) |
| :--- | :--- | :--- |
| **`AgentVault`** | Smart account, `tUSD8`/ETH velocity policies, `executeByAgent`, recovery | *Pending Phase 0 `tQDAY` funding & deploy (`deployments.json`)* |
| **`ERC8004Identity`** | ERC-721 AgentCard registry inspired by EIP-8004 `registration-v1` | *Pending Phase 0 `tQDAY` funding & deploy (`deployments.json`)* |
| **`ERC8004Reputation`** | Agent trust scoring (`1–100`), feedback, and dispute registry | *Pending Phase 0 `tQDAY` funding & deploy (`deployments.json`)* |
| **`tUSD8` (Official)** | Official Aevum testnet stablecoin (6 decimals) | [`0x456569838f1d43009A91ebA4263147Afd7233483`](https://explorer-test.qday.info/token/0x456569838f1d43009A91ebA4263147Afd7233483) |

> *Note:* `MockUSD8` is deployed only on local Anvil (`31337`) when official `tUSD8` is absent. `AgentVaultPaymaster.sol` is unit-tested in Hardhat (`contracts/test/AgentVault.test.ts`) and omitted from Aevum deployment in `DeployAevum.s.sol`.

---

## 3. System Architecture & Workflows

```text
+-----------------------------------------------------------------------------------+
|                      OWNER CYBER COCKPIT (React + Vite :3000)                     |
|   - Live tUSD8 Reserve & Spend Gauges   - Aevum Testnet (#44005) RPC Sync         |
|   - On-Chain Policy Matrix Controls     - ERC-8004 AgentCard Directory            |
|   - Authenticated FastAPI Backend (:8000, SQLite + JWT + Detector API)            |
+------------------------------------------+----------------------------------------+
                                           |
                                           v
+-----------------------------------------------------------------------------------+
|                        SMART ACCOUNT LAYER: AgentVault.sol                        |
|                                                                                   |
|  [ Invariant Checks: Status == ACTIVE && Recipient in Allowlist ]                |
|  [ Policy Checks: Tx <= perTxCap && (DailySpent + Tx) <= dailyCap ]               |
|  [ Execution: executeByAgent() / depositWithAuthorization() / depositWithPermit() ]
+-------------------+---------------------------------------+-----------------------+
                    |                                       |
                    v                                       v
+------------------------------------+   +------------------------------------------+
|  SETTLEMENT: tUSD8 Stablecoin      |   |  AGENT REGISTRY: ERC-8004-Inspired       |
|  - 6 Decimals                      |   |  - ERC8004Identity: AgentCard ERC-721    |
|  - EIP-3009 & EIP-2612 Gasless     |   |  - ERC8004Reputation: Trust Scoring 0-100|
|  - Address: 0x4565...3483          |   |  - Verified Example Score: 95/100        |
+------------------------------------+   +------------------------------------------+
                    ^                                       ^
                    |                                       |
+-------------------+--------------------+   +--------------+-----------------------+
|  DEFENSE: Anomaly Detector Engine      |   |  RESILIENCE: 3-of-5 Guardian Timelock |
|  - 3 consecutive rejections OR         |   |  - 3-of-5 quorum initiates recovery   |
|    4 requests in 5.0s window           |   |  - 48-hour timelock delay buffer     |
|  - Scoped freezeAgent() execution      |   |  - Single-use Owner Veto protection  |
+----------------------------------------+   +--------------------------------------+
```

---

## 4. Key Technologies Used

- **Blockchain Platform:** QDay Aevum Testnet (Chain ID `44005`), EVM version `shanghai`.
- **Smart Contracts:** Solidity `0.8.24`, OpenZeppelin Contracts `v4.9.6`, Foundry (`forge`, `cast`, `anvil`) & Hardhat.
- **Token & Identity Standards:** ERC-20 (`tUSD8`, 6 decimals), EIP-3009 (`receiveWithAuthorization`), EIP-2612 (`permit`), ERC-721 (`ERC8004Identity`), ERC-8004-inspired reputation summary (`ERC8004Reputation`).
- **Backend & Anomaly Detection:** Python `3.12`, FastAPI, SQLite, `bcrypt`, HS256 JWT, `uvicorn`, `web3.py`, `detector/rules.py`.
- **Frontend / Dashboard:** React 18, TypeScript, Vite (`http://localhost:3000`), Tailwind CSS, Lucide Icons, Ethers.js v6.

---

## 5. Verification & Testing Scope

AgentVault's verification suite spans four distinct layers (see [`TEST_REPORT.md`](TEST_REPORT.md) for separated suite status):
1. **Foundry Unit & Security Regression Suite (`contracts/test/AevumAgentVault.t.sol`):** Tests `tUSD8` velocity caps, allowlists, detector auto-freeze, ERC-8004 identity & reputation (`95/100`), gasless EIP-3009 & EIP-2612 deposits, recovery veto status preservation, `ECDSA.tryRecover`, concurrent recovery `pendingRecoveryCount`, `setAgentKey` freeze/recovery guards, and `AGENT_RECOVERED` enforcement.
2. **Foundry `StdInvariant` Stateful Fuzzing (`contracts/test/AgentVaultInvariant.t.sol`):** Randomized `AgentVaultHandler` calls verifying core vault conservation and policy invariants.
3. **Hardhat Unit & Paymaster Integration Suite (`contracts/test/AgentVault.test.ts`):** 24 unit tests covering ERC-4337 `validateUserOp`, token transfers, owner single-use approvals, 3-of-5 recovery, and `AgentVaultPaymaster` atomic batch reservations.
4. **Python On-Chain Attack Scenarios (`agent/run_scenarios.py`):** Evaluates 7 live on-chain scenarios (`SCENARIO_0_BENIGN` + 6 attack vectors) against local Anvil (`31337`), verifying real EVM reverts, unchanged balances, and live `DetectorService._dispatch_freeze_on_chain` execution (`getStatus() == 1`).

Live Aevum Testnet (`44005`) evidence will be generated by `python test_live_aevum.py` into [`../ONCHAIN_EVIDENCE.md`](../ONCHAIN_EVIDENCE.md) following Phase 0 `tQDAY` funding and deployment.

---

## 6. How to Reproduce & Run Locally

### 1. Smart Contract Verification
```bash
git clone https://github.com/Sanidhya-devil/CodoSolo_AgentWallet.git
cd CodoSolo_AgentWallet/contracts
npm ci

forge build
node scripts/check-shanghai.mjs out
forge test -vv
npx hardhat test
```

### 2. Start Backend API (`http://localhost:8000`)
```bash
cd ..
pip install -r backend/requirements.txt
uvicorn backend.app:app --reload --port 8000
```

### 3. Run Attack Benchmark Suite (Local Anvil)
```bash
# Terminal 1: Start Anvil
anvil --chain-id 31337 --host 127.0.0.1 --port 8545

# Terminal 2: Deploy locally and run real on-chain Python scenarios
cd contracts
forge script script/DeployAevum.s.sol:DeployAevum \
  --rpc-url http://127.0.0.1:8545 \
  --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 \
  --broadcast
cd ..
RPC_URL=http://127.0.0.1:8545 python -m agent.run_scenarios
```

### 4. Deploy & Verify on Live Aevum Testnet (Chain ID `44005`)
```bash
cp .env.example .env
# Edit .env with funded keys and AGENT_ADDRESS / DETECTOR_ADDRESS / MERCHANT_ADDRESS / GUARDIAN_*_ADDRESS

cd contracts
forge script script/DeployAevum.s.sol:DeployAevum \
  --rpc-url https://rpc-test.qday.info \
  --private-key "$OWNER_PRIVATE_KEY" \
  --broadcast \
  --legacy
cd ..

python test_live_aevum.py
cat ONCHAIN_EVIDENCE.md
```

### 5. Launch Cyber Cockpit Dashboard (`http://localhost:3000`)
```bash
cd dashboard
npm install
npm run dev
```
Open **`http://localhost:3000`** to inspect live on-chain data from `deployments.json` / Aevum RPC (or local simulation mode prior to live deployment).

---

## 7. Compliance & Safety Statement

Team CodoSolo affirms that this codebase contains no malicious code, no exploits against the QDay platform or participants, and strictly uses test tokens (`tUSD8`, `tQDAY`) with zero real-world financial risk. All contracts adhere strictly to the principle of least-privilege permissions and verifiable on-chain auditability.
