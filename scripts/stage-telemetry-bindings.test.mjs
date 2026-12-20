import assert from 'node:assert/strict';
import test from 'node:test';
import { CANDIDATE, PREVIOUS, stage } from './stage-telemetry-bindings.mjs';

const stagedId = '11111111-1111-1111-1111-111111111111';
const deploymentId = '22222222-2222-2222-2222-222222222222';
const releaseTag = 'd2d79f016df840d6429c73888ab08bbf02ded81e';
const rollbackTag = 'e15dc0b6b9bc570d9224681f8769691514328b1d';
const manifestSha = 'a'.repeat(64);

function fixture() {
  const bindings = Array.from({ length: 14 }, (_, index) => ({
    name: `BINDING_${index}`, type: index === 0 ? 'secret_text' : 'plain_text',
    ...(index === 0 ? {} : { text: 'fixture' }),
  }));
  const runtime = {
    main_module: 'worker.mjs',
    compatibility_date: '2024-12-30',
    compatibility_flags: ['nodejs_compat_v2'],
    assets: { asset_manifest_sha256: manifestSha, config: { run_worker_first: true } },
    modules: [{ name: 'worker.mjs', content_type: 'application/javascript+module',
      content_base64: Buffer.from('export default {};').toString('base64') }],
  };
  const previous = { ...structuredClone(runtime), id: PREVIOUS, number: 1,
    annotations: { 'workers/tag': rollbackTag }, bindings: structuredClone(bindings) };
  const candidate = { ...structuredClone(runtime), id: CANDIDATE, number: 2,
    annotations: { 'workers/tag': releaseTag }, bindings: [...structuredClone(bindings),
      { name: 'DODO_PAYMENTS_ENVIRONMENT', type: 'secret_text' },
      { name: 'DODO_PAYMENTS_WEBHOOK_KEY', type: 'secret_text' }] };
  const staged = { ...structuredClone(candidate), id: stagedId, number: 3,
    bindings: structuredClone(bindings) };
  const active = { deployments: [{ id: '33333333-3333-3333-3333-333333333333',
    created_on: '2026-12-20T13:56:07Z', versions: [{ version_id: CANDIDATE, percentage: 100 }] },
  { id: deploymentId, created_on: '2026-12-20T13:57:40Z', versions: [{ version_id: PREVIOUS, percentage: 100 }] }] };
  const state = { previous, candidate, staged, active, latestBefore: candidate, latestAfter: staged,
    patches: [], afterActive: active };
  const request = async (method, path, body) => {
    if (method === 'PATCH') {
      assert.equal(path, '/workers/workers/resume-tailor/versions/latest?deploy=false');
      state.patches.push(body);
      return { id: stagedId };
    }
    assert.equal(method, 'GET');
    if (path.endsWith('/deployments')) return state.patches.length ? state.afterActive : state.active;
    if (path.endsWith('/latest')) return state.patches.length ? state.latestAfter : state.latestBefore;
    if (path.endsWith(PREVIOUS)) return state.previous;
    if (path.endsWith(`${CANDIDATE}?include=modules,sourcemaps`)) return state.candidate;
    if (path.endsWith(`${stagedId}?include=modules,sourcemaps`)) return state.staged;
    throw new Error('Unexpected request');
  };
  return { ...state, state, request };
}

test('patches only fourteen pinned inherited bindings, verifies the exact artifact, and leaves traffic on rollback', async () => {
  const { state, request } = fixture();
  const receipt = await stage(request);
  assert.equal(state.patches.length, 1);
  const patch = state.patches[0];
  assert.deepEqual(Object.keys(patch).sort(), ['annotations', 'bindings']);
  assert.deepEqual(patch.annotations, { 'workers/tag': releaseTag });
  assert.equal(patch.bindings.length, 14);
  assert.deepEqual(new Set(patch.bindings.map(({ name }) => name)),
    new Set(state.previous.bindings.map(({ name }) => name)));
  for (const binding of patch.bindings) {
    assert.deepEqual(Object.keys(binding).sort(), ['name', 'type', 'version_id']);
    assert.equal(binding.type, 'inherit');
    assert.equal(binding.version_id, PREVIOUS);
  }
  assert.equal(receipt.stagedVersion, stagedId);
  assert.equal(receipt.activeDeployment, deploymentId);
  assert.equal(receipt.activeVersion, PREVIOUS);
  assert.equal(receipt.assetManifestSha256, manifestSha);
  assert.equal(receipt.modules, 1);
  assert.equal(receipt.deployed, false);
});

test('does no write on provider permission failure', async () => {
  const { state, request } = fixture();
  await assert.rejects(stage((method, path, body) => {
    if (path.includes(CANDIDATE)) throw new Error('HTTP 403');
    return request(method, path, body);
  }), /403/);
  assert.equal(state.patches.length, 0);
});

test('does no write if latest changes, rollback changes, or bindings drift', async () => {
  for (const [mutate, error] of [
    [(f) => { f.latestBefore = { ...f.candidate, id: stagedId }; }, /Latest version/],
    [(f) => { f.active.deployments[1].versions[0].version_id = CANDIDATE; }, /sole active/],
    [(f) => { f.candidate.bindings[1].text = 'changed'; }, /binding drift/],
    [(f) => { f.previous.bindings[0].text = 'unexpected value'; }, /sensitive binding/],
    [(f) => { delete f.candidate.assets.asset_manifest_sha256; }, /manifest or routing/],
  ]) {
    const { state, request } = fixture();
    mutate(state);
    await assert.rejects(stage(request), error);
    assert.equal(state.patches.length, 0);
  }
});

test('rejects inactive candidate if code, assets, runtime, bindings or traffic differ after patch', async () => {
  for (const [mutate, error] of [
    [(f) => { f.staged.modules[0].content_base64 = Buffer.from('changed').toString('base64'); }, /artifact|runtime metadata/],
    [(f) => { f.staged.assets.asset_manifest_sha256 = 'b'.repeat(64); }, /artifact|runtime metadata/],
    [(f) => { f.staged.compatibility_flags = []; }, /artifact|runtime metadata/],
    [(f) => { f.staged.bindings.pop(); }, /binding metadata/],
    [(f) => { f.staged.number = 4; }, /Concurrent version/],
    [(f) => { f.afterActive = { deployments: [{ id: deploymentId, created_on: '2026-12-20T14:01:00Z',
      versions: [{ version_id: stagedId, percentage: 100 }] }] }; }, /sole active/],
  ]) {
    const { state, request } = fixture();
    mutate(state);
    await assert.rejects(stage(request), error);
    assert.equal(state.patches.length, 1);
  }
});
