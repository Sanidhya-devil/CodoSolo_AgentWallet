# Live Testnet Testing Guide

This guide walks you through deploying AgentVault and running live testnet verification on the **QDay Aevum Testnet** (Chain ID: `44005`).

> **Note:** Built for QDay's post-quantum network; EVM smart-account and transaction signatures currently use `secp256k1` ECDSA (EIP-191 / EIP-712).

## Prerequisites

1. **Foundry (`forge`, `cast`)** and **Node.js `>= 18`** (for compiling & deploying contracts)
2. **Python `>= 3.10`** with `web3`, `eth-account`, `python-dotenv` (or `pip install -r backend/requirements.txt`)
3. **`tQDAY` gas tokens** on QDay Aevum Testnet (`44005`)
4. **Private keys & addresses** for: Owner/Deployer, Agent, Detector, Merchant, and 5 Guardians (3+ guardian keys needed for Test 8)

## Quick Start

### 1. Install Dependencies
```bash
pip install -r backend/requirements.txt
# Or minimal live-test dependencies:
# pip install web3 eth-account python-dotenv
```

### 2. Get `tQDAY` Gas Tokens (Phase 0)
1. Join QDay Discord: https://discord.gg/bYPhjmrSfK
2. Go to the `#faucet` channel
3. Request `tQDAY` for your Owner/Deployer, Agent, Detector, and Guardian 1–3 addresses

### 3. Configure Environment
```bash
cp .env.example .env
# Edit .env with your private keys and deployment role addresses:
#   OWNER_PRIVATE_KEY, AGENT_PRIVATE_KEY, DETECTOR_PRIVATE_KEY
#   GUARDIAN_1_PRIVATE_KEY .. GUARDIAN_5_PRIVATE_KEY
#   AGENT_ADDRESS, DETECTOR_ADDRESS, MERCHANT_ADDRESS, GUARDIAN_1_ADDRESS .. GUARDIAN_5_ADDRESS
```

### 4. Deploy Contracts to QDay Aevum Testnet (`44005`)
`DeployAevum.s.sol` deploys `AgentVault`, `ERC8004Identity`, `ERC8004Reputation`, and `MockEntryPoint`, configures initial `tUSD8` / ETH policies and `authorizedDetector`, and writes root `deployments.json` (`AgentVaultPaymaster` is not deployed on Aevum):

```bash
cd contracts
forge script script/DeployAevum.s.sol:DeployAevum \
  --rpc-url https://rpc-test.qday.info \
  --private-key "$OWNER_PRIVATE_KEY" \
  --broadcast \
  --legacy
cd ..
```

Verify that root `deployments.json` now contains populated `vault`, `identity`, `reputation`, and `entryPoint` addresses alongside official `tUSD8` (`0x456569838f1d43009A91ebA4263147Afd7233483`).

### 5. Run Live Tests
```bash
python test_live_aevum.py
```

### 6. Verify Results
- Check console output for `✓ PASS` / `✗ FAIL`
- Open [`ONCHAIN_EVIDENCE.md`](ONCHAIN_EVIDENCE.md) for the generated submission evidence table
- Click explorer links on `https://explorer-test.qday.info` to verify each transaction on-chain

## Test Coverage

| Test | Description | Contract Calls / Expected Behavior |
|------|-------------|------------------------------------|
| 1 | Benign `$1.50 tUSD8` payment | `executeByAgent` succeeds (`status=1`) |
| 2 | Overspend `$50.00 > $5.00` cap | `executeByAgent` reverts (`TOKEN_TX_LIMIT_EXCEEDED`, `status=0`) |
| 3 | Daily cap bypass (`$1.50` + `$4.50` + `$4.50` = `$10.50 > $10.00`) | Transfers `<= $5.00` reach cumulative `$10.50` and revert (`TOKEN_DAILY_LIMIT_EXCEEDED`, `status=0`) |
| 4 | Unapproved recipient | `executeByAgent` reverts (`RECIPIENT_NOT_ALLOWED`, `status=0`) |
| 5 | Detector auto-freeze + unfreeze | `setAuthorizedDetector`, `freezeAgent` (triggered on `3` consecutive rejections or `4` requests in `5.0s`), `unfreezeAgent` |
| 6 | ERC-8004-inspired AgentCard + Reputation | `identity.register`, `reputation.giveFeedback` (e.g. score `95/100`) |
| 7 | Gasless deposit (EIP-3009 / EIP-2612) | `depositWithAuthorization` (EIP-3009) with EIP-2612 `depositWithPermit` support/fallback |
| 8 | 3-of-5 Guardian recovery + veto | `requestRecovery`, `approveRecovery` ×3, `vetoRecovery` |

## Expected Output Format

