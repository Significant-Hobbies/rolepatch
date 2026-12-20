import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { CANDIDATE, PREVIOUS, apiRequest, preflight } from './stage-telemetry-bindings.mjs';

const deploymentId = '22222222-2222-2222-2222-222222222222';
const releaseTag = 'd2d79f016df840d6429c73888ab08bbf02ded81e';
const rollbackTag = 'e15dc0b6b9bc570d9224681f8769691514328b1d';
const manifestSha = 'a'.repeat(64);

function fixture() {
  const bindings = Array.from({ length: 14 }, (_, index) => ({
    name: `BINDING_${index}`,
    type: index === 0 ? 'secret_text' : 'plain_text',
    ...(index === 0 ? {} : { text: 'fixture' }),
  }));
  const runtime = {
    main_module: 'worker.mjs',
    compatibility_date: '2024-12-30',
    compatibility_flags: ['nodejs_compat_v2'],
    assets: { asset_manifest_sha256: manifestSha, config: { run_worker_first: true } },
    modules: [
      {
        name: 'worker.mjs',
        content_type: 'application/javascript+module',
        content_base64: Buffer.from('export default {};').toString('base64'),
      },
    ],
  };
  const previous = {
    ...structuredClone(runtime),
    id: PREVIOUS,
    number: 1,
    annotations: { 'workers/tag': rollbackTag },
    bindings: structuredClone(bindings),
  };
  const candidate = {
    ...structuredClone(runtime),
    id: CANDIDATE,
    number: 2,
    annotations: { 'workers/tag': releaseTag },
    bindings: [
      ...structuredClone(bindings),
      { name: 'DODO_PAYMENTS_ENVIRONMENT', type: 'secret_text' },
      { name: 'DODO_PAYMENTS_WEBHOOK_KEY', type: 'secret_text' },
    ],
  };
  const active = {
    deployments: [
      {
        id: '33333333-3333-3333-3333-333333333333',
        created_on: '2026-12-20T13:56:07Z',
        versions: [{ version_id: CANDIDATE, percentage: 100 }],
      },
      {
        id: deploymentId,
        created_on: '2026-12-20T13:57:40Z',
        versions: [{ version_id: PREVIOUS, percentage: 100 }],
      },
    ],
  };
  const state = { previous, candidate, active, latest: candidate, reads: [] };
  const request = async (path) => {
    state.reads.push(path);
    if (path.endsWith('/deployments')) return state.active;
    if (path.endsWith('/latest')) return state.latest;
    if (path.endsWith(PREVIOUS)) return state.previous;
    if (path.endsWith(`${CANDIDATE}?include=modules,sourcemaps`)) return state.candidate;
    throw new Error('Unexpected read');
  };
  return { state, request };
}

test('returns content digests and counts from read-only exact version capability check', async () => {
  const { state, request } = fixture();
  const receipt = await preflight(request);
  assert.equal(state.reads.length, 5);
  assert.equal(receipt.versionIdentitiesMatch, true);
  assert.equal(receipt.activeDeploymentUnchanged, true);
  assert.equal(receipt.assetManifestSha256, manifestSha);
  assert.equal(receipt.modules, 1);
  assert.equal(receipt.priorBindings, 14);
  assert.equal(receipt.candidateBindings, 16);
  assert.equal(receipt.assetDigestPresent, true);
});

test('reports missing manifest evidence without claiming capability', async () => {
  const { state, request } = fixture();
  delete state.candidate.assets.asset_manifest_sha256;
  const receipt = await preflight(request);
  assert.equal(receipt.assetManifestSha256, null);
  assert.equal(receipt.assetDigestPresent, false);
  state.candidate.assets.asset_manifest_sha256 = [manifestSha];
  assert.equal((await preflight(request)).assetDigestPresent, false);
});

test('rejects provider permission errors', async () => {
  const { request } = fixture();
  await assert.rejects(
    preflight((path) => {
      if (path.includes(CANDIDATE)) throw new Error('HTTP 403');
      return request(path);
    }),
    /403/
  );
});

