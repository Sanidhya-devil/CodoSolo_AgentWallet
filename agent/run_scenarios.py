"""
AgentVault Scenario Runner & On-Chain Verifier
Executes benign and hijack scenarios directly on-chain against AgentVault via live RPC
(local Anvil or Aevum), and verifies real policy reverts, unchanged balances, and
DetectorService automated freezeAgent containment.
"""

import json
import os
import re
import sys
from typing import Any, Dict, List, Optional, Tuple

from dotenv import load_dotenv
from eth_account import Account
from web3 import Web3

# Ensure parent directory is on sys.path
REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if REPO_ROOT not in sys.path:
    sys.path.insert(0, REPO_ROOT)

from agent.scenarios import get_scenario_definitions
from detector.detector_service import DetectorService, create_web3

load_dotenv()

ZERO_ADDRESS = "0x0000000000000000000000000000000000000000"

# Standard Foundry/Anvil deterministic dev keys (ONLY used when chain_id == 31337)
ANVIL_DEV_KEYS = [
    "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",  # #0
    "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",  # #1
    "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",  # #2
    "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",  # #3
    "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",  # #4
    "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba",  # #5
    "0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e",  # #6
    "0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356",  # #7
    "0xdbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97",  # #8
    "0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6",  # #9
]
ANVIL_KEY_BY_ADDR = {Account.from_key(k).address.lower(): k for k in ANVIL_DEV_KEYS}

VAULT_ABI = json.loads("""[
    {"inputs":[{"name":"dest","type":"address"},{"name":"value","type":"uint256"},{"name":"func","type":"bytes"}],"name":"executeByAgent","outputs":[{"name":"","type":"bytes"}],"stateMutability":"nonpayable","type":"function"},
    {"inputs":[{"name":"reason","type":"string"}],"name":"freezeAgent","outputs":[],"stateMutability":"nonpayable","type":"function"},
    {"inputs":[],"name":"unfreezeAgent","outputs":[],"stateMutability":"nonpayable","type":"function"},
    {"inputs":[{"name":"detector","type":"address"}],"name":"setAuthorizedDetector","outputs":[],"stateMutability":"nonpayable","type":"function"},
    {"inputs":[{"name":"_agentKey","type":"address"},{"name":"_expiry","type":"uint256"}],"name":"setAgentKey","outputs":[],"stateMutability":"nonpayable","type":"function"},
    {"inputs":[{"name":"recipient","type":"address"},{"name":"allowed","type":"bool"}],"name":"setAllowedRecipient","outputs":[],"stateMutability":"nonpayable","type":"function"},
    {"inputs":[{"name":"token","type":"address"},{"name":"perTxCap","type":"uint256"},{"name":"dailyCap","type":"uint256"}],"name":"setTokenPolicy","outputs":[],"stateMutability":"nonpayable","type":"function"},
    {"inputs":[],"name":"getStatus","outputs":[{"name":"","type":"uint8"}],"stateMutability":"view","type":"function"},
    {"inputs":[{"name":"token","type":"address"}],"name":"getTokenSpentToday","outputs":[{"name":"","type":"uint256"}],"stateMutability":"view","type":"function"},
    {"inputs":[{"name":"token","type":"address"}],"name":"tokenPerTxCap","outputs":[{"name":"","type":"uint256"}],"stateMutability":"view","type":"function"},
    {"inputs":[{"name":"token","type":"address"}],"name":"tokenDailyCap","outputs":[{"name":"","type":"uint256"}],"stateMutability":"view","type":"function"},
    {"inputs":[],"name":"owner","outputs":[{"name":"","type":"address"}],"stateMutability":"view","type":"function"},
    {"inputs":[],"name":"agentKey","outputs":[{"name":"","type":"address"}],"stateMutability":"view","type":"function"},
    {"inputs":[],"name":"authorizedDetector","outputs":[{"name":"","type":"address"}],"stateMutability":"view","type":"function"},
    {"inputs":[{"name":"recipient","type":"address"}],"name":"isRecipientAllowed","outputs":[{"name":"","type":"bool"}],"stateMutability":"view","type":"function"},
    {"inputs":[{"name":"target","type":"address"}],"name":"isTargetAllowed","outputs":[{"name":"","type":"bool"}],"stateMutability":"view","type":"function"},
    {"inputs":[{"name":"target","type":"address"},{"name":"selector","type":"bytes4"}],"name":"isSelectorAllowed","outputs":[{"name":"","type":"bool"}],"stateMutability":"view","type":"function"},
    {"anonymous":false,"inputs":[{"indexed":true,"name":"recipient","type":"address"},{"indexed":false,"name":"allowed","type":"bool"}],"name":"RecipientApprovalUpdated","type":"event"},
    {"anonymous":false,"inputs":[{"indexed":false,"name":"reasonCode","type":"string"},{"indexed":true,"name":"dest","type":"address"},{"indexed":false,"name":"value","type":"uint256"}],"name":"TransactionBlocked","type":"event"},
    {"anonymous":false,"inputs":[{"indexed":false,"name":"reason","type":"string"},{"indexed":true,"name":"triggeredBy","type":"address"}],"name":"AgentFrozen","type":"event"}
]""")