```text
======================================================================
CONNECTED TO AEVUM TESTNET (Chain ID: 44005, Block #XXXXXX)
======================================================================

📋 Contract Addresses (from deployments.json):
  AgentVault:        https://explorer-test.qday.info/address/<deployed_vault_address>
  ERC8004Identity:   https://explorer-test.qday.info/address/<deployed_identity_address>
  ERC8004Reputation: https://explorer-test.qday.info/address/<deployed_reputation_address>
  tUSD8 Token:       https://explorer-test.qday.info/token/0x456569838f1d43009A91ebA4263147Afd7233483

  Vault Status: ACTIVE
  Vault tUSD8 Balance: <funded_balance> tUSD8
  Vault Owner: <OWNER_ADDRESS> ✓ matches
  Agent Key: <AGENT_ADDRESS> ✓ matches
...
  RESULT: 8/8 tests passed (100%)

📄 Generated ONCHAIN_EVIDENCE.md with all transaction evidence
```

## Troubleshooting

### "Failed to connect to RPC"
- Check internet connection
- Verify RPC URL: `https://rpc-test.qday.info`

### "Insufficient funds for gas"
- Fund your Owner, Agent, Detector, and Guardian keys with `tQDAY` from the QDay Discord faucet
- Each key needs `~0.001–0.01 tQDAY` for gas (Guardian 1–3 need small gas balances for Test 8)

### "Vault address missing / empty in deployments.json"
- Run `DeployAevum.s.sol` on Chain ID `44005` first so `deployments.json` is populated with your deployed addresses

### "Transaction reverted: AGENT_FROZEN"
- Vault is frozen from a previous run
- Owner calls `unfreezeAgent()` before retrying

### "Nonce too high/low"
- Restart the script so `get_transaction_count` queries the latest confirmed nonce

## Contract Addresses Source of Truth

All contract addresses for QDay Aevum Testnet (`44005`) are stored in root [`deployments.json`](deployments.json):

- `tUSD8` (official Aevum stablecoin): `0x456569838f1d43009A91ebA4263147Afd7233483`
- `vault`, `identity`, `reputation`, `entryPoint`, `owner`, `agent`, `detector`: populated automatically by `contracts/script/DeployAevum.s.sol`

## Gas Estimation

| Operation | Estimated Gas | Estimated `tQDAY` Cost |
|-----------|---------------|------------------------|
| `executeByAgent` (payment) | ~150,000 | ~0.00015 `tQDAY` |
| `freezeAgent` | ~80,000 | ~0.00008 `tQDAY` |
| `unfreezeAgent` | ~50,000 | ~0.00005 `tQDAY` |
| `setAuthorizedDetector` | ~45,000 | ~0.000045 `tQDAY` |
| `requestRecovery` | ~100,000 | ~0.0001 `tQDAY` |
| `approveRecovery` | ~60,000 | ~0.00006 `tQDAY` |
| `vetoRecovery` | ~50,000 | ~0.00005 `tQDAY` |
| `depositWithAuthorization` / `depositWithPermit` | ~120,000 | ~0.00012 `tQDAY` |
| `ERC8004Identity.register` | ~180,000 | ~0.00018 `tQDAY` |
| `ERC8004Reputation.giveFeedback` | ~80,000 | ~0.00008 `tQDAY` |

## For CI/CD (GitHub Actions)

Add these secrets to your repository to enable the `live-testnet` job in [`.github/workflows/ci.yml`](.github/workflows/ci.yml):
- `OWNER_PRIVATE_KEY`
- `AGENT_PRIVATE_KEY`
- `DETECTOR_PRIVATE_KEY`
- `GUARDIAN_1_PRIVATE_KEY`
- `GUARDIAN_2_PRIVATE_KEY`
- `GUARDIAN_3_PRIVATE_KEY`

When secrets are absent, CI cleanly skips mutating testnet calls and runs a non-mutating check of `deployments.json` and `ONCHAIN_EVIDENCE.md`.

## Dashboard & Backend Live Data

Start the FastAPI backend and React dashboard after deployment:

```bash
# Terminal 1: Backend API (port 8000)
uvicorn backend.app:app --reload --port 8000

# Terminal 2: Dashboard UI (port 3000)
cd dashboard
npm install
npm run dev
```

Open **`http://localhost:3000`** and:
1. Click **"Switch to Aevum"** in MetaMask if not on Chain ID `44005`
2. Inspect live KPIs: Vault `tUSD8` balance, `spentToday`, `perTxCap`, `dailyCap`, and vault status
3. Open **ERC-8004 Agents** to view registered AgentCards and trust scores (e.g., `95/100`)
4. Use **Attack Simulator** (`staticCall` against deployed Aevum vault when connected, or clearly labeled `SIMULATION` mode when offline)

## Submission Checklist

- [ ] Phase 0 `tQDAY` funded and `DeployAevum.s.sol` broadcast on Aevum (`44005`)
- [ ] All 8 tests pass in `python test_live_aevum.py`
- [ ] `ONCHAIN_EVIDENCE.md` populated with real tx hashes + explorer links
- [ ] Contract sources verified on `https://explorer-test.qday.info`
- [ ] Dashboard displays live on-chain data on `http://localhost:3000`
- [ ] Demo video recorded via OBS per [`docs/VIDEO_SCRIPT.md`](docs/VIDEO_SCRIPT.md)
- [ ] [`docs/SUBMISSION.md`](docs/SUBMISSION.md) updated with live deployed addresses and evidence links
