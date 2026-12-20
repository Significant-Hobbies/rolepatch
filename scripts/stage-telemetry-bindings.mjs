import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const PREVIOUS = 'eb50fdfd-a98b-43a5-b177-8a0c9eb471b5';
export const CANDIDATE = '90220446-0ee2-420e-9a3d-c60f75aa6f3f';
const ROLLBACK_TAG = 'e15dc0b6b9bc570d9224681f8769691514328b1d';
const RELEASE_TAG = 'd2d79f016df840d6429c73888ab08bbf02ded81e';
const EXTRA_BINDINGS = ['DODO_PAYMENTS_ENVIRONMENT', 'DODO_PAYMENTS_WEBHOOK_KEY'];
const VERSION_PATH = '/workers/workers/resume-tailor/versions';
const DEPLOYMENTS_PATH = '/workers/scripts/resume-tailor/deployments';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class StageError extends Error {}

function ensure(condition, message) {
  if (!condition) throw new StageError(message);
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  return value;
}

function same(left, right) {
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
}

function bindingList(version) {
  ensure(Array.isArray(version.bindings), 'Missing binding metadata');
  const bindings = version.bindings.map((binding) => {
    ensure(typeof binding.name === 'string' && typeof binding.type === 'string', 'Incomplete binding metadata');
    if (binding.type === 'secret_text' || binding.type === 'secret_key') {
      // Never accept or work with actual secret data. Provider reads should redact it.
      ensure(!['text', 'value', 'key_base64', 'key_jwk'].some((key) => binding[key] != null),
        'Provider returned sensitive binding data');
    }
    return binding;
  }).sort((left, right) => left.name.localeCompare(right.name));
  ensure(new Set(bindings.map((binding) => binding.name)).size === bindings.length, 'Duplicate binding names');
  return bindings;
}

function tag(version) {
  return version.annotations?.['workers/tag'] ?? version.annotations?.workers_tag;
}

