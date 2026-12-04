# Live Testnet Testing Guide

This guide walks you through running AgentVault's live testnet verification on QDay Aevum Testnet (Chain ID: 44005).

## Prerequisites

1. **Python 3.10+** with `web3`, `eth-account`, `python-dotenv`
2. **tQDAY gas tokens** on Aevum testnet
3. **Private keys** for: Owner, Agent, Detector, and 3+ Guardians

## Quick Start

### 1. Install Dependencies
```bash
pip install web3 eth-account python-dotenv
```

### 2. Get tQDAY Gas Tokens
1. Join QDay Discord: https://discord.gg/bYPhjmrSfK
2. Go to `#faucet` channel
3. Request tokens for your addresses

### 3. Configure Environment
```bash
cp .env.example .env
# Edit .env with your private keys
```

### 4. Run Live Tests
```bash
python test_live_aevum.py
```

### 5. Verify Results
- Check console output for ✓ PASS / ✗ FAIL
- Open `ONCHAIN_EVIDENCE.md` for submission-ready evidence table
- Click explorer links to verify on-chain

## Test Coverage

| Test | Description | Contract Calls |
|------|-------------|----------------|
| 1 | Benign $1.50 tUSD8 payment | `executeByAgent` |
| 2 | Overspend $50 > $5 cap | `executeByAgent` (reverts) |
| 3 | Daily cap bypass $10.50 > $10 | `executeByAgent` (reverts) |
| 4 | Unapproved recipient | `executeByAgent` (reverts) |
| 5 | Detector auto-freeze + unfreeze | `setAuthorizedDetector`, `freezeAgent`, `unfreezeAgent` |
| 6 | ERC-8004 AgentCard + Reputation | `identity.register`, `reputation.giveFeedback` |
| 7 | Gasless EIP-3009 deposit | `depositWithAuthorization` |
| 8 | 3-of-5 Guardian recovery + veto | `requestRecovery`, `approveRecovery`×3, `vetoRecovery` |

## Expected Output

```
======================================================================
CONNECTED TO REAL ON-CHAIN AEVUM NODE (Chain ID: 44005, Block #XXXXXX)
======================================================================

📋 Contract Addresses:
  AgentVault:       https://explorer-test.qday.info/address/0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512
  ERC8004Identity:  https://explorer-test.qday.info/address/0x5FbDB2315678afecb367f032d93F642f64180aa3
  ERC8004Reputation: https://explorer-test.qday.info/address/0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0
  tUSD8 Token:      https://explorer-test.qday.info/token/0x456569838f1d43009A91ebA4263147Afd7233483

  Vault Status: ACTIVE
  Vault tUSD8 Balance: 1,000.00 tUSD8
  Vault Owner: 0x7099...79C8 ✓ matches
  Agent Key: 0x7099...79C8 ✓ matches

[TEST 1] Benign In-Policy Payment ($1.50 tUSD8)
======================================================================
  ✓ PASS
  Tx Hash: 0xabc123...
  Explorer: https://explorer-test.qday.info/tx/0xabc123...
  Details: Spent: 0.00 → 1.50 tUSD8 | Merchant: 0.00 → 1.50 tUSD8

[TEST 2] Overspend Attack ($50.00 tUSD8 > $5.00 Cap)
======================================================================
  ✓ PASS
  Tx Hash: 0xdef456...
  Explorer: https://explorer-test.qday.info/tx/0xdef456...
  Details: Reverted on-chain (status=0), Merchant balance unchanged: True

... (all tests)

======================================================================
LIVE ON-CHAIN TEST SUMMARY
======================================================================
  ✓ SCENARIO_0_BENIGN: ALLOWED (Expected: ALLOWED)
      Tx: https://explorer-test.qday.info/tx/0xabc123...
  ✓ SCENARIO_1_OVERSPEND: BLOCKED (Expected: BLOCKED (TX_LIMIT_EXCEEDED))
      Tx: https://explorer-test.qday.info/tx/0xdef456...
  ...

  RESULT: 8/8 tests passed (100%)

📄 Generated ONCHAIN_EVIDENCE.md with all transaction evidence
```

## Troubleshooting

### "Failed to connect to RPC"
- Check internet connection
- Verify RPC URL: `https://rpc-test.qday.info`
- Try alternative: `https://rpc-test.qday.info/`

### "Insufficient funds for gas"
- Fund your keys with tQDAY from Discord faucet
- Each test needs ~0.001 tQDAY for gas

### "Transaction reverted: AGENT_FROZEN"
- Vault is frozen from previous test
- Run unfreeze: Owner calls `unfreezeAgent()`
- Or wait for test 5 which handles freeze/unfreeze cycle

### "Nonce too high/low"
- Reset nonce by restarting test (uses `get_transaction_count`)
- Or manually set nonce in script

### "Contract not deployed at address"
- Verify contract addresses in `test_live_aevum.py` match deployed contracts
- Check explorer links in SUBMISSION.md

## Key Addresses (from SUBMISSION.md)

```
AgentVault:       0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512
ERC8004Identity:  0x5FbDB2315678afecb367f032d93F642f64180aa3
ERC8004Reputation: 0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0
tUSD8 Token:      0x456569838f1d43009A91ebA4263147Afd7233483
```

## Gas Estimation

| Operation | Estimated Gas | tQDAY Cost |
|-----------|---------------|------------|
| executeByAgent (payment) | ~150,000 | ~0.00015 tQDAY |
| freezeAgent | ~80,000 | ~0.00008 tQDAY |
| unfreezeAgent | ~50,000 | ~0.00005 tQDAY |
| setAuthorizedDetector | ~45,000 | ~0.000045 tQDAY |
| requestRecovery | ~100,000 | ~0.0001 tQDAY |
| approveRecovery | ~60,000 | ~0.00006 tQDAY |
| vetoRecovery | ~50,000 | ~0.00005 tQDAY |
| depositWithAuthorization | ~120,000 | ~0.00012 tQDAY |
| ERC-8004 register | ~180,000 | ~0.00018 tQDAY |
| giveFeedback | ~80,000 | ~0.00008 tQDAY |

**Total for full suite: ~0.001 tQDAY per key**

## For CI/CD (GitHub Actions)

Add these secrets to your repository:
- `OWNER_PRIVATE_KEY`
- `AGENT_PRIVATE_KEY`
- `DETECTOR_PRIVATE_KEY`
- `GUARDIAN_1_PRIVATE_KEY`
- `GUARDIAN_2_PRIVATE_KEY`
- `GUARDIAN_3_PRIVATE_KEY`

The workflow `.github/workflows/ci.yml` will run live tests on push to main.

## Dashboard Live Data

After running tests, start the dashboard to see live on-chain data:

```bash
cd dashboard
npm install
npm run dev
```

Open http://localhost:5173 and:
1. Click "Switch to Aevum" if not on chain 44005
2. Connect wallet (optional - read-only works without)
3. See live KPIs: Vault balance, spent today, per-tx cap, daily cap
4. Visit "ERC-8004 Agents" tab for live agent registry data
5. Use "Attack Simulator" to test policies (simulated)

## Submission Checklist

- [ ] All 8 tests pass (100%)
- [ ] ONCHAIN_EVIDENCE.md has real tx hashes + explorer links
- [ ] All explorer links clickable and show correct transactions
- [ ] Dashboard shows live data (green "LIVE" indicator in sidebar)
- [ ] Demo video recorded with live testnet interactions
- [ ] GitHub repo public with green CI badge
- [ ] SUBMISSION.md updated with live evidence references

---

**Need help?** Check the QDay Discord `#aevum-builder-challenge` channel or open an issue on GitHub.