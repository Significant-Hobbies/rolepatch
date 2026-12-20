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
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical(value[key])])
    );
  }
  return value;
}

function same(left, right) {
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
}

function rejectSensitiveBinding(binding) {
  if (binding.type === 'secret_text' || binding.type === 'secret_key') {
    ensure(
      !['text', 'value', 'key_base64', 'key_jwk'].some((key) => binding[key] != null),
      'Provider returned sensitive binding data'
    );
  }
}

function rejectSensitiveVersion(version) {
  ensure(
    version && typeof version === 'object' && !Array.isArray(version),
    'Malformed version metadata'
  );
  ensure(version.assets?.jwt == null, 'Provider returned asset upload credential');
  for (const binding of version.bindings ?? []) rejectSensitiveBinding(binding);
  for (const binding of Object.values(version.env ?? {})) rejectSensitiveBinding(binding);
}

function bindingList(version) {
  ensure(Array.isArray(version.bindings), 'Missing binding metadata');
  const bindings = version.bindings
    .map((binding) => {
      ensure(
        typeof binding.name === 'string' && typeof binding.type === 'string',
        'Incomplete binding metadata'
      );
      return binding;
    })
    .sort((left, right) => left.name.localeCompare(right.name));
  ensure(
    new Set(bindings.map((binding) => binding.name)).size === bindings.length,
    'Duplicate binding names'
  );
  return bindings;
}

function tag(version) {
  return version.annotations?.['workers/tag'] ?? version.annotations?.workers_tag;
}

