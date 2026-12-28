import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { generateKeyPair, SignJWT } from 'jose';
import { dailyActions } from '../daily-actions.mjs';
import { withTiming } from '../timing.mjs';

const now = Date.parse('2026-01-01T18:30:00Z');
const end = now / 1000;
const url = 'https://rolepatch.com/api/internal/fleet/daily-actions';
const repo = 'Significant-Hobbies/rolepatch';
const keys = await generateKeyPair('RS256');
const claims = {
  iss: 'https://token.actions.githubusercontent.com',
  aud: url,
  sub: 'repo:Significant-Hobbies/rolepatch:ref:refs/heads/main',
  repository: repo,
  repository_id: '1404321656',
  repository_owner_id: '125749502',
  ref: 'refs/heads/main',
  ref_type: 'branch',
  workflow_ref: `${repo}/.github/workflows/daily-actions.yml@refs/heads/main`,
  runner_environment: 'github-hosted',
  event_name: 'schedule',
  iat: end,
  nbf: end,
  exp: end + 300,
};

async function request(overrides = {}, key = keys.privateKey) {
  const token = await new SignJWT({ ...claims, ...overrides })
    .setProtectedHeader({ alg: 'RS256' })
    .sign(key);
  return new Request(url, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
}

test('only signed main Actions tokens reach the database', async () => {
  let calls = 0;
  const env = {
    DB: {
      prepare() {
        calls++;
        throw new Error('private');
      },
    },
  };
  for (const change of [
    { aud: 'https://health.sassmaker.com/v1/fleet/daily-actions' },
    { aud: [url] },
    { iss: 'other' },
    { repository: 'other' },
    { repository_id: 'other' },
    { repository_owner_id: 'other' },
    { workflow_ref: 'other' },
    { job_workflow_ref: 'other' },
    { runner_environment: 'self-hosted' },
    { event_name: 'pull_request' },
    { sub: 'other' },
    { ref: 'refs/heads/dev' },
    { ref_type: 'tag' },
    { exp: end },
    { iat: end - 301 },
    { nbf: end + 1 },
  ]) {
    const res = await dailyActions(await request(change), env, keys.publicKey, now);
    assert.equal(res.status, 401);
  }
  const wrongKey = (await generateKeyPair('RS256')).privateKey;
  assert.equal(
    (await dailyActions(await request({}, wrongKey), env, keys.publicKey, now)).status,
    401
  );
  assert.equal(calls, 0);
  const failure = await dailyActions(await request(), env, keys.publicKey, now);
  assert.equal(calls, 1);
  assert.equal(failure.status, 503);
  assert.equal(await failure.text(), '');
});

test('reserved path never reaches telemetry or Next even with malformed requests', async () => {
  let calls = 0;
  const handler = withTiming(() => {
    calls++;
    return new Response();
  });
  for (const req of [
    new Request(url),
    new Request(url, { method: 'POST' }),
    new Request(`${url}?data=1`, { method: 'POST' }),
    new Request(url, { method: 'POST', headers: { origin: 'https://example.org' } }),
    new Request(url, { method: 'POST', body: 'ignored' }),
  ]) {
    const res = await handler(
      req,
      {},
      {
        waitUntil() {
          calls++;
        },
      }
    );
    assert.ok([401, 404].includes(res.status));
    assert.equal(res.headers.get('server-timing'), null);
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
    assert.equal(await res.text(), '');
  }
  assert.equal(calls, 0);
});

test('one bounded read counts distinct applied transitions on the complete India day', async () => {
  const db = new DatabaseSync(':memory:');

  db.exec('CREATE TABLE application_events(job_id,created_at INTEGER,status,prior_status,source)');
  let reads = 0;
  const env = {
    DB: {
      prepare(sql) {
        reads++;
        return { bind: (...args) => ({ first: (col) => db.prepare(sql).get(...args)[col] }) };
      },
    },
  };
  const signed = await request();
  signed.headers.set('content-length', '0');
  const req = new Request(signed, { body: '' });
  assert.notEqual(req.body, null);
  const read = async (r = req) => dailyActions(r, env, keys.publicKey, now);
  assert.deepEqual(await (await read()).json(), { date: '2026-01-01', count: 0 });
  const put = db.prepare('INSERT INTO application_events VALUES (?,?,?,?,?)');
  const start = end - 86400;
  for (const row of [
    ['a', start],
    ['a', start + 1],
    ['b', end - 1],
    ['early', start - 1],
    ['late', end],
    ['prior', start, 'applied', 'applied'],
    ['migration', start, 'applied', null, 'migration_snapshot'],
    ['not-applied', start, 'draft'],
  ]) {
    const [id, stamp, status = 'applied', prior = null, source = 'manual'] = row;
    put.run(id, stamp, status, prior, source);
  }
  const immutable = await request({
    event_name: 'workflow_dispatch',
    sub: 'repo:Significant-Hobbies@125749502/rolepatch@1404321656:ref:refs/heads/main',
  });
  assert.deepEqual(await (await read(immutable)).json(), { date: '2026-01-01', count: 2 });
  put.run('bad', null, 'applied', null, 'manual');
  assert.equal((await read()).status, 503);
  db.exec("DELETE FROM application_events WHERE job_id='bad'");
  for (let i = 8; i < 5000; i++) put.run('a', start, 'applied', null, 'manual');
  assert.equal((await read()).status, 200);
  put.run('a', start, 'applied', null, 'manual');
  assert.equal((await read()).status, 503);
  assert.equal(reads, 5);
  db.close();
});
