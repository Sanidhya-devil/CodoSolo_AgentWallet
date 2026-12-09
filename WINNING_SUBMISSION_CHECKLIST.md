# 🏆 AgentVault — Submission Readiness Checklist

**DoraHacks QDay Aevum Builder Challenge #1**  
**Deadline:** Dec 11, 2026, 16:00 HKT (08:00 UTC)  
**Team:** CodoSolo (Solo: Sanidhya Gupta)  
**Repo:** https://github.com/Sanidhya-devil/CodoSolo_AgentWallet

> **Cryptography Note:** Built for QDay's post-quantum network; EVM smart-account and transaction signatures currently use `secp256k1` ECDSA (EIP-191 / EIP-712).

---

## 📋 Core Requirements Status

| Requirement | Status | Evidence / Notes |
|-------------|--------|------------------|
| Public GitHub Repo | ✅ Ready | `github.com/Sanidhya-devil/CodoSolo_AgentWallet` |
| MIT License | ✅ Done | [`LICENSE`](LICENSE) |
| Aevum Testnet Deployment (`44005`) | ⏳ Pending User Action (Phase 0 Funding) | Obtain `tQDAY` from QDay Discord `#faucet` and run `DeployAevum.s.sol` to populate [`deployments.json`](deployments.json) |
| Verified Source Code on Explorer | ⏳ Pending User Action (Post-Deploy) | Verify `AgentVault`, `ERC8004Identity`, `ERC8004Reputation` on `explorer-test.qday.info` after broadcast |
| Live On-Chain Evidence (`8/8` tests) | ⏳ Pending User Action (Post-Deploy) | Run `python test_live_aevum.py` after deploy to populate [`ONCHAIN_EVIDENCE.md`](ONCHAIN_EVIDENCE.md) |
| Demo Video (3–5 min) | ⏳ Pending User Action (OBS Recording) | Record live walkthrough via OBS following [`docs/VIDEO_SCRIPT.md`](docs/VIDEO_SCRIPT.md) |
| `tUSD8` Stablecoin Integration | ✅ Implemented | Native 6-decimal token policy engine (`0x456569838f1d43009A91ebA4263147Afd7233483`), EIP-3009 & EIP-2612 deposits |
| Shanghai EVM Compliance | ✅ Verified | `solc 0.8.24`, OpenZeppelin `4.9.6`, `evm_version = "shanghai"`, `58 bytecode blobs checked — Shanghai-safe` (`check-shanghai.mjs`) |
| Smart Contract & Backend Tests | ✅ Verified (Unit & Fuzz) / ⏳ Pending Anvil E2E | Foundry `24/24` + `StdInvariant` `1/1` (`7` invariants, `256 runs` / `128k calls`), Hardhat `24/24`, Python unittest `10/10`; live Anvil E2E pending |
| ERC-8004-Inspired Identity & Reputation | ✅ Implemented | `ERC8004Identity.sol` AgentCard NFT + `ERC8004Reputation.sol` trust scoring (e.g. `95/100`) |
| Functional Dashboard & Backend | ✅ Verified (`1722` modules) | React dashboard (`http://localhost:3000`, `tsc` + `vite build` passed) + FastAPI JWT backend (`http://localhost:8000`) consuming `deployments.json` |
| Documentation & CI/CD | ✅ Implemented | `README.md`, `docs/*`, `LIVE_TEST_GUIDE.md`, `ONCHAIN_EVIDENCE.md`, `.github/workflows/ci.yml` |
| No Malicious Code | ✅ Confirmed | Compliance statement in [`docs/SUBMISSION.md`](docs/SUBMISSION.md) |

---

## 🎯 User Actions Required Before Final Submission

### 1. Fund Testnet Keys — Phase 0 (15 min)
```bash
# 1. Join QDay Discord: https://discord.gg/bYPhjmrSfK
# 2. Request tQDAY from #faucet for:
#    - OWNER_PRIVATE_KEY address (Deployer / Owner)
#    - AGENT_PRIVATE_KEY address
#    - DETECTOR_PRIVATE_KEY address
#    - GUARDIAN_1_PRIVATE_KEY .. GUARDIAN_3_PRIVATE_KEY addresses (needed for Test 8)
```

