import { createRemoteJWKSet, jwtVerify } from 'jose';

export const DAILY_PATH = '/api/internal/fleet/daily-actions';
const audience = `https://rolepatch.com${DAILY_PATH}`;
const issuer = 'https://token.actions.githubusercontent.com';
const keys = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks`));
const repository = 'Significant-Hobbies/rolepatch';
const workflowRef = `${repository}/.github/workflows/daily-actions.yml@refs/heads/main`;
const subjects = new Set([
  'repo:Significant-Hobbies/rolepatch:ref:refs/heads/main',
  'repo:Significant-Hobbies@125749502/rolepatch@1404321656:ref:refs/heads/main',
]);

// No date-leading index. Fail closed on overflow or bad source timestamps.
const sql = `WITH bounded AS MATERIALIZED (
  SELECT job_id, created_at, status, prior_status, source FROM application_events NOT INDEXED LIMIT 5001
)
SELECT CASE WHEN count(*) <= 5000 AND count(*) = count(
  CASE WHEN typeof(created_at) = 'integer' AND created_at BETWEEN 0 AND 9999999999 THEN 1 END
) THEN count(DISTINCT CASE
  WHEN created_at >= ? AND created_at < ? AND status = 'applied' AND prior_status IS NOT 'applied' AND source <> 'migration_snapshot'
  THEN job_id END)
END AS total FROM bounded`;

function trusted(claims) {
  return (
    claims.aud === audience &&
    claims.repository_id === '1404321656' &&
    claims.repository_owner_id === '125749502' &&
    claims.repository === repository &&
    claims.ref === 'refs/heads/main' &&
    claims.ref_type === 'branch' &&
    claims.workflow_ref === workflowRef &&
    (!claims.job_workflow_ref || claims.job_workflow_ref === workflowRef) &&
    claims.runner_environment === 'github-hosted' &&
    subjects.has(claims.sub) &&
    (claims.event_name === 'schedule' || claims.event_name === 'workflow_dispatch')
  );
}

const day = 86400000;
const offset = 19800000;
const headers = { 'cache-control': 'private, no-store' };
const reject = (status) => new Response(null, { status, headers });

export async function dailyActions(request, env, keySet = keys, now = Date.now()) {
  if (
    request.method !== 'POST' ||
    request.url !== audience ||
    request.headers.has('origin') ||
    (request.headers.get('content-length') ?? '0') !== '0' ||
    request.headers.has('transfer-encoding')
  )
    return reject(404);
  const token = request.headers
    .get('authorization')
    ?.match(/^Bearer ([a-zA-Z0-9_.-]{32,8192})$/)?.[1];
  if (!token) return reject(401);
  const verified = await jwtVerify(token, keySet, {
    issuer,
    audience,
    algorithms: ['RS256'],
    requiredClaims: ['iat', 'exp', 'nbf'],
    currentDate: new Date(now),
    maxTokenAge: '5m',
  }).catch(() => null);
  if (!verified || !trusted(verified.payload)) return reject(401);
  const end = Math.floor((now + offset) / day) * day - offset;
  try {
    const count = await env.DB.prepare(sql)
      .bind(end / 1000 - 86400, end / 1000)
      .first('total');
    if (!Number.isSafeInteger(count) || count < 0 || count > 5000) return reject(503);
    const date = new Date(end + offset - day).toISOString().slice(0, 10);
    return Response.json({ date, count }, { headers });
  } catch {
    return reject(503);
  }
}
