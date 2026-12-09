"""
Unit & contract-interaction tests for agent/run_scenarios.py, detector/detector_service.py,
and test_live_aevum.py.
Run with: python -m unittest agent.test_run_scenarios -v
"""

import json
import os
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from eth_account import Account
from web3 import Web3

from agent import run_scenarios
from detector.detector_service import DetectorService
import test_live_aevum


class _FakeCall:
    def __init__(self, result=None, exc=None):
        self._result = result
        self._exc = exc

    def call(self, _tx=None):
        if self._exc is not None:
            raise self._exc
        return self._result


class _FakeToken:
    def __init__(self, balances):
        self.address = Web3.to_checksum_address("0x2222222222222222222222222222222222222222")
        self._balances = dict(balances)
        w3 = Web3()
        self._contract = w3.eth.contract(address=self.address, abi=run_scenarios.ERC20_ABI)
        self.functions = SimpleNamespace(
            balanceOf=lambda addr: _FakeCall(result=self._balances.get(Web3.to_checksum_address(addr), 0))
        )

    def encode_abi(self, fn_name, args):
        return self._contract.encode_abi(fn_name, args=args)


class _FakeVault:
    def __init__(self, execute_call_exc=None, execute_call_result=b""):
        self.address = Web3.to_checksum_address("0x1111111111111111111111111111111111111111")
        w3 = Web3()
        self._contract = w3.eth.contract(address=self.address, abi=run_scenarios.VAULT_ABI)
        self.functions = SimpleNamespace(
            executeByAgent=lambda dest, val, data: _FakeCall(result=execute_call_result, exc=execute_call_exc)
        )

    def encode_abi(self, fn_name, args):
        return self._contract.encode_abi(fn_name, args=args)