### 2. Configure `.env` & Deploy to QDay Aevum Testnet (10 min)
```bash
cp .env.example .env
# Edit .env with funded keys AND explicit deployment role addresses:
#   AGENT_ADDRESS, DETECTOR_ADDRESS, MERCHANT_ADDRESS, GUARDIAN_1_ADDRESS .. GUARDIAN_5_ADDRESS

cd contracts
forge script script/DeployAevum.s.sol:DeployAevum \
  --rpc-url https://rpc-test.qday.info \
  --private-key "$OWNER_PRIVATE_KEY" \
  --broadcast \
  --legacy
cd ..
```
Verify [`deployments.json`](deployments.json) is populated with your live Aevum addresses, and verify contract source code on `https://explorer-test.qday.info`.

### 3. Run Live Verification Suite (5 min)
```bash
python test_live_aevum.py
# Verify all 8 tests pass and ONCHAIN_EVIDENCE.md contains real explorer-test.qday.info/tx/... links
```

### 4. Verify Dashboard & Backend Live Mode (5 min)
```bash
# Terminal 1: Backend API
uvicorn backend.app:app --reload --port 8000

# Terminal 2: Dashboard UI
cd dashboard && npm run dev
# Open http://localhost:3000
# Switch MetaMask to QDay Aevum Testnet (44005)
# Verify green "LIVE" indicator and live on-chain KPIs / ERC-8004 agents
```

### 5. Record Demo Video via OBS (15 min)
- Follow [`docs/VIDEO_SCRIPT.md`](docs/VIDEO_SCRIPT.md) (`1920x1080`, `http://localhost:3000`)
- Show live explorer links from [`ONCHAIN_EVIDENCE.md`](ONCHAIN_EVIDENCE.md)
- Show dashboard `LIVE` indicator, Attack Simulator (`staticCall` / containment), `3 consecutive rejections` or `4 requests in 5.0s` auto-freeze, ERC-8004 AgentCard (`95/100`), and 3-of-5 guardian recovery + owner veto

### 6. Final Submission Gate
- [ ] [`deployments.json`](deployments.json) populated with live Aevum (`44005`) addresses
- [ ] Contract source code verified on `https://explorer-test.qday.info`
- [ ] All 8 rows in [`ONCHAIN_EVIDENCE.md`](ONCHAIN_EVIDENCE.md) show real clickable `explorer-test.qday.info/tx/...` links
- [x] [`docs/TEST_REPORT.md`](docs/TEST_REPORT.md) updated with verified post-merge test counts *(Anvil E2E and Phase 0/1.5 live Aevum runs remain pending)*
- [ ] OBS demo video recorded & uploaded/linked
- [ ] CI green on `main` (`.github/workflows/ci.yml`)
- [ ] Submit via DoraHacks: GitHub Repo + Demo Video + [`ONCHAIN_EVIDENCE.md`](ONCHAIN_EVIDENCE.md)

---

## 📁 Key Files for Judges

| File | Purpose |
|------|---------|
| [`README.md`](README.md) | Project overview, architecture diagram, env vars, and quickstart |
| [`docs/SUBMISSION.md`](docs/SUBMISSION.md) | Formal DoraHacks submission package |
| [`ONCHAIN_EVIDENCE.md`](ONCHAIN_EVIDENCE.md) | Live testnet tx hashes + explorer links *(pending live run)* |
| [`docs/VIDEO_SCRIPT.md`](docs/VIDEO_SCRIPT.md) | 3:45 demo script with timestamps |
| [`docs/TEST_REPORT.md`](docs/TEST_REPORT.md) | Separated Foundry, `StdInvariant`, Hardhat & Python verification report |
| [`deployments.json`](deployments.json) | Single source of truth for Aevum (`44005`) contract addresses |
| [`test_live_aevum.py`](test_live_aevum.py) | Runnable live verification script |
| [`dashboard/src/App.tsx`](dashboard/src/App.tsx) | React owner cockpit (`http://localhost:3000`) |
| [`.github/workflows/ci.yml`](.github/workflows/ci.yml) | Foundry, Hardhat, Anvil scenarios, Dashboard, Live & Slither CI |

---

**Current State Summary:** Smart contract hardening, backend auth fixes, honest simulation/live separation, CI fixes, and documentation consistency updates are prepared in code; **Phase 0 `tQDAY` funding, Aevum deployment + explorer verification, `test_live_aevum.py` execution, and OBS demo video recording** remain pending user action before final submission.