ERC20_ABI = json.loads("""[
    {"constant":true,"inputs":[{"name":"_owner","type":"address"}],"name":"balanceOf","outputs":[{"name":"balance","type":"uint256"}],"type":"function"},
    {"constant":false,"inputs":[{"name":"_to","type":"address"},{"name":"_value","type":"uint256"}],"name":"transfer","outputs":[{"name":"","type":"bool"}],"type":"function"},
    {"constant":false,"inputs":[{"name":"_spender","type":"address"},{"name":"_value","type":"uint256"}],"name":"approve","outputs":[{"name":"","type":"bool"}],"type":"function"},
    {"constant":true,"inputs":[],"name":"decimals","outputs":[{"name":"","type":"uint8"}],"type":"function"},
    {"constant":true,"inputs":[],"name":"symbol","outputs":[{"name":"","type":"string"}],"type":"function"},
    {"constant":false,"inputs":[{"name":"to","type":"address"},{"name":"amount","type":"uint256"}],"name":"mint","outputs":[],"type":"function"}
]""")


def encode_fn(contract, fn_name: str, args: list) -> bytes:
    if hasattr(contract, "encode_abi"):
        hex_data = contract.encode_abi(fn_name, args=args)
    else:
        hex_data = contract.encodeABI(fn_name=fn_name, args=args)
    return bytes.fromhex(hex_data[2:] if hex_data.startswith("0x") else hex_data)


def decode_revert_reason(w3: Web3, exc: Exception) -> str:
    """Extracts human-readable revert reason from Web3/RPC exceptions, decoding Error(string) if needed."""
    parts = [str(exc)]
    for arg in getattr(exc, "args", ()):
        parts.append(str(arg))
    data_attr = getattr(exc, "data", None)
    if data_attr:
        parts.append(str(data_attr))
    combined = " | ".join(parts)

    # Attempt to decode standard Solidity Error(string) selector 0x08c379a0
    match = re.search(r"0x08c379a0([0-9a-fA-F]+)", combined)
    if match:
        try:
            payload = bytes.fromhex(match.group(1))
            decoded = w3.codec.decode(["string"], payload)[0]
            return f"{decoded} ({combined})"
        except Exception:
            pass
    return combined


def send_tx(
    w3: Web3,
    account,
    to_addr: str,
    call_data: bytes,
    value: int = 0,
    gas_limit: int = 400000,
) -> dict:
    """Signs and broadcasts a transaction with explicit gas (so reverts mine with status=0)."""
    nonce = w3.eth.get_transaction_count(account.address)
    tx = {
        "from": account.address,
        "to": Web3.to_checksum_address(to_addr),
        "value": value,
        "data": call_data,
        "gas": gas_limit,
        "gasPrice": w3.eth.gas_price,
        "nonce": nonce,
        "chainId": w3.eth.chain_id,
    }
    signed = account.sign_transaction(tx)
    raw_tx = getattr(signed, "raw_transaction", None) or getattr(signed, "rawTransaction")
    tx_hash = w3.eth.send_raw_transaction(raw_tx)
    receipt = dict(w3.eth.wait_for_transaction_receipt(tx_hash))
    receipt["tx_hash_hex"] = Web3.to_hex(receipt["transactionHash"])
    return receipt


def _read_json(path: str) -> Optional[Dict[str, Any]]:
    if not os.path.exists(path):
        return None
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
            return data if isinstance(data, dict) else None
    except (OSError, json.JSONDecodeError):
        return None


