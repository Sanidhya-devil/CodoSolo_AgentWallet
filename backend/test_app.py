"""
FastAPI TestClient integration tests for AgentVault backend.
Run with: python -m unittest backend.test_app -v
"""

import json
import os
import tempfile
import unittest
from fastapi.testclient import TestClient

from backend import app as backend_app
from backend import db as backend_db


class BackendApiTestCase(unittest.TestCase):
    def setUp(self):
        self._tmp_dir = tempfile.TemporaryDirectory()
        self._orig_db_path = backend_db.DB_PATH
        self._orig_deployments_path = backend_app.DEPLOYMENTS_PATH

        backend_db.DB_PATH = os.path.join(self._tmp_dir.name, "test_agentvault.db")
        backend_app.DEPLOYMENTS_PATH = os.path.join(self._tmp_dir.name, "deployments.json")
        backend_db.init_db()
        backend_app.anomaly_detector.reset()
        self.client = TestClient(backend_app.app)

    def tearDown(self):
        backend_db.DB_PATH = self._orig_db_path
        backend_app.DEPLOYMENTS_PATH = self._orig_deployments_path
        self._tmp_dir.cleanup()

    def _signup_and_token(self, email="owner@example.com", role="owner"):
        res = self.client.post(
            "/api/auth/signup",
            json={
                "email": email,
                "username": "TestOwner",
                "password": "StrongPassword123",
                "role": role,
            },
        )
        self.assertEqual(res.status_code, 200, res.text)
        data = res.json()
        self.assertTrue(data["success"])
        return data["token"], data["user"]

    def test_signup_login_and_role_allowlist(self):
        # Disallowed role must be rejected
        bad_role = self.client.post(
            "/api/auth/signup",
            json={
                "email": "attacker@example.com",
                "username": "BadRole",
                "password": "StrongPassword123",
                "role": "admin",
            },
        )
        self.assertEqual(bad_role.status_code, 422)

        # Allowed roles succeed
        for idx, role in enumerate(["owner", "agent", "viewer"]):
            token, user = self._signup_and_token(email=f"user{idx}@example.com", role=role)
            self.assertEqual(user["role"], role)
            me = self.client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
            self.assertEqual(me.status_code, 200)
            self.assertEqual(me.json()["user"]["email"], f"user{idx}@example.com")

        # Login succeeds with valid password and fails with wrong password
        ok_login = self.client.post(
            "/api/auth/login",
            json={"email": "user0@example.com", "password": "StrongPassword123"},
        )
        self.assertEqual(ok_login.status_code, 200)
        self.assertIn("token", ok_login.json())

        bad_login = self.client.post(
            "/api/auth/login",
            json={"email": "user0@example.com", "password": "WrongPassword"},
        )
        self.assertEqual(bad_login.status_code, 401)

    def test_policy_auth_and_deployments_defaults(self):
        # Undeployed deployments.json falls back to empty strings (never hardcoded Anvil addresses)
        res_empty = self.client.get("/api/policy")
        self.assertEqual(res_empty.status_code, 200)
        self.assertEqual(res_empty.json()["vault_address"], "")
        self.assertEqual(res_empty.json()["owner_address"], "")

        # Populate deployments.json and verify default resolution
        with open(backend_app.DEPLOYMENTS_PATH, "w", encoding="utf-8") as f:
            json.dump(
                {
                    "chainId": 44005,
                    "vault": "0x1111111111111111111111111111111111111111",
                    "owner": "0x2222222222222222222222222222222222222222",
                },
                f,
            )

        res_dep = self.client.get("/api/policy")
        self.assertEqual(res_dep.status_code, 200)
        self.assertEqual(res_dep.json()["vault_address"], "0x1111111111111111111111111111111111111111")
        self.assertEqual(res_dep.json()["owner_address"], "0x2222222222222222222222222222222222222222")

        # Unauthenticated POST /api/policy -> 401
        unauth = self.client.post(
            "/api/policy",
            json={"per_tx_cap_eth": 2.0, "daily_cap_eth": 8.0},
        )
        self.assertEqual(unauth.status_code, 401)

        # Authenticated POST /api/policy -> 200 and logs current_user email (no NameError)
        token, _ = self._signup_and_token(email="policy.owner@example.com")
        auth_res = self.client.post(
            "/api/policy",
            headers={"Authorization": f"Bearer {token}"},
            json={"per_tx_cap_eth": 2.5, "daily_cap_eth": 9.0},
        )
        self.assertEqual(auth_res.status_code, 200, auth_res.text)
        self.assertEqual(auth_res.json()["vault_address"], "0x1111111111111111111111111111111111111111")

        # Verify activity log recorded current_user's email
        act_res = self.client.get("/api/activity")
        self.assertEqual(act_res.status_code, 200)
        activities = act_res.json()["activities"]
        self.assertTrue(any(a["sender"] == "policy.owner@example.com" and a["reason_code"] == "POLICY_UPDATED" for a in activities))

    def test_detector_evaluate_requires_auth(self):
        unauth = self.client.post(
            "/api/detector/evaluate",
            json={"amount_tusd8": 1.0, "success": False, "reason": "TX_LIMIT_EXCEEDED"},
        )
        self.assertEqual(unauth.status_code, 401)

        token, _ = self._signup_and_token(email="detector.user@example.com")
        auth_ok = self.client.post(
            "/api/detector/evaluate",
            headers={"Authorization": f"Bearer {token}"},
            json={"amount_tusd8": 1.0, "success": True, "reason": ""},
        )
        self.assertEqual(auth_ok.status_code, 200, auth_ok.text)
        self.assertFalse(auth_ok.json()["should_freeze"])

        # 3 consecutive rejections trigger freeze
        for i in range(3):
            resp = self.client.post(
                "/api/detector/evaluate",
                headers={"Authorization": f"Bearer {token}"},
                json={"amount_tusd8": 50.0, "success": False, "reason": f"REJECT_{i}"},
            )
            self.assertEqual(resp.status_code, 200)
        self.assertTrue(resp.json()["should_freeze"])

        # Reset works for authenticated caller
        reset_resp = self.client.post(
            "/api/detector/evaluate",
            headers={"Authorization": f"Bearer {token}"},
            json={"reset": True},
        )
        self.assertEqual(reset_resp.status_code, 200)
        self.assertFalse(reset_resp.json()["should_freeze"])
        self.assertEqual(reset_resp.json()["consecutive_rejections"], 0)

    def test_cors_and_policy_validation(self):
        # Allowed origin gets CORS header
        ok_cors = self.client.get("/api/health", headers={"Origin": "http://localhost:3000"})
        self.assertEqual(ok_cors.status_code, 200)
        self.assertEqual(ok_cors.headers.get("access-control-allow-origin"), "http://localhost:3000")

        # Disallowed origin does not get echoed back
        bad_cors = self.client.get("/api/health", headers={"Origin": "https://evil.example"})
        self.assertEqual(bad_cors.status_code, 200)
        self.assertIsNone(bad_cors.headers.get("access-control-allow-origin"))

        # perTxCap > dailyCap must return 400
        token, _ = self._signup_and_token(email="caps.owner@example.com")
        bad_caps = self.client.post(
            "/api/policy",
            headers={"Authorization": f"Bearer {token}"},
            json={"per_tx_cap_eth": 15.0, "daily_cap_eth": 5.0},
        )
        self.assertEqual(bad_caps.status_code, 400)


if __name__ == "__main__":
    unittest.main()
