"""Offline execution of the workflow's isolated Python step with synthetic service responses."""
import base64
import json
import datetime as dt
import pathlib
import textwrap
import unittest
import unittest.mock
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit

ROOT = pathlib.Path(__file__).resolve().parents[1]
workflow = (ROOT / ".github/workflows/daily-actions.yml").read_text()
step = textwrap.dedent(workflow.split("        run: |\n", 1)[1])
scope = {"__name__": "fixture"}
exec(compile(step, "daily-actions.yml", "exec"), scope)
receiver = "https://health.sassmaker.com/v1/fleet/daily-actions"
now = dt.datetime.fromisoformat("2026-01-01T18:30:00+00:00")

product = 'https://rolepatch.com/api/internal/fleet/daily-actions'


def fixture(audience, **updates):
    claims = dict(iss='https://token.actions.githubusercontent.com', aud=audience,
                  iat=100, nbf=95, exp=400)
    claims.update(updates)
    data = base64.urlsafe_b64encode(json.dumps(claims).encode()).decode().rstrip('=')
    return 'test.' + data + '.fixture'


class Aggregate(unittest.TestCase):
    def test_timing_and_audience(self):
        delay = scope['ready_delay']
        self.assertEqual(delay(fixture(receiver), receiver, 99), 3)
        self.assertEqual(delay(fixture(receiver), receiver, 105), 0)
        for updates in [dict(nbf=111), dict(exp=102), dict(iat=True), dict(iss='other'), dict(aud='other')]:
            with self.assertRaises(ValueError):
                delay(fixture(receiver, **updates), receiver, 100)

    def test_no_post_after_wrong_audience(self):
        for index, stage in ((1, 'source'), (3, 'delivery')):
            self.calls.clear()

            def wrong(*args):
                result = self.send(*args)
                if len(self.calls) == index:
                    return {'value': fixture('private')}
                return result

            with self.assertRaisesRegex(SystemExit, f'^Daily aggregate unavailable: {stage} identity timing or audience$'):
                scope['publish'](now, self.env, wrong)
            self.assertEqual(len(self.calls), index)

    def setUp(self):
        self.clock = unittest.mock.Mock()
        self.clock.time.return_value = 100
        original = scope['time']
        scope['time'] = self.clock
        self.addCleanup(scope.__setitem__, 'time', original)
        self.calls = []
        self.env = {
            'ACTIONS_ID_TOKEN_REQUEST_URL': 'https://pipelines.actions.githubusercontent.com/token?v=1',
            'ACTIONS_ID_TOKEN_REQUEST_TOKEN': 'runner',
        }
        self.result = {'date': '2026-01-01', 'count': 2}

    def send(self, url, token, payload=None):
        self.calls.append((url, token, payload))
        if len(self.calls) in (1, 3):
            self.assertEqual(token, 'runner')
            audience = product if len(self.calls) == 1 else receiver
            self.assertEqual(parse_qs(urlsplit(url).query), {'v': ['1'], 'audience': [audience]})
            self.assertIsNone(payload)
            return {'value': fixture(audience)}
        if len(self.calls) == 2:
            self.assertEqual((url, token, payload), (product, fixture(product), None))
            return self.result
        self.assertEqual((url, token, payload), (receiver, fixture(receiver), self.result))

    def test_single_read_and_delivery_separate_audiences(self):
        scope['publish'](now, self.env, self.send)
        self.assertEqual(len(self.calls), 4)
        self.assertEqual(self.clock.sleep.call_args_list, [unittest.mock.call(2)] * 2)
        self.calls.clear()
        self.result = {'date': '2025-12-31', 'count': 0}
        scope['publish'](now - dt.timedelta(seconds=1), self.env, self.send)
        self.assertEqual(len(self.calls), 4)

    def test_product_post_has_no_input_and_rejects_token_reuse(self):
        with patch('urllib.request.build_opener') as opener:
            response = opener.return_value.open.return_value.__enter__.return_value
            response.status = 200
            response.read.return_value = b'{"count":0}'
            scope['request'](product, 'fake')
            request = opener.return_value.open.call_args.args[0]
            self.assertEqual(request.get_method(), 'POST')
            self.assertIsNone(request.data)
            self.assertEqual(request.full_url, product)
            self.assertIsInstance(opener.call_args.args[0], scope['NoRedirect'])

        def reused(*args):
            result = self.send(*args)
            return {'value': fixture(product)} if len(self.calls) == 3 else result

        with self.assertRaisesRegex(SystemExit, '^Daily aggregate unavailable: receiver identity$'):
            scope['publish'](now, self.env, reused)
        self.assertEqual(len(self.calls), 3)

    def test_no_retry_or_private_errors(self):
        for index, stage in enumerate(('product identity', 'aggregate', 'receiver identity', 'delivery')):
            self.calls.clear()

            def fail(*args):
                if len(self.calls) == index:
                    raise HTTPError('private url', 403, 'private message', {}, None)
                return self.send(*args)

            with self.assertRaisesRegex(SystemExit, f'^Daily aggregate unavailable: {stage} HTTP 403$'):
                scope['publish'](now, self.env, fail)
            self.assertEqual(len(self.calls), index)

    def test_only_complete_aggregate(self):
        for result in ({}, {**self.result, 'date': '2025-12-31'}, {**self.result, 'private': 1},
                       *({**self.result, 'count': n} for n in (True, -1, 5001, None))):
            self.result = result
            self.calls.clear()
            with self.assertRaisesRegex(SystemExit, '^Daily aggregate unavailable: aggregate$'):
                scope['publish'](now, self.env, self.send)
            self.assertEqual(len(self.calls), 2)

    def test_identity_host_and_privileges(self):
        self.env['ACTIONS_ID_TOKEN_REQUEST_URL'] = 'https://example.org/'
        with self.assertRaises(SystemExit):
            scope['publish'](now, self.env, self.send)
        self.assertEqual(self.calls, [])
        self.assertNotIn('uses:', workflow)
        self.assertNotIn('secrets.', workflow)
        self.assertNotIn('pull_request', workflow)
        self.assertNotIn('workflow_dispatch', workflow)
        self.assertIn("github.event_name == 'schedule'", workflow)
        self.assertIn("github.run_attempt == '1'", workflow)
        self.assertIn("github.ref == 'refs/heads/main'", workflow)
        self.assertIn("github.repository_id == '1404321656'", workflow)
        self.assertIn("cancel-in-progress: false", workflow)
        self.assertIsNone(scope['NoRedirect']().redirect_request(None))


if __name__ == '__main__':
    unittest.main()
