"""Offline execution of the workflow's isolated Python step against synthetic SQLite."""
import datetime as dt
import pathlib
import sqlite3
import textwrap
import unittest
from urllib.parse import parse_qs, urlsplit

ROOT = pathlib.Path(__file__).resolve().parents[1]
workflow = (ROOT / ".github/workflows/daily-actions.yml").read_text()
step = textwrap.dedent(workflow.split("        run: |\n", 1)[1])
scope = {"__name__": "fixture"}
exec(compile(step, "daily-actions.yml", "exec"), scope)
receiver = "https://health.sassmaker.com/v1/fleet/daily-actions"
now = dt.datetime.fromisoformat("2026-01-01T18:30:00+00:00")
end = int(now.timestamp())
start = end - 86400


class Aggregate(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.calls = []
        self.env = dict(ACCOUNT="a"*32, TOKEN="d1", ACTIONS_ID_TOKEN_REQUEST_TOKEN="runner",
                        ACTIONS_ID_TOKEN_REQUEST_URL="https://example.test/?api-version=2")
        self.db.execute("CREATE TABLE application_events(job_id,created_at,status,prior_status,source)")

    def send(self, url, token, payload=None):
        self.calls.append((url, token, payload))
        if len(self.calls) == 1:
            self.assertTrue(url.startswith("https://api.cloudflare.com/client/v4/accounts/"))
            self.assertEqual(token, "d1")
            self.assertEqual(payload["params"], [start, end])
            total, = self.db.execute(payload["sql"], payload["params"]).fetchone()
            return {"success": True, "result": [{"success": True, "results": [{"total": total}]}]}
        if len(self.calls) == 2:
            self.assertEqual(token, "runner")
            self.assertEqual(parse_qs(urlsplit(url).query)["audience"], [receiver])
            self.assertIsNone(payload)
            return {"value": "oidc"}

    def publish(self, expected):
        scope["publish"](now, self.env, self.send)
        self.assertEqual(len(self.calls), 3)
        self.assertEqual(self.calls[-1], (receiver, "oidc", {"date": "2026-01-01", "count": expected}))

    def insert(self, rows):
        self.db.executemany("INSERT INTO application_events VALUES (?,?,?,?,?)", rows)

    def test_window(self):
        self.insert([
            ('a', start, 'applied', 'ready', 'tracker'),
            ('a', start + 2, 'applied', 'ready', 'tracker'),
            ('b', end - 1, 'applied', None, 'tracker'),
            ('c', start - 1, 'applied', None, 'tracker'),
            ('d', end, 'applied', None, 'tracker'),
            ('e', start, 'ready', None, 'tracker'),
            ('f', start, 'applied', 'applied', 'tracker'),
            ('g', start, 'applied', None, 'migration_snapshot'),
        ])
        self.publish(2)

    def test_empty(self):
        self.publish(0)

    def test_overflow_is_unknown(self):
        self.insert((i, start, 'applied', None, 'tracker') for i in range(5001))
        with self.assertRaises(ValueError):
            scope["publish"](now, self.env, self.send)
        self.assertEqual(len(self.calls), 1)

    def test_database_and_privileges(self):
        self.assertIn(scope["DATABASE"], (ROOT / "wrangler.toml").read_text())
        self.assertNotIn("uses:", workflow)
        self.assertIn("github.ref == 'refs/heads/main'", workflow)
        self.assertNotIn("pull_request", workflow)


if __name__ == "__main__":
    unittest.main()