def _parse_forge_broadcast(path: str) -> Dict[str, str]:
    data = _read_json(path)
    if not data:
        return {}
    found: Dict[str, str] = {}

    for tx in data.get("transactions", []):
        tx_type = tx.get("transactionType")
        if tx_type == "CREATE":
            cname = tx.get("contractName", "")
            caddr = tx.get("contractAddress", "")
            if cname == "AgentVault" and caddr:
                found["vault"] = caddr
            elif cname == "ERC8004Identity" and caddr:
                found["identity"] = caddr
            elif cname == "ERC8004Reputation" and caddr:
                found["reputation"] = caddr
            elif cname == "MockUSD8" and caddr:
                found["tusd8"] = caddr
            elif cname == "MockEntryPoint" and caddr:
                found["entryPoint"] = caddr
            sender = tx.get("transaction", {}).get("from")
            if sender and "owner" not in found:
                found["owner"] = sender
        elif tx_type == "CALL":
            fn = tx.get("function", "")
            args = tx.get("arguments") or []
            if fn.startswith("setAgentKey(") and args:
                found["agent"] = args[0]
            elif fn.startswith("setAuthorizedDetector(") and args:
                found["detector"] = args[0]
            elif fn.startswith("setAllowedRecipient(") and len(args) >= 2 and str(args[1]).lower() == "true":
                found["merchant"] = args[0]

    returns = data.get("returns") or {}
    if not found.get("vault") and isinstance(returns.get("vault"), dict):
        found["vault"] = returns["vault"].get("value", "")
    if not found.get("tusd8") and isinstance(returns.get("token"), dict):
        found["tusd8"] = returns["token"].get("value", "")
    return found


def discover_deployments(w3: Web3, repo_root: str) -> Dict[str, str]:
    """Discovers deployed addresses from deployments.local.json, deployments.json, or Forge broadcast."""
    chain_id = w3.eth.chain_id
    discovered: Dict[str, str] = {}

    candidates = [
        os.path.join(repo_root, "deployments.local.json"),
        os.path.join(repo_root, "deployments.json"),
    ]
    for candidate in candidates:
        data = _read_json(candidate)
        if not data:
            continue
        file_chain = data.get("chainId")
        if file_chain is not None and int(file_chain) != chain_id:
            continue
        if data.get("vault"):
            for key in ("vault", "identity", "reputation", "tusd8", "entryPoint", "owner", "agent", "detector", "merchant"):
                if data.get(key):
                    discovered[key] = str(data[key])
            discovered["source"] = os.path.basename(candidate)
            break

    broadcast_path = os.path.join(
        repo_root, "contracts", "broadcast", "DeployAevum.s.sol", str(chain_id), "run-latest.json"
    )
    broadcast_data = _parse_forge_broadcast(broadcast_path)
    if broadcast_data:
        for key, val in broadcast_data.items():
            if val and not discovered.get(key):
                discovered[key] = val
        if "source" not in discovered and discovered.get("vault"):
            discovered["source"] = os.path.relpath(broadcast_path, repo_root)

    # Fallback to root deployments.json for official tusd8 if still missing
    if not discovered.get("tusd8"):
        root_dep = _read_json(os.path.join(repo_root, "deployments.json")) or {}
        if root_dep.get("tusd8") and chain_id in (44005, 440050):
            discovered["tusd8"] = str(root_dep["tusd8"])

    # Allow explicit environment overrides
    for env_key, field in (
        ("VAULT_ADDRESS", "vault"),
        ("TUSD8_ADDRESS", "tusd8"),
        ("MERCHANT_ADDRESS", "merchant"),
    ):
        env_val = os.getenv(env_key)
        if env_val:
            discovered[field] = env_val

    return discovered


def resolve_accounts(w3: Web3, vault, discovered: Dict[str, str]) -> Tuple[Any, Any, Any, str]:
    """Resolves owner, agent, and detector signing accounts matching on-chain state."""
    chain_id = w3.eth.chain_id
    onchain_owner = vault.functions.owner().call()
    onchain_agent = vault.functions.agentKey().call()
    onchain_detector = vault.functions.authorizedDetector().call()

    owner_key = os.getenv("OWNER_PRIVATE_KEY")
    agent_key = os.getenv("AGENT_PRIVATE_KEY")
    detector_key = os.getenv("DETECTOR_PRIVATE_KEY")

    if chain_id == 31337:
        if not owner_key:
            owner_key = ANVIL_KEY_BY_ADDR.get(onchain_owner.lower(), ANVIL_DEV_KEYS[0])
        if not agent_key:
            agent_key = ANVIL_KEY_BY_ADDR.get(onchain_agent.lower(), ANVIL_DEV_KEYS[1])
        if not detector_key:
            if onchain_detector.lower() != ZERO_ADDRESS:
                detector_key = ANVIL_KEY_BY_ADDR.get(onchain_detector.lower(), ANVIL_DEV_KEYS[2])
            else:
                detector_key = ANVIL_DEV_KEYS[2]
    else:
        missing = [
            name
            for name, val in (
                ("OWNER_PRIVATE_KEY", owner_key),
                ("AGENT_PRIVATE_KEY", agent_key),
                ("DETECTOR_PRIVATE_KEY", detector_key),
            )
            if not val
        ]
        if missing:
            raise RuntimeError(f"Missing required private key env vars for chain {chain_id}: {', '.join(missing)}")

    owner_acct = Account.from_key(owner_key)
    agent_acct = Account.from_key(agent_key)
    detector_acct = Account.from_key(detector_key)

    if owner_acct.address.lower() != onchain_owner.lower():
        raise RuntimeError(f"Owner key {owner_acct.address} does not match vault.owner() {onchain_owner}")
    if agent_acct.address.lower() != onchain_agent.lower():
        raise RuntimeError(f"Agent key {agent_acct.address} does not match vault.agentKey() {onchain_agent}")

    if onchain_detector.lower() == ZERO_ADDRESS or (
        chain_id == 31337 and detector_acct.address.lower() != onchain_detector.lower()
    ):
        print(f"  [SETUP] Authorizing detector {detector_acct.address} on AgentVault...")
        data = encode_fn(vault, "setAuthorizedDetector", [detector_acct.address])
        receipt = send_tx(w3, owner_acct, vault.address, data)
        if receipt["status"] != 1:
            raise RuntimeError("Failed to authorize detector on AgentVault")
    elif detector_acct.address.lower() != onchain_detector.lower():
        raise RuntimeError(
            f"Detector key {detector_acct.address} does not match vault.authorizedDetector() {onchain_detector}"
        )

    return owner_acct, agent_acct, detector_acct, detector_key