function runtime(version, includeDependencies = true) {
  const fields = [
    'main_module', 'compatibility_date', 'compatibility_flags', 'limits',
    'usage_model', 'placement', 'cache_options', 'containers', 'migration_tag',
    'migrations', 'exports',
  ];
  if (includeDependencies) fields.push('package_dependencies');
  return Object.fromEntries(fields.map((key) => [key, version[key]]));
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function artifact(version) {
  ensure(typeof version.main_module === 'string', 'Missing Worker entrypoint metadata');
  ensure(typeof version.assets?.asset_manifest_sha256 === 'string' &&
    /^[0-9a-f]{64}$/i.test(version.assets.asset_manifest_sha256) &&
    version.assets.config && typeof version.assets.config === 'object',
  'Missing static asset manifest or routing metadata');
  ensure(Array.isArray(version.modules) && version.modules.length > 0, 'Missing Worker modules');
  const modules = version.modules.map((module) => {
    ensure(typeof module.name === 'string' && typeof module.content_type === 'string', 'Incomplete module metadata');
    ensure(typeof module.content_base64 === 'string', 'Missing module content');
    const digest = sha256(Buffer.from(module.content_base64, 'base64'));
    return { name: module.name, content_type: module.content_type, digest };
  }).sort((left, right) => left.name.localeCompare(right.name));
  ensure(new Set(modules.map((module) => module.name)).size === modules.length, 'Duplicate module names');
  ensure(modules.some((module) => module.name === version.main_module), 'Missing main Worker module');
  return { modules, assets: { sha256: version.assets.asset_manifest_sha256, config: version.assets.config },
    runtime: runtime(version) };
}

function assertActive(result) {
  ensure(Array.isArray(result.deployments) && result.deployments.length > 0 &&
    result.deployments.every((deployment) => Number.isFinite(Date.parse(deployment.created_on))),
  'Missing deployment chronology');
  const active = [...result.deployments].sort((left, right) =>
    Date.parse(right.created_on) - Date.parse(left.created_on))[0];
  ensure(active?.versions?.length === 1 && active.versions[0].version_id === PREVIOUS &&
    active.versions[0].percentage === 100 && UUID.test(active.id), 'Previous version is not the sole active deployment');
  return active.id;
}

export async function stage(request) {
  const initialDeployment = assertActive(await request('GET', DEPLOYMENTS_PATH));
  const previous = await request('GET', `${VERSION_PATH}/${PREVIOUS}`);
  const candidate = await request('GET', `${VERSION_PATH}/${CANDIDATE}?include=modules,sourcemaps`);
  ensure(previous.id === PREVIOUS && tag(previous) === ROLLBACK_TAG, 'Rollback version identity mismatch');
  ensure(candidate.id === CANDIDATE && tag(candidate) === RELEASE_TAG &&
    Number.isInteger(candidate.number), 'Candidate version identity mismatch');
  const priorBindings = bindingList(previous);
  const candidateBindings = bindingList(candidate);
  const extras = candidateBindings.filter((binding) => EXTRA_BINDINGS.includes(binding.name));
  ensure(priorBindings.length === 14 && candidateBindings.length === 16 &&
    extras.length === EXTRA_BINDINGS.length && extras.every((binding) => binding.type === 'secret_text') &&
    same(candidateBindings.filter((binding) => !EXTRA_BINDINGS.includes(binding.name)), priorBindings),
  'Unexpected binding drift before staging');
  const exactArtifact = artifact(candidate);
  ensure(same(previous.assets?.config, candidate.assets.config), 'Prior asset routing differs');
  ensure(same(runtime(previous, false), runtime(candidate, false)), 'Prior runtime metadata differs');
  ensure(assertActive(await request('GET', DEPLOYMENTS_PATH)) === initialDeployment,
    'Active deployment changed before staging');
  const latest = await request('GET', `${VERSION_PATH}/latest`);
  ensure(latest.id === CANDIDATE && latest.number === candidate.number, 'Latest version is no longer the verified candidate');

  const patched = await request('PATCH', `${VERSION_PATH}/latest?deploy=false`, {
    annotations: { 'workers/tag': RELEASE_TAG },
    bindings: priorBindings.map(({ name }) => ({ name, type: 'inherit', version_id: PREVIOUS })),
  });
  ensure(UUID.test(patched.id) && patched.id !== PREVIOUS && patched.id !== CANDIDATE,
    'Missing unique staged version identity');
  const staged = await request('GET', `${VERSION_PATH}/${patched.id}?include=modules,sourcemaps`);
  ensure(staged.id === patched.id && staged.number === candidate.number + 1 &&
    tag(staged) === RELEASE_TAG, 'Concurrent version change or bad staged identity');
  ensure(same(bindingList(staged), priorBindings), 'Staged binding metadata does not match rollback');
  ensure(same(artifact(staged), exactArtifact), 'Staged code, assets, or runtime metadata differs');
  const afterLatest = await request('GET', `${VERSION_PATH}/latest`);
  ensure(afterLatest.id === staged.id, 'Latest version changed after staging');
  ensure(assertActive(await request('GET', DEPLOYMENTS_PATH)) === initialDeployment,
    'Active deployment changed during staging');

  // Report opaque version IDs, content digests and counts only. Do not persist API responses.
  return {
    stagedVersion: staged.id,
    sourceVersion: CANDIDATE,
    sourceRevision: RELEASE_TAG,
    activeVersion: PREVIOUS,
    activeDeployment: initialDeployment,
    bindings: priorBindings.length,
    modules: exactArtifact.modules.length,
    moduleSetSha256: sha256(JSON.stringify(canonical(exactArtifact.modules))),
    assetManifestSha256: exactArtifact.assets.sha256,
    deployed: false,
  };
}

function apiRequest(account, token) {
  ensure(/^[0-9a-f]{32}$/i.test(account) && typeof token === 'string' && token.length > 0,
    'Missing existing Cloudflare CI binding');
  return async (method, path, body) => {
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(60_000),
    });
    // Error messages or response bodies may contain sensitive details. Never log them.
    const parsed = await response.json().catch(() => null);
    ensure(parsed && typeof parsed === 'object', `Provider ${method} returned non-JSON (HTTP ${response.status})`);
    const codes = (Array.isArray(parsed.errors) ? parsed.errors : []).map((error) => error.code)
      .filter(Number.isInteger);
    ensure(response.ok && parsed.success === true && parsed.result,
      `Provider ${method} failed (HTTP ${response.status}; codes ${codes.join(',')})`);
    return parsed.result;
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const receipt = await stage(apiRequest(process.env.CLOUDFLARE_ACCOUNT_ID, process.env.CLOUDFLARE_API_TOKEN));
    console.log(JSON.stringify(receipt));
  } catch (error) {
    // Only our constant validations or sanitized HTTP status strings are safe to emit.
    console.error(error instanceof StageError ? error.message : 'Unexpected provider or network error');
    process.exitCode = 1;
  }
}
