# AgentVault: 3–5 Minute Video Pitch & Live Demo Script

> **Event:** DoraHacks QDay Aevum Builder Challenge #1  
> **Target Duration:** 3 minutes 45 seconds (Buffer: `< 5 minutes`)  
> **Speaker:** Sanidhya Gupta (Team CodoSolo)  
> **Format:** Split screen / Picture-in-Picture (Presenter + Live Web Browser / Terminal)

---

## ⏱️ Video Timeline Overview

| Section | Timestamp | Focus Area | On-Screen Visual |
| :--- | :--- | :--- | :--- |
| **1. Hook & Problem Statement** | 0:00 – 0:45 | The AI Agent Financial Dilemma | `AgentVault_Combined_Architecture.png` showing prompt injection risk & invariant defense |
| **2. Solution: AgentVault on Aevum** | 0:45 – 1:30 | QDay Aevum, `tUSD8` & Shanghai EVM | Dashboard Cockpit (`http://localhost:3000`) on Aevum Testnet (`#44005`) |
| **3. Live Demo: ERC-8004 Agent Discovery** | 1:30 – 2:15 | On-chain Agent Cards & Reputation | ERC-8004 Registry Tab, Trust Score `95/100`, `$1.50 tUSD8` payment |
| **4. Live Demo: Threat Containment** | 2:15 – 3:00 | Overspend & Burst Auto-Freeze | Attack Simulator `staticCall` / containment + `freezeAgent` |
| **5. Social Recovery & Architecture** | 3:00 – 3:30 | 3-of-5 Guardian Recovery + Owner Veto | Guardian Recovery Tab with 48h timelock & owner veto |
| **6. Closing & Vision** | 3:30 – 3:45 | Verification & Ecosystem Value | Terminal showing Foundry/Anvil tests, GitHub repo & Aevum Explorer links |

---

## 🎙️ Word-for-Word Narration & Action Script

### 1. Hook & Problem Statement (0:00 – 0:45)
**[Visual: Presenter on camera or title slide with `AgentVault_Combined_Architecture.png`]**

> "Hi everyone, I’m Sanidhya from Team CodoSolo, and today I’m presenting **AgentVault: Autonomous AI Agent Spending, Invariant Defense, and `tUSD8` Stablecoin Settlement for the QDay Aevum Testnet**."

**[Visual: Highlight the Agent -> Smart Account / Policy Engine -> Detect / Freeze path in the architecture diagram]**

> "Autonomous AI agents and Model Context Protocol servers are ushering in machine-to-machine commerce. But they present a critical financial security challenge: **how do you give an autonomous agent a wallet without risking your entire treasury?**
>
> If an LLM hallucinates, hits a prompt injection, or leaks its session key, an attacker can drain funds in seconds. Off-chain prompt filters are probabilistic and not enough. Financial safety must be an **immutable, on-chain invariant**."

---

### 2. The Solution: AgentVault on QDay Aevum (0:45 – 1:30)
**[Visual: Screen share opens `http://localhost:3000` — the AgentVault Dashboard]**

> "Enter **AgentVault**, engineered for the **QDay Aevum Testnet**. Because Aevum enforces strict **Shanghai EVM** compatibility, we compiled our contracts with Solidity `0.8.24` and OpenZeppelin `4.9.6` targeting `shanghai`, and verified **zero Cancun opcodes** using `check-shanghai.mjs`."

**[Visual: Hover over the Top Banner showing `QDay Aevum Testnet (44005)` / `LIVE` badge and KPI cards reading from `deployments.json`]**

> "Here in our Telemetry Cockpit, the vault holds **`tUSD8`**—the official stablecoin on Aevum—with gasless funding supported via both EIP-3009 `depositWithAuthorization` and EIP-2612 `depositWithPermit`. Inside `AgentVault.sol`, we enforce native token velocity policies:
> - An atomic per-transaction cap of **`$5.00 tUSD8`**.
> - A rolling 24-hour daily cap of **`$10.00 tUSD8`**.
> - And strict recipient, target, and function-selector allowlists."

---