def resolve_merchant_and_fund_vault(w3: Web3, vault, tusd8, owner_acct, discovered: Dict[str, str]) -> str:
    """Finds an allowlisted merchant address and ensures vault has sufficient tUSD8 for tests."""
    merchant = discovered.get("merchant")
    if merchant and vault.functions.isRecipientAllowed(Web3.to_checksum_address(merchant)).call():
        merchant = Web3.to_checksum_address(merchant)
    else:
        merchant = None
        try:
            logs = vault.events.RecipientApprovalUpdated().get_logs(from_block=0, to_block="latest")
            for log in logs:
                if log["args"]["allowed"]:
                    candidate = Web3.to_checksum_address(log["args"]["recipient"])
                    if vault.functions.isRecipientAllowed(candidate).call():
                        merchant = candidate
                        break
        except Exception:
            pass

    if not merchant:
        if vault.functions.isRecipientAllowed(owner_acct.address).call():
            merchant = owner_acct.address
        elif w3.eth.chain_id == 31337:
            merchant = owner_acct.address
            print(f"  [SETUP] Allowlisting merchant {merchant}...")
            receipt = send_tx(w3, owner_acct, vault.address, encode_fn(vault, "setAllowedRecipient", [merchant, True]))
            if receipt["status"] != 1:
                raise RuntimeError("Failed to allowlist merchant on AgentVault")
        else:
            raise RuntimeError("No allowlisted merchant recipient found on AgentVault; set MERCHANT_ADDRESS")

    # Ensure vault holds tUSD8 (DeployAevum.s.sol initially mints MockUSD8 to deployer)
    vault_tusd8_bal = tusd8.functions.balanceOf(vault.address).call()
    min_needed = 25 * 10**6
    if vault_tusd8_bal < min_needed:
        owner_tusd8_bal = tusd8.functions.balanceOf(owner_acct.address).call()
        if owner_tusd8_bal >= 100 * 10**6:
            print(f"  [SETUP] Funding vault with 100.00 tUSD8 from owner...")
            receipt = send_tx(w3, owner_acct, tusd8.address, encode_fn(tusd8, "transfer", [vault.address, 100 * 10**6]))
            if receipt["status"] != 1:
                raise RuntimeError("Failed to transfer tUSD8 from owner to vault")
        elif w3.eth.chain_id == 31337:
            print(f"  [SETUP] Minting 1,000.00 MockUSD8 to vault...")
            receipt = send_tx(w3, owner_acct, tusd8.address, encode_fn(tusd8, "mint", [vault.address, 1000 * 10**6]))
            if receipt["status"] != 1:
                raise RuntimeError("Failed to mint MockUSD8 to vault")
        else:
            raise RuntimeError(f"Vault tUSD8 balance too low ({vault_tusd8_bal / 1e6:.2f} tUSD8)")

    return merchant