class ScenarioRunnerAndLiveTests(unittest.TestCase):
    def test_discover_deployments_from_local_and_broadcast(self):
        with tempfile.TemporaryDirectory() as tmp:
            fake_w3 = MagicMock()
            fake_w3.eth.chain_id = 31337

            # Broadcast fallback discovery
            bcast_dir = os.path.join(tmp, "contracts", "broadcast", "DeployAevum.s.sol", "31337")
            os.makedirs(bcast_dir, exist_ok=True)
            with open(os.path.join(bcast_dir, "run-latest.json"), "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "transactions": [
                            {
                                "transactionType": "CREATE",
                                "contractName": "AgentVault",
                                "contractAddress": "0x00000000000000000000000000000000000000AA",
                                "transaction": {"from": "0x00000000000000000000000000000000000000BB"},
                            },
                            {
                                "transactionType": "CREATE",
                                "contractName": "MockUSD8",
                                "contractAddress": "0x00000000000000000000000000000000000000CC",
                                "transaction": {"from": "0x00000000000000000000000000000000000000BB"},
                            },
                            {
                                "transactionType": "CALL",
                                "function": "setAuthorizedDetector(address)",
                                "arguments": ["0x00000000000000000000000000000000000000DD"],
                            },
                        ]
                    },
                    f,
                )

            with patch.dict(os.environ, {}, clear=False):
                os.environ.pop("VAULT_ADDRESS", None)
                os.environ.pop("TUSD8_ADDRESS", None)
                discovered = run_scenarios.discover_deployments(fake_w3, tmp)

            self.assertEqual(discovered["vault"], "0x00000000000000000000000000000000000000AA")
            self.assertEqual(discovered["tusd8"], "0x00000000000000000000000000000000000000CC")
            self.assertEqual(discovered["detector"], "0x00000000000000000000000000000000000000DD")

            # deployments.local.json takes precedence on matching chainId
            with open(os.path.join(tmp, "deployments.local.json"), "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "chainId": 31337,
                        "vault": "0x0000000000000000000000000000000000001234",
                        "tusd8": "0x0000000000000000000000000000000000005678",
                    },
                    f,
                )
            with patch.dict(os.environ, {}, clear=False):
                os.environ.pop("VAULT_ADDRESS", None)
                os.environ.pop("TUSD8_ADDRESS", None)
                discovered_local = run_scenarios.discover_deployments(fake_w3, tmp)

            self.assertEqual(discovered_local["vault"], "0x0000000000000000000000000000000000001234")
            self.assertEqual(discovered_local["source"], "deployments.local.json")

    def test_decode_revert_reason_abi_string(self):
        w3 = Web3()
        encoded = w3.codec.encode(["string"], ["AgentVault: TOKEN_TX_LIMIT_EXCEEDED"]).hex()
        err = Exception(f"execution reverted: 0x08c379a0{encoded}")
        decoded = run_scenarios.decode_revert_reason(w3, err)
        self.assertIn("AgentVault: TOKEN_TX_LIMIT_EXCEEDED", decoded)

    def test_execute_expecting_revert_strict_checks(self):
        acct = Account.from_key(run_scenarios.ANVIL_DEV_KEYS[1])
        vault_addr = "0x1111111111111111111111111111111111111111"
        tusd8_addr = "0x2222222222222222222222222222222222222222"
        merch_addr = "0x3333333333333333333333333333333333333333"

        fake_w3 = MagicMock()
        fake_w3.eth.get_balance.return_value = 0

        # 1. If eth_call succeeds (no revert), must fail
        token = _FakeToken({vault_addr: 1000, merch_addr: 0})
        vault_ok = _FakeVault(execute_call_exc=None)
        ok, _, detail = run_scenarios.execute_expecting_revert(
            fake_w3, vault_ok, token, acct, tusd8_addr, 0, b"\x01\x02\x03\x04", "TX_LIMIT_EXCEEDED", [vault_addr, merch_addr]
        )
        self.assertFalse(ok)
        self.assertIn("UNEXPECTED_SUCCESS", detail)

        # 2. If eth_call reverts with wrong reason, must fail
        vault_wrong = _FakeVault(execute_call_exc=Exception("execution reverted: AgentVault: OTHER_ERROR"))
        ok, _, detail = run_scenarios.execute_expecting_revert(
            fake_w3, vault_wrong, token, acct, tusd8_addr, 0, b"\x01\x02\x03\x04", "TX_LIMIT_EXCEEDED", [vault_addr, merch_addr]
        )
        self.assertFalse(ok)
        self.assertIn("WRONG_REVERT_REASON", detail)

        # 3. If mined receipt has status == 1, must fail
        vault_revert = _FakeVault(execute_call_exc=Exception("execution reverted: AgentVault: TOKEN_TX_LIMIT_EXCEEDED"))
        with patch.object(run_scenarios, "send_tx", return_value={"status": 1, "tx_hash_hex": "0xabc"}):
            ok, _, detail = run_scenarios.execute_expecting_revert(
                fake_w3, vault_revert, token, acct, tusd8_addr, 0, b"\x01\x02\x03\x04", "TX_LIMIT_EXCEEDED", [vault_addr, merch_addr]
            )
        self.assertFalse(ok)
        self.assertIn("TX_DID_NOT_REVERT", detail)

        # 4. Succeeds only when eth_call matches reason, receipt.status == 0, and balances unchanged
        with patch.object(run_scenarios, "send_tx", return_value={"status": 0, "tx_hash_hex": "0xdef"}):
            ok, tx_hash, _ = run_scenarios.execute_expecting_revert(
                fake_w3, vault_revert, token, acct, tusd8_addr, 0, b"\x01\x02\x03\x04", "TX_LIMIT_EXCEEDED", [vault_addr, merch_addr]
            )
        self.assertTrue(ok)
        self.assertEqual(tx_hash, "0xdef")

    def test_detector_service_dispatches_freeze_and_checks_receipt(self):
        det = DetectorService()
        det.w3 = MagicMock()
        det.account = Account.from_key(run_scenarios.ANVIL_DEV_KEYS[2])
        det.vault_contract = MagicMock()
        det._dispatch_freeze_on_chain = MagicMock(return_value="0xfreeze123")

        res = None
        for i in range(3):
            res = det.process_transaction(
                sender="0xAgent",
                dest="0xTarget",
                value_wei=1_000_000,
                success=False,
                reason="RECIPIENT_NOT_ALLOWED",
                is_labeled_attack=True,
                tx_hash=f"0xtx{i}",
            )
        self.assertTrue(res["freeze_triggered"])
        self.assertEqual(res["tx_receipt"], "0xfreeze123")
        det._dispatch_freeze_on_chain.assert_called_once()

    def test_live_aevum_requires_deployed_vault_unless_overridden(self):
        with patch.object(test_live_aevum, "VAULT_ADDR", ""), \
             patch.object(test_live_aevum, "IDENTITY_ADDR", "0x1"), \
             patch.object(test_live_aevum, "REPUTATION_ADDR", "0x2"), \
             patch.object(test_live_aevum, "TUSD8_ADDR", "0x3"):
            self.assertFalse(test_live_aevum.validate_addresses_configured())

        with patch.object(test_live_aevum, "VAULT_ADDR", "0x1111111111111111111111111111111111111111"), \
             patch.object(test_live_aevum, "IDENTITY_ADDR", "0x2222222222222222222222222222222222222222"), \
             patch.object(test_live_aevum, "REPUTATION_ADDR", "0x3333333333333333333333333333333333333333"), \
             patch.object(test_live_aevum, "TUSD8_ADDR", "0x456569838f1d43009A91ebA4263147Afd7233483"):
            self.assertTrue(test_live_aevum.validate_addresses_configured())

    def test_live_aevum_expect_reverted_tx_rejects_false_positives(self):
        acct_key = run_scenarios.ANVIL_DEV_KEYS[1]
        vault_addr = "0x1111111111111111111111111111111111111111"
        merch_addr = "0x3333333333333333333333333333333333333333"
        token = _FakeToken({vault_addr: 5000, merch_addr: 0})

        fake_w3 = MagicMock()
        fake_w3.eth.get_balance.return_value = 0
        # RPC failure on eth_call with non-matching reason must NOT return True
        fake_w3.eth.call.side_effect = Exception("connection refused")
        ok, _, _, detail = test_live_aevum.expect_reverted_tx(
            fake_w3, acct_key, vault_addr, b"\x01\x02\x03\x04", "TOKEN_DAILY_LIMIT_EXCEEDED", token, [vault_addr, merch_addr]
        )
        self.assertFalse(ok)
        self.assertIn("Wrong revert reason", detail)

        # Matching eth_call revert + status=0 + unchanged balances -> True
        fake_w3.eth.call.side_effect = Exception("execution reverted: AgentVault: TOKEN_DAILY_LIMIT_EXCEEDED")
        with patch.object(
            test_live_aevum,
            "send_tx",
            return_value={"status": 0, "tx_hash_hex": "0xrevertedtx", "blockNumber": 12},
        ):
            ok, tx_hash, blk, _ = test_live_aevum.expect_reverted_tx(
                fake_w3, acct_key, vault_addr, b"\x01\x02\x03\x04", "TOKEN_DAILY_LIMIT_EXCEEDED", token, [vault_addr, merch_addr]
            )
        self.assertTrue(ok)
        self.assertEqual(tx_hash, "0xrevertedtx")
        self.assertEqual(blk, 12)


if __name__ == "__main__":
    unittest.main()