test('rejects changed latest, active traffic, bindings, runtime, or missing module content', async () => {
  for (const [mutate, error] of [
    [
      (f) => {
        f.latest = { ...f.candidate, id: PREVIOUS };
      },
      /Latest version/,
    ],
    [
      (f) => {
        f.active.deployments[1].versions[0].version_id = CANDIDATE;
      },
      /sole active/,
    ],
    [
      (f) => {
        f.candidate.bindings[1].text = 'changed';
      },
      /binding drift/,
    ],
    [
      (f) => {
        f.previous.bindings[0].text = 'unexpected value';
      },
      /sensitive binding/,
    ],
    [
      (f) => {
        f.candidate.compatibility_flags = [];
      },
      /compatibility metadata/,
    ],
    [
      (f) => {
        delete f.candidate.compatibility_date;
        delete f.previous.compatibility_date;
      },
      /compatibility metadata/,
    ],
    [
      (f) => {
        delete f.candidate.modules[0].content_base64;
      },
      /module content/,
    ],
    [
      (f) => {
        f.candidate.modules[0].content_base64 = '!!!';
      },
      /module content/,
    ],
    [
      (f) => {
        f.candidate.modules[0].content_base64 = '';
      },
      /module content/,
    ],
    [
      (f) => {
        f.candidate.assets.config = [];
      },
      /routing metadata/,
    ],
    [
      (f) => {
        f.latest = structuredClone(f.candidate);
        f.latest.bindings[0].text = 'fixture';
      },
      /sensitive binding/,
    ],
    [
      (f) => {
        f.candidate.env = { SECRET: { type: 'secret_text', text: 'fixture' } };
      },
      /sensitive binding/,
    ],
    [
      (f) => {
        f.previous.assets.jwt = 'fixture';
      },
      /asset upload credential/,
    ],
    [
      (f) => {
        f.candidate.assets.jwt = 'fixture';
      },
      /asset upload credential/,
    ],
    [
      (f) => {
        f.latest = structuredClone(f.candidate);
        f.latest.assets.jwt = 'fixture';
      },
      /asset upload credential/,
    ],
  ]) {
    const { state, request } = fixture();
    mutate(state);
    await assert.rejects(preflight(request), error);
  }
});

test('deployment chronology distinguishes fractional timestamps and rejects a tie', async () => {
  const { state, request } = fixture();
  state.active.deployments[0].created_on = '2026-12-20T13:57:40.000100Z';
  state.active.deployments[1].created_on = '2026-12-20T13:57:40.000900Z';
  const receipt = await preflight(request);
  assert.equal(receipt.activeDeploymentUnchanged, true);
  state.active.deployments.reverse();
  assert.equal((await preflight(request)).activeDeploymentUnchanged, true);
  state.active.deployments[0].created_on = state.active.deployments[1].created_on;
  await assert.rejects(preflight(request), /Ambiguous deployment chronology/);
});

test('HTTP adapter is GET-only, rejects redirects, and redacts provider error messages', async () => {
  const request = apiRequest('a'.repeat(32), 'fixture-token', async (url, options) => {
    assert.equal(
      url,
      `https://api.cloudflare.com/client/v4/accounts/${'a'.repeat(32)}/workers/example`
    );
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.authorization, 'Bearer fixture-token');
    assert.equal(options.body, undefined);
    return {
      ok: false,
      status: 403,
      json: async () => ({
        success: false,
        errors: [{ code: 10000, message: 'fixture-sensitive-provider-error' }],
      }),
    };
  });
  await assert.rejects(request('/workers/example'), {
    message: 'Provider GET failed (HTTP 403; codes 10000)',
  });
});

test('isolated read-only preflight keeps the normal manual deployment contract and guards the stage branch', () => {
  const workflow = readFileSync(
    new URL('../.github/workflows/deploy.yml', import.meta.url),
    'utf8'
  );
  assert.match(workflow, /pull_request:/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.ok(
    workflow.includes(
      "if: github.event_name == 'workflow_dispatch' && !inputs.stage_preflight && github.ref != 'refs/heads/agent/rolepatch-auth-telemetry-binding-stage-20261220'"
    )
  );
  assert.ok(
    workflow.includes(
      "if: github.event_name == 'workflow_dispatch' && inputs.stage_preflight && github.ref == 'refs/heads/agent/rolepatch-auth-telemetry-binding-stage-20261220'"
    )
  );
  assert.ok(workflow.includes('pnpm cf:build'));
  assert.match(workflow, /versions upload --env="" --tag \$\{\{ github\.sha \}\}/);
  assert.match(
    workflow,
    /WORKER_UPLOAD_OUTPUT: \$\{\{ steps\.upload\.outputs\.command-output \}\}/
  );
  assert.match(
    workflow,
    /versions deploy --env="" \$\{\{ steps\.uploaded-version\.outputs\.version-id \}\}@100% --yes/
  );
  assert.ok(workflow.includes('run: pnpm smoke:prod'));
  const stageJob = workflow.split('  telemetry-stage-preflight:')[1].split('  build-preview:')[0];
  assert.ok(stageJob.includes('run: node scripts/stage-telemetry-bindings.mjs'));
  assert.doesNotMatch(stageJob, /versions (?:upload|deploy)|wrangler-action/);
});