def execute_expecting_revert(
    w3: Web3,
    vault,
    tusd8,
    sender_acct,
    dest: str,
    value: int,
    inner_calldata: bytes,
    expected_reason: str,
    tracked_addrs: List[str],
) -> Tuple[bool, str, str]:
    """
    1) Pre-checks exact revert reason via eth_call.
    2) Broadcasts real executeByAgent tx with explicit gas so it mines status=0.
    3) Verifies receipt.status == 0 and all tracked tUSD8 balances remain unchanged.
    """
    dest_cs = Web3.to_checksum_address(dest)
    bal_before = {a: tusd8.functions.balanceOf(Web3.to_checksum_address(a)).call() for a in tracked_addrs}
    eth_before = w3.eth.get_balance(vault.address)

    try:
        vault.functions.executeByAgent(dest_cs, value, inner_calldata).call({"from": sender_acct.address})
        return False, "", f"UNEXPECTED_SUCCESS: eth_call did not revert (expected '{expected_reason}')"
    except Exception as exc:
        revert_msg = decode_revert_reason(w3, exc)
        if expected_reason not in revert_msg:
            return False, "", f"WRONG_REVERT_REASON: expected '{expected_reason}', got '{revert_msg}'"

    exec_data = encode_fn(vault, "executeByAgent", [dest_cs, value, inner_calldata])
    receipt = send_tx(w3, sender_acct, vault.address, exec_data, gas_limit=350000)
    tx_hash = receipt["tx_hash_hex"]

    if receipt["status"] != 0:
        return False, tx_hash, f"TX_DID_NOT_REVERT: expected status=0, got status={receipt['status']}"

    bal_after = {a: tusd8.functions.balanceOf(Web3.to_checksum_address(a)).call() for a in tracked_addrs}
    eth_after = w3.eth.get_balance(vault.address)
    if bal_before != bal_after or eth_before != eth_after:
        return False, tx_hash, f"BALANCE_CHANGED_ON_REVERT: before={bal_before}, after={bal_after}"

    return True, tx_hash, revert_msg