function runtime(version) {
  ensure(
    typeof version.compatibility_date === 'string' &&
      /^2024-12-30(?:T00:00:00(?:\.0+)?Z)?$/.test(version.compatibility_date) &&
      same(version.compatibility_flags, ['nodejs_compat_v2']),
    'Missing or unexpected RolePatch compatibility metadata'
  );
  const fields = [
    'main_module',
    'compatibility_date',
    'compatibility_flags',
    'limits',
    'usage_model',
    'placement',
    'cache_options',
    'containers',
    'migration_tag',
    'migrations',
    'exports',
  ];
  return Object.fromEntries(fields.map((key) => [key, version[key]]));
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function artifact(version) {
  ensure(typeof version.main_module === 'string', 'Missing Worker entrypoint metadata');
  ensure(
    version.assets?.config &&
      typeof version.assets.config === 'object' &&
      !Array.isArray(version.assets.config),
    'Missing static asset routing metadata'
  );
  ensure(Array.isArray(version.modules) && version.modules.length > 0, 'Missing Worker modules');
  const modules = version.modules
    .map((module) => {
      ensure(
        typeof module.name === 'string' && typeof module.content_type === 'string',
        'Incomplete module metadata'
      );
      ensure(typeof module.content_base64 === 'string', 'Missing module content');
      const bytes = Buffer.from(module.content_base64, 'base64');
      ensure(
        bytes.toString('base64') === module.content_base64 &&
          (module.name !== version.main_module || bytes.length > 0),
        'Malformed or empty module content'
      );
      const digest = sha256(bytes);
      return { name: module.name, content_type: module.content_type, digest };
    })
    .sort((left, right) => left.name.localeCompare(right.name));
  ensure(
    new Set(modules.map((module) => module.name)).size === modules.length,
    'Duplicate module names'
  );
  ensure(
    modules.some((module) => module.name === version.main_module),
    'Missing main Worker module'
  );
  return {
    modules,
    assetManifestSha256:
      typeof version.assets.asset_manifest_sha256 === 'string' &&
      /^[0-9a-f]{64}$/i.test(version.assets.asset_manifest_sha256)
        ? version.assets.asset_manifest_sha256
        : null,
  };
}

function deploymentTimestamp(deployment) {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?Z$/.exec(
    deployment.created_on
  );
  ensure(match && Number.isFinite(Date.parse(`${match[1]}Z`)), 'Missing deployment chronology');
  return `${match[1]}.${(match[2] ?? '').padEnd(9, '0')}Z`;
}

function assertActive(result) {
  ensure(
    Array.isArray(result.deployments) && result.deployments.length > 0,
    'Missing deployment chronology'
  );
  const ordered = result.deployments
    .map((deployment) => ({ deployment, timestamp: deploymentTimestamp(deployment) }))
    .sort((left, right) => right.timestamp.localeCompare(left.timestamp));
  ensure(
    ordered.length === 1 || ordered[0].timestamp !== ordered[1].timestamp,
    'Ambiguous deployment chronology'
  );
  const active = ordered[0].deployment;
  ensure(
    active.versions?.length === 1 &&
      active.versions[0].version_id === PREVIOUS &&
      active.versions[0].percentage === 100 &&
      UUID.test(active.id),
    'Previous version is not the sole active deployment'
  );
  return active.id;
}

export async function preflight(request) {
  const initialDeployment = assertActive(await request(DEPLOYMENTS_PATH));
  const previous = await request(`${VERSION_PATH}/${PREVIOUS}`);
  rejectSensitiveVersion(previous);
  const candidate = await request(`${VERSION_PATH}/${CANDIDATE}?include=modules,sourcemaps`);
  rejectSensitiveVersion(candidate);
  ensure(
    previous.id === PREVIOUS && tag(previous) === ROLLBACK_TAG,
    'Rollback version identity mismatch'
  );
  ensure(
    candidate.id === CANDIDATE &&
      tag(candidate) === RELEASE_TAG &&
      Number.isInteger(candidate.number),
    'Candidate version identity mismatch'
  );
  const priorBindings = bindingList(previous);
  const candidateBindings = bindingList(candidate);
  const extras = candidateBindings.filter((binding) => EXTRA_BINDINGS.includes(binding.name));
  ensure(
    priorBindings.length === 14 &&
      candidateBindings.length === 16 &&
      extras.length === EXTRA_BINDINGS.length &&
      extras.every((binding) => binding.type === 'secret_text') &&
      same(
        candidateBindings.filter((binding) => !EXTRA_BINDINGS.includes(binding.name)),
        priorBindings
      ),
    'Unexpected binding drift before staging'
  );
  const exactArtifact = artifact(candidate);
  ensure(same(previous.assets?.config, candidate.assets.config), 'Prior asset routing differs');
  ensure(same(runtime(previous), runtime(candidate)), 'Prior runtime metadata differs');
  ensure(
    assertActive(await request(DEPLOYMENTS_PATH)) === initialDeployment,
    'Active deployment changed before staging'
  );
  const latest = await request(`${VERSION_PATH}/latest`);
  rejectSensitiveVersion(latest);
  ensure(
    latest.id === CANDIDATE && latest.number === candidate.number,
    'Latest version is no longer the verified candidate'
  );

  // Emit provider-independent artifact identity and capability only. No API
  // response content is printed or saved.
  return {
    versionIdentitiesMatch: true,
    activeDeploymentUnchanged: true,
    priorBindings: priorBindings.length,
    candidateBindings: candidateBindings.length,
    modules: exactArtifact.modules.length,
    moduleSetSha256: sha256(JSON.stringify(canonical(exactArtifact.modules))),
    assetManifestSha256: exactArtifact.assetManifestSha256,
    assetDigestPresent: exactArtifact.assetManifestSha256 !== null,
  };
}

export function apiRequest(account, token, fetchImpl = fetch) {
  ensure(
    /^[0-9a-f]{32}$/i.test(account) && typeof token === 'string' && token.length > 0,
    'Missing existing Cloudflare CI binding'
  );
  return async (path) => {
    const response = await fetchImpl(
      `https://api.cloudflare.com/client/v4/accounts/${account}${path}`,
      {
        method: 'GET',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(60_000),
      }
    );
    // Error messages or response bodies may contain sensitive details. Never log them.
    const parsed = await response.json().catch(() => null);
    ensure(
      parsed && typeof parsed === 'object',
      `Provider GET returned non-JSON (HTTP ${response.status})`
    );
    const codes = (Array.isArray(parsed.errors) ? parsed.errors : [])
      .map((error) => error.code)
      .filter(Number.isInteger);
    ensure(
      response.ok && parsed.success === true && parsed.result,
      `Provider GET failed (HTTP ${response.status}; codes ${codes.join(',')})`
    );
    return parsed.result;
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const receipt = await preflight(
      apiRequest(process.env.CLOUDFLARE_ACCOUNT_ID, process.env.CLOUDFLARE_API_TOKEN)
    );
    console.log(JSON.stringify(receipt));
    if (!receipt.assetDigestPresent) process.exitCode = 1;
  } catch (error) {
    // Only our constant validations or sanitized HTTP status strings are safe to emit.
    console.error(
      error instanceof StageError ? error.message : 'Unexpected provider or network error'
    );
    process.exitCode = 1;
  }
}