### 3. Live Demo: ERC-8004 Trustless Agents Discovery (1:30 – 2:15)
**[Visual: Click on the `ERC-8004 AGENTS` tab in the sidebar]**

> "For autonomous service discovery, AgentVault includes ERC-8004-inspired Identity and Reputation registries. Every agent has an on-chain **ERC-721 AgentCard** linked to its metadata URI and a verifiable on-chain trust score.
>
> Let's check Agent #1, whose verified trust score is **`95/100`**, and execute an in-policy **`$1.50 tUSD8`** payment."

**[Visual: Execute `$1.50 tUSD8` payment and inspect the confirmed transaction / explorer link and updated Daily Spend `$1.50 / $10.00 tUSD8`]**

> "The vault verifies the recipient is allowlisted, checks both per-transaction and daily caps, delivers `1.50 tUSD8`, and logs feedback on-chain."

---

### 4. Live Demo: Attack Containment in Action (2:15 – 3:00)
**[Visual: Click on the `Attack Simulator` tab]**

> "Now let’s see what happens under attack. Suppose a prompt injection tricks the agent into attempting an unauthorized **`$50.00 tUSD8`** transfer."

**[Visual: Run Scenario 1: Single-Transaction Overspend]**

> "Using a live `staticCall` against our deployed `AgentVault` contract, the EVM immediately rejects it with `TOKEN_TX_LIMIT_EXCEEDED`. Zero `tUSD8` leaves the vault."

**[Visual: Run Scenario 6 / Burst Probing and show the Anomaly Detector auto-freeze]**

> "Next, consider high-frequency probing. As soon as our Python Anomaly Detection Service observes **`3 consecutive policy rejections` or `4 requests within a 5.0-second window`**, it automatically calls `freezeAgent` using a least-privilege detector key that can only freeze—never withdraw funds or alter policies."

**[Visual: Watch status shift to `FROZEN`. Subsequent agent calls revert with `AGENT_FROZEN`]**

> "Notice the vault status is now **`FROZEN`**. Every subsequent agent call reverts with `AGENT_FROZEN`. The treasury stays 100% protected."

---

### 5. Social Recovery & Resilience (3:00 – 3:30)
**[Visual: Click on the `Guardian Recovery` tab]**

> "What if the agent key itself is permanently compromised?
>
> AgentVault enforces a **3-of-5 Guardian Social Recovery** flow. When 3 distinct guardians approve a recovery request, the vault enters **`RECOVERY_PENDING`**, halting agent execution and starting a **48-hour timelock**. During that 48-hour window, the legitimate owner can trigger an instant **Owner Veto** to cancel any malicious recovery."

---

### 6. Closing & Vision (3:30 – 3:45)
**[Visual: Switch to Terminal showing `forge test -vv`, `agent.run_scenarios`, and `ONCHAIN_EVIDENCE.md` explorer links]**

> "Across our Foundry unit tests, `StdInvariant` fuzzing, Hardhat suite, and on-chain Anvil and Aevum scenarios, AgentVault enforces financial safety as an immutable smart-account invariant.
>
> Built for QDay's post-quantum network—with current EVM smart-account signatures using `secp256k1` ECDSA—AgentVault delivers turnkey, auditable guardrails for autonomous AI commerce on Aevum. Thank you!"

---

## 🎬 Production & Recording Checklist

- [ ] **Prerequisite:** Phase 0 `tQDAY` funded, `DeployAevum.s.sol` broadcast (`deployments.json` populated), and `python test_live_aevum.py` run (`ONCHAIN_EVIDENCE.md` populated).
- [ ] **Resolution:** 1920x1080 (1080p, 60fps) recorded via OBS.
- [ ] **Browser & Services:** Backend running on `http://localhost:8000`, Dashboard open at `http://localhost:3000` (100%–110% zoom).
- [ ] **MetaMask:** Connected to `QDay Aevum Testnet` (Chain ID `44005`).
- [ ] **Terminal Window:** Ready with `forge test -vv`, `node scripts/check-shanghai.mjs out`, and `python -m agent.run_scenarios` / `ONCHAIN_EVIDENCE.md`.
- [ ] **Audio:** Clear microphone with zero background noise.