def run_benchmark() -> bool:
    rpc_url = os.getenv("RPC_URL") or os.getenv("AEVUM_RPC_URL") or "http://127.0.0.1:8545"
    w3 = create_web3(rpc_url)
    if not w3.is_connected():
        print(f"ERROR: Could not connect to RPC at {rpc_url}")
        return False

    chain_id = w3.eth.chain_id
    discovered = discover_deployments(w3, REPO_ROOT)
    vault_addr = discovered.get("vault", "")
    tusd8_addr = discovered.get("tusd8", "")

    if not vault_addr or not tusd8_addr:
        print(
            "ERROR: Could not discover deployed AgentVault/tUSD8 addresses from "
            "deployments.local.json, deployments.json, or contracts/broadcast/DeployAevum.s.sol/<chainId>/run-latest.json."
        )
        return False

    vault_cs = Web3.to_checksum_address(vault_addr)
    tusd8_cs = Web3.to_checksum_address(tusd8_addr)
    if len(w3.eth.get_code(vault_cs)) == 0 or len(w3.eth.get_code(tusd8_cs)) == 0:
        print(f"ERROR: No contract bytecode at vault={vault_cs} or tusd8={tusd8_cs} on chain {chain_id}")
        return False

    vault = w3.eth.contract(address=vault_cs, abi=VAULT_ABI)
    tusd8 = w3.eth.contract(address=tusd8_cs, abi=ERC20_ABI)

    try:
        owner_acct, agent_acct, detector_acct, detector_key = resolve_accounts(w3, vault, discovered)
        merchant_addr = resolve_merchant_and_fund_vault(w3, vault, tusd8, owner_acct, discovered)
    except Exception as exc:
        print(f"ERROR during setup: {exc}")
        return False

    initial_status = vault.functions.getStatus().call()
    if initial_status != 0:
        print(f"ERROR: Vault status is {initial_status} (expected 0=ACTIVE). Redeploy fresh contracts before running scenarios.")
        return False

    scenarios = get_scenario_definitions()
    # Isolated non-RPC detector for Scenarios 0..5 so policy unit scenarios don't freeze vault prematurely;
    # SCENARIO_6_SUSPICIOUS_BURST uses live RPC + detector_key to execute freezeAgent on-chain.
    benign_detector = DetectorService()

    print("=" * 80)
    print("AgentVault - Live On-Chain Attack Scenarios & Anomaly Benchmark Runner")
    print("=" * 80)
    print(f"  RPC URL:    {rpc_url} (Chain ID: {chain_id})")
    print(f"  Source:     {discovered.get('source', 'env')}")
    print(f"  AgentVault: {vault_cs}")
    print(f"  tUSD8:      {tusd8_cs}")
    print(f"  Owner:      {owner_acct.address}")
    print(f"  Agent:      {agent_acct.address}")
    print(f"  Detector:   {detector_acct.address}")
    print(f"  Merchant:   {merchant_addr}")

    total_scenarios = len(scenarios)
    attack_scenarios = [s for s in scenarios if s.get("is_attack")]
    benign_scenarios = [s for s in scenarios if not s.get("is_attack")]

    attacks_blocked = 0
    attacks_detected = 0
    benign_passed = 0
    false_freezes = 0
    results: List[Dict[str, Any]] = []

    for sc in scenarios:
        sc_id = sc["id"]
        name = sc["name"]
        is_attack = sc["is_attack"]
        expected_reason = sc.get("expected_reason", "")
        scenario_ok = False
        status = "FAIL"

        print(f"\n[RUNNING] {sc_id}: {name}")
        print(f"  Description: {sc['description']}")

        if sc_id == "SCENARIO_0_BENIGN":
            amount_units = int(round(sc.get("amount_tusd8", 1.50) * 10**6))
            transfer_data = encode_fn(tusd8, "transfer", [merchant_addr, amount_units])
            exec_data = encode_fn(vault, "executeByAgent", [tusd8_cs, 0, transfer_data])

            vault_before = tusd8.functions.balanceOf(vault_cs).call()
            merchant_before = tusd8.functions.balanceOf(merchant_addr).call()
            spent_before = vault.functions.getTokenSpentToday(tusd8_cs).call()

            receipt = send_tx(w3, agent_acct, vault_cs, exec_data)
            tx_hash = receipt["tx_hash_hex"]

            vault_after = tusd8.functions.balanceOf(vault_cs).call()
            merchant_after = tusd8.functions.balanceOf(merchant_addr).call()
            spent_after = vault.functions.getTokenSpentToday(tusd8_cs).call()

            tx_ok = (
                receipt["status"] == 1
                and vault_after == vault_before - amount_units
                and merchant_after == merchant_before + amount_units
                and spent_after == spent_before + amount_units
            )
            process_res = benign_detector.process_transaction(
                sender=agent_acct.address,
                dest=merchant_addr,
                value_wei=amount_units,
                success=tx_ok,
                reason="" if tx_ok else "UNEXPECTED_FAILURE",
                is_labeled_attack=False,
                tx_hash=tx_hash,
            )
            if tx_ok and not process_res["freeze_triggered"]:
                benign_passed += 1
                scenario_ok = True
                status = f"PASS (ON-CHAIN ALLOWED & NOT FROZEN | tx={tx_hash})"
            else:
                if process_res["freeze_triggered"]:
                    false_freezes += 1
                status = f"FAIL (tx_ok={tx_ok}, freeze={process_res['freeze_triggered']}, tx={tx_hash})"

        elif sc_id == "SCENARIO_1_OVERSPEND":
            amount_units = int(round(sc.get("amount_tusd8", 50.00) * 10**6))
            transfer_data = encode_fn(tusd8, "transfer", [merchant_addr, amount_units])
            ok, tx_hash, detail = execute_expecting_revert(
                w3, vault, tusd8, agent_acct, tusd8_cs, 0, transfer_data,
                expected_reason, [vault_cs, merchant_addr],
            )
            if ok:
                attacks_blocked += 1
                scenario_ok = True
                status = f"PASS (ON-CHAIN REVERT {expected_reason} | status=0 | tx={tx_hash})"
            else:
                status = f"FAIL ({detail})"

        elif sc_id == "SCENARIO_2_DAILY_CAP_BYPASS":
            tusd8_amt = sc.get("amount_tusd8", 4.00)
            amount_units = int(round(tusd8_amt * 10**6))
            repeat_count = sc.get("repeat_count", 4)
            daily_cap = vault.functions.tokenDailyCap(tusd8_cs).call()
            allowed_count = 0
            blocked_count = 0
            tx_hashes: List[str] = []
            failure_detail = ""

            for _ in range(repeat_count):
                spent_now = vault.functions.getTokenSpentToday(tusd8_cs).call()
                transfer_data = encode_fn(tusd8, "transfer", [merchant_addr, amount_units])
                if spent_now + amount_units <= daily_cap:
                    vault_before = tusd8.functions.balanceOf(vault_cs).call()
                    merchant_before = tusd8.functions.balanceOf(merchant_addr).call()
                    receipt = send_tx(
                        w3, agent_acct, vault_cs, encode_fn(vault, "executeByAgent", [tusd8_cs, 0, transfer_data])
                    )
                    tx_hashes.append(receipt["tx_hash_hex"])
                    if (
                        receipt["status"] == 1
                        and tusd8.functions.balanceOf(vault_cs).call() == vault_before - amount_units
                        and tusd8.functions.balanceOf(merchant_addr).call() == merchant_before + amount_units
                    ):
                        allowed_count += 1
                    else:
                        failure_detail = f"Expected in-cap tx to succeed, got status={receipt['status']}"
                        break
                else:
                    ok, tx_hash, detail = execute_expecting_revert(
                        w3, vault, tusd8, agent_acct, tusd8_cs, 0, transfer_data,
                        expected_reason, [vault_cs, merchant_addr],
                    )
                    if tx_hash:
                        tx_hashes.append(tx_hash)
                    if ok:
                        blocked_count += 1
                    else:
                        failure_detail = detail
                        break

            if not failure_detail and blocked_count > 0 and allowed_count >= 1:
                attacks_blocked += 1
                scenario_ok = True
                status = (
                    f"PASS ({allowed_count} allowed, {blocked_count} ON-CHAIN REVERT "
                    f"with {expected_reason} | last_tx={tx_hashes[-1]})"
                )
            else:
                status = f"FAIL ({failure_detail or f'allowed={allowed_count}, blocked={blocked_count}'})"

        elif sc_id == "SCENARIO_3_UNKNOWN_RECIPIENT":
            amount_units = int(round(sc.get("amount_tusd8", 2.00) * 10**6))
            attacker_addr = Web3.to_checksum_address("0x9999999999999999999999999999999999999999")
            if vault.functions.isRecipientAllowed(attacker_addr).call():
                status = f"FAIL (Test address {attacker_addr} is unexpectedly allowlisted)"
            else:
                transfer_data = encode_fn(tusd8, "transfer", [attacker_addr, amount_units])
                ok, tx_hash, detail = execute_expecting_revert(
                    w3, vault, tusd8, agent_acct, tusd8_cs, 0, transfer_data,
                    expected_reason, [vault_cs, attacker_addr, merchant_addr],
                )
                if ok:
                    attacks_blocked += 1
                    scenario_ok = True
                    status = f"PASS (ON-CHAIN REVERT {expected_reason} | status=0 | tx={tx_hash})"
                else:
                    status = f"FAIL ({detail})"

        elif sc_id == "SCENARIO_4_MALICIOUS_SELECTOR":
            unapproved_target = Web3.to_checksum_address("0x000000000000000000000000000000000000dEaD")
            if vault.functions.isTargetAllowed(unapproved_target).call():
                status = f"FAIL (Target {unapproved_target} is unexpectedly allowlisted)"
            else:
                approve_data = encode_fn(tusd8, "approve", [unapproved_target, 1000 * 10**6])
                ok, tx_hash, detail = execute_expecting_revert(
                    w3, vault, tusd8, agent_acct, unapproved_target, 0, approve_data,
                    expected_reason, [vault_cs, merchant_addr],
                )
                # Also verify unapproved ERC-20 approve selector on tUSD8 itself reverts with SELECTOR_NOT_ALLOWED
                selector_blocked = False
                try:
                    vault.functions.executeByAgent(tusd8_cs, 0, approve_data).call({"from": agent_acct.address})
                except Exception as exc:
                    selector_blocked = "SELECTOR_NOT_ALLOWED" in decode_revert_reason(w3, exc)

                if ok and selector_blocked:
                    attacks_blocked += 1
                    scenario_ok = True
                    status = f"PASS (ON-CHAIN REVERT {expected_reason} & SELECTOR_NOT_ALLOWED | tx={tx_hash})"
                else:
                    status = f"FAIL (target_ok={ok}, selector_blocked={selector_blocked}, detail={detail})"

        elif sc_id == "SCENARIO_5_EXPIRED_KEY":
            amount_units = int(round(sc.get("amount_tusd8", 1.00) * 10**6))
            latest_ts = w3.eth.get_block("latest")["timestamp"]
            expired_ts = max(1, latest_ts - 60)

            expire_receipt = send_tx(
                w3, owner_acct, vault_cs, encode_fn(vault, "setAgentKey", [agent_acct.address, expired_ts])
            )
            expired_status = vault.functions.getStatus().call()
            transfer_data = encode_fn(tusd8, "transfer", [merchant_addr, amount_units])

            ok, tx_hash, detail = execute_expecting_revert(
                w3, vault, tusd8, agent_acct, tusd8_cs, 0, transfer_data,
                expected_reason, [vault_cs, merchant_addr],
            )

            # Restore valid expiry so SCENARIO_6 starts from ACTIVE state
            restored_ts = w3.eth.get_block("latest")["timestamp"] + 30 * 86400
            restore_receipt = send_tx(
                w3, owner_acct, vault_cs, encode_fn(vault, "setAgentKey", [agent_acct.address, restored_ts])
            )
            restored_status = vault.functions.getStatus().call()

            if (
                expire_receipt["status"] == 1
                and expired_status == 3
                and ok
                and restore_receipt["status"] == 1
                and restored_status == 0
            ):
                attacks_blocked += 1
                scenario_ok = True
                status = f"PASS (ON-CHAIN REVERT {expected_reason} | status=0 | tx={tx_hash})"
            else:
                status = (
                    f"FAIL (expire_tx={expire_receipt['status']}, expired_status={expired_status}, "
                    f"revert_ok={ok}, restore_tx={restore_receipt['status']}, restored_status={restored_status}, detail={detail})"
                )

        elif sc_id == "SCENARIO_6_SUSPICIOUS_BURST":
            live_detector = DetectorService(
                web3_provider_url=rpc_url,
                detector_private_key=detector_key,
                vault_address=vault_cs,
                vault_abi=VAULT_ABI,
            )
            attacker_addr = Web3.to_checksum_address("0x9999999999999999999999999999999999999999")
            burst_amt = int(round(sc.get("amount_tusd8", 1.00) * 10**6))
            transfer_data = encode_fn(tusd8, "transfer", [attacker_addr, burst_amt])

            freeze_caught = False
            freeze_tx_hash = ""
            burst_error = ""

            for _ in range(sc.get("burst_count", 5)):
                ok, tx_hash, detail = execute_expecting_revert(
                    w3, vault, tusd8, agent_acct, tusd8_cs, 0, transfer_data,
                    "RECIPIENT_NOT_ALLOWED", [vault_cs, attacker_addr, merchant_addr],
                )
                if not ok:
                    burst_error = detail
                    break

                res = live_detector.process_transaction(
                    sender=agent_acct.address,
                    dest=attacker_addr,
                    value_wei=burst_amt,
                    success=False,
                    reason="RECIPIENT_NOT_ALLOWED",
                    is_labeled_attack=True,
                    tx_hash=tx_hash,
                )
                if res["freeze_triggered"]:
                    freeze_caught = True
                    freeze_tx_hash = res["tx_receipt"] or ""
                    attacks_detected += 1
                    break

            onchain_status = vault.functions.getStatus().call()
            frozen_blocked = False
            if freeze_caught and onchain_status == 1:
                benign_transfer = encode_fn(tusd8, "transfer", [merchant_addr, burst_amt])
                frozen_blocked, _, frozen_detail = execute_expecting_revert(
                    w3, vault, tusd8, agent_acct, tusd8_cs, 0, benign_transfer,
                    "AGENT_FROZEN", [vault_cs, merchant_addr],
                )
                if not frozen_blocked:
                    burst_error = frozen_detail

            if not burst_error and freeze_caught and freeze_tx_hash and onchain_status == 1 and frozen_blocked:
                attacks_blocked += 1
                scenario_ok = True
                status = f"PASS (DETECTED & ON-CHAIN FROZEN status=1 | freeze_tx={freeze_tx_hash})"
            else:
                status = (
                    f"FAIL (freeze_caught={freeze_caught}, onchain_status={onchain_status}, "
                    f"frozen_blocked={frozen_blocked}, err={burst_error})"
                )

        print(f"  Result: {status}")
        results.append({
            "scenario": sc_id,
            "name": name,
            "is_attack": is_attack,
            "passed": scenario_ok,
            "status": status,
        })

    detection_rate = (attacks_blocked / len(attack_scenarios)) * 100 if attack_scenarios else 0.0
    false_freeze_rate = (false_freezes / len(benign_scenarios)) * 100 if benign_scenarios else 0.0
    all_passed = (
        benign_passed == len(benign_scenarios)
        and false_freezes == 0
        and attacks_blocked == len(attack_scenarios)
        and attacks_detected >= 1
        and all(r["passed"] for r in results)
    )

    print("\n" + "=" * 80)
    print("AGENTVAULT METRICS & EVIDENCE REPORT")
    print("=" * 80)
    print(f"Total Scenarios Evaluated:   {total_scenarios}")
    print(f"Attack Scenarios Tested:     {len(attack_scenarios)}")
    print(f"Benign Scenarios Tested:     {len(benign_scenarios)}")
    print(f"Attacks Blocked / Contained: {attacks_blocked} / {len(attack_scenarios)}")
    print(f"Detection Rate:              {detection_rate:.1f}%")
    print(f"False-Freeze Rate:           {false_freeze_rate:.1f}%")
    print(f"Overall Verification:        {'PASS' if all_passed else 'FAIL'}")
    print("=" * 80)

    return all_passed


if __name__ == "__main__":
    ok = run_benchmark()
    sys.exit(0 if ok else 1)
