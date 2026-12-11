"""Administrator API tests; mock PostgreSQL, retain real password hashing and sessions."""

import os
import unittest
from contextlib import contextmanager
from datetime import datetime, timezone
from unittest.mock import Mock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import admin_accounts as accounts, admin_auth as auth


class AdminAccountsTests(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(auth.router)
        app.include_router(accounts.router)

        self.client = TestClient(app)
        self.addCleanup(self.client.close)

        env = patch.dict(os.environ, {"APP_ENV": "development"})
        env.start()
        self.addCleanup(env.stop)

        auth._sessions.clear()
        auth._attempts.clear()

        self.addCleanup(auth._sessions.clear)
        self.addCleanup(auth._attempts.clear)

        self.existing = {
            "user_id": 1,
            "username": "admin",
            "full_name": "Existing Administrator",
            "is_active": True,
            "password_hash": auth.passwords.hash("existing-password"),
        }

        self.new = {
            "user_id": 2,
            "username": "new.admin",
            "full_name": "New Administrator",
            "is_active": True,
            "created_at": datetime.now(timezone.utc),
        }

        self.payload = {
            "username": "new.admin",
            "full_name": "New Administrator",
            "password": "new-long-password",
        }

        self.read = Mock()
        self.read.execute.return_value.fetchone.side_effect = None
        self.read.execute.return_value.fetchone.return_value = self.existing

        self.write = Mock()
        self.write.execute.return_value.fetchone.side_effect = [
            self.existing,
            self.new,
        ]

        @contextmanager
        def read_db():
            yield self.read

        @contextmanager
        def write_db():
            yield self.write

        for module, name, replacement in (
            (auth, "database", read_db),
            (accounts, "database", read_db),
            (accounts, "account_database", write_db),
        ):
            p = patch.object(module, name, replacement)
            p.start()
            self.addCleanup(p.stop)

    def login(self):
        result = self.client.post(
            "/api/v1/admin/login",
            json={
                "username": "admin",
                "password": "existing-password",
            },
        )

        self.assertEqual(result.status_code, 200)
        self.assertIn("HttpOnly", result.headers["set-cookie"])
        self.assertIn("SameSite=strict", result.headers["set-cookie"])
        self.assertEqual(
            self.client.get("/api/v1/admin/session").status_code,
            200,
        )

        return result

    def test_anonymous_cannot_list_or_create(self):
        self.assertEqual(
            self.client.get("/api/v1/admin/accounts").status_code,
            401,
        )

        self.assertEqual(
            self.client.post(
                "/api/v1/admin/accounts",
                json=self.payload,
            ).status_code,
            401,
        )

        self.write.execute.assert_not_called()

    def test_create_hashes_password_and_preserves_creator_session(self):
        self.login()

        response = self.client.post(
            "/api/v1/admin/accounts",
            json=self.payload,
        )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertEqual(response.json()["username"], "new.admin")
        self.assertNotIn("password", response.text)

        sql, params = self.write.execute.call_args.args

        self.assertIn("ON CONFLICT (username) DO NOTHING", sql)
        self.assertEqual(
            params[:2],
            ("new.admin", "New Administrator"),
        )

        self.assertTrue(params[2].startswith("$argon2"))
        self.assertTrue(
            auth.passwords.verify(
                self.payload["password"],
                params[2],
            )
        )

        self.assertEqual(
            self.client.get("/api/v1/admin/session").json()["user_id"],
            1,
        )

        # Simulate the newly created database row and verify
        # that the new administrator can authenticate.
        self.client.post("/api/v1/admin/logout")

        self.read.execute.return_value.fetchone.return_value = {
            **self.new,
            "password_hash": params[2],
        }

        response = self.client.post(
            "/api/v1/admin/login",
            json={
                "username": "new.admin",
                "password": self.payload["password"],
            },
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            self.client.get("/api/v1/admin/session").json()["user_id"],
            2,
        )

    def test_duplicate_username(self):
        self.login()

        self.write.execute.return_value.fetchone.side_effect = [
            self.existing,
            None,
        ]

        response = self.client.post(
            "/api/v1/admin/accounts",
            json=self.payload,
        )

        self.assertEqual(response.status_code, 409)

    def test_invalid_payload_not_echoed(self):
        self.login()

        invalid_payloads = (
            ("short_password", {"password": "short-pwd"}),
            ("below_minimum_length", {"password": "a" * 11}),
            ("above_maximum_length", {"password": "a" * 257}),
            ("invalid_username", {"username": "bad name"}),
            ("blank_full_name", {"full_name": "  "}),
            ("unexpected_field", {"is_active": False}),
            ("blank_password", {"password": " " * 12}),
        )

        for case, changes in invalid_payloads:
            with self.subTest(case=case):
                response = self.client.post(
                    "/api/v1/admin/accounts",
                    json={**self.payload, **changes},
                )

                self.assertEqual(response.status_code, 422)

                self.assertNotIn(
                    self.payload["password"],
                    response.text,
                )

                if "password" in changes and changes["password"].strip():
                    self.assertNotIn(
                        changes["password"],
                        response.text,
                    )

        self.write.execute.assert_not_called()

    def test_cross_origin_creation_blocked(self):
        self.login()

        for headers in (
            {"Sec-Fetch-Site": "cross-site"},
            {"Sec-Fetch-Site": "same-site"},
            {"Origin": "https://other.example"},
        ):
            with self.subTest(headers=headers):
                response = self.client.post(
                    "/api/v1/admin/accounts",
                    json=self.payload,
                    headers=headers,
                )

                self.assertEqual(response.status_code, 403)

        self.write.execute.assert_not_called()

    def test_list_metadata_only_and_pagination(self):
        self.login()

        self.read.execute.return_value.fetchall.return_value = [
            {
                **self.new,
                "password_hash": "never-return-this",
            }
        ] * 26

        response = self.client.get(
            "/api/v1/admin/accounts?offset=25"
        )

        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["has_more"])
        self.assertEqual(len(response.json()["accounts"]), 25)
        self.assertNotIn("password_hash", response.text)
        self.assertNotIn("never-return-this", response.text)

        self.assertEqual(
            self.read.execute.call_args.args[1],
            (26, 25),
        )

    def test_deactivated_creator_cannot_write(self):
        self.login()

        self.write.execute.return_value.fetchone.side_effect = [None]

        response = self.client.post(
            "/api/v1/admin/accounts",
            json=self.payload,
        )

        self.assertEqual(response.status_code, 401)
        self.assertEqual(self.write.execute.call_count, 1)

    def test_logout_revokes_access(self):
        self.login()

        self.assertEqual(
            self.client.post("/api/v1/admin/logout").status_code,
            200,
        )

        self.assertEqual(
            self.client.get("/api/v1/admin/accounts").status_code,
            401,
        )

    def test_bad_credentials_and_rate_limit(self):
        for _ in range(10):
            response = self.client.post(
                "/api/v1/admin/login",
                json={
                    "username": "admin",
                    "password": "wrong-password",
                },
            )

            self.assertEqual(response.status_code, 401)

        response = self.client.post(
            "/api/v1/admin/login",
            json={
                "username": "admin",
                "password": "existing-password",
            },
        )

        self.assertEqual(response.status_code, 429)


if __name__ == "__main__":
    unittest.main()