// @vitest-environment node
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { callCareer } from '@/lib/actions/career-records';
import { careerWriteResult } from '@/lib/career-write-result';
import { careerTools } from '@/lib/career-tools';

interface TestDatabase {
  close(): void;
  exec(sql: string): void;
  prepare(sql: string): {
    all(...args: (string | number | null)[]): Record<string, unknown>[];
    run(...args: (string | number | null)[]): { changes: number };
  };
}
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as {
  DatabaseSync: new (path: string) => TestDatabase;
};
let sqlite: TestDatabase;
let owner: string | null;
type Statement = { sql: string; args?: (string | number | null)[] };
function execute({ sql, args = [] }: Statement) {
  const statement = sqlite.prepare(sql);
  if (/^\s*(SELECT|WITH)/i.test(sql)) return { rows: statement.all(...args), rowsAffected: 0 };
  // D1 reports all changes, including statements executed by SQLite triggers.
  const changes = () => Number(sqlite.prepare('SELECT total_changes() AS count').all()[0].count);
  const before = changes();
  statement.run(...args);
  return { rows: [], rowsAffected: changes() - before };
}
vi.mock('@/lib/auth-utils', () => ({ getCurrentUserId: async () => owner }));
vi.mock('@/lib/db', () => ({
  db: {
    execute: async (input: Statement) => execute(input),
    batch: async (statements: Statement[]) => {
      sqlite.exec('BEGIN');
      try {
        const result = statements.map(execute);
        sqlite.exec('COMMIT');
        return result;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  },
}));
beforeEach(() => {
  owner = 'one';
  sqlite = new DatabaseSync(':memory:');
  for (const name of ['0001_initial_schema.sql', '0005_career_profiles.sql'])
    sqlite.exec(readFileSync(`migrations/${name}`, 'utf8'));
});
afterEach(() => sqlite.close());
async function createProfile(name = 'Master', request_id = 'create') {
  const response = await callCareer('rolepatch_profiles_create', {
    request_id,
    name,
    is_default: true,
    source: '# Unmodified',
  });
  if (!response.ok || !('profile' in response)) throw new Error('create failed');
  return response.profile;
}
const get = (profile_id: string) => callCareer('rolepatch_profiles_get', { profile_id });
it('preserves Markdown, registers JSON input schemas, and replays profile creates without changing another default', async () => {
  expect(careerTools.map((t) => t.inputSchema.type)).toEqual(new Array(10).fill('object'));
  const first = await createProfile();
  const other = await createProfile('Second', 'two');
  expect((await createProfile()).id).toBe(first.id);
  expect(await callCareer('rolepatch_profiles_get', {})).toMatchObject({
    profile: { id: other.id, source: '# Unmodified', is_default: true },
  });
  expect(await get(first.id)).toMatchObject({ profile: { is_default: false, revision: 2 } });
  expect(
    await callCareer('rolepatch_profiles_create', { request_id: 'create', name: 'Different' })
  ).toMatchObject({ code: 'conflict' });
  expect(
    await callCareer('rolepatch_profiles_update', {
      profile_id: first.id,
      expected_revision: 1,
      name: 'Stale',
    })
  ).toMatchObject({ code: 'conflict' });
  expect(
    await callCareer('rolepatch_profiles_update', {
      profile_id: first.id,
      expected_revision: 2,
      is_default: true,
    })
  ).toMatchObject({ ok: true, revision: 3 });
  expect(
    await callCareer('rolepatch_profiles_archive', { profile_id: first.id, expected_revision: 3 })
  ).toMatchObject({ ok: true, revision: 4 });
  expect(await callCareer('rolepatch_profiles_get', {})).toMatchObject({ code: 'not_found' });
  expect(
    await callCareer('rolepatch_profiles_update', {
      profile_id: first.id,
      expected_revision: 4,
      restore: true,
    })
  ).toMatchObject({ ok: true, profile: { archived_at: null, revision: 5 } });
});
it('imports linked records, produces stable pages, protects sources and permits granular corrections', async () => {
  const { id: profile_id } = await createProfile();
  const role = { id: 'role', kind: 'employment', title: 'Engineer', data: { employer: 'Acme' } };
  const achievement = {
    id: 'ach',
    kind: 'achievement',
    title: 'Latency',
    data: {
      related_role_id: 'role',
      original_text: 'Team latency fell.',
      individual_contribution: 'Built the cache.',
    },
  };
  const input = {
    profile_id,
    records: [
      role,
      achievement,
      { ...achievement, id: 'invalid', data: { related_role_id: 'missing' } },
    ],
  };
  for (let i = 0; i < 2; i++) {
    expect(await callCareer('rolepatch_career_records_bulk_upsert', input)).toMatchObject({
      outcomes: [{ ok: true, revision: 1 }, { ok: true, revision: 1 }, { code: 'invalid_input' }],
    });
  }
  expect(await get(profile_id)).toMatchObject({ profile: { source: '# Unmodified', revision: 3 } });
  expect(await callCareer('rolepatch_profiles_get', { profile_id, limit: 1 })).toMatchObject({
    records: [{ id: 'ach' }],
    next_cursor: 'ach',
  });
  expect(
    await callCareer('rolepatch_profiles_get', { profile_id, limit: 1, cursor: 'ach' })
  ).toMatchObject({ records: [{ id: 'role' }], next_cursor: null });
  expect(
    await callCareer('rolepatch_career_records_upsert', {
      profile_id,
      ...achievement,
      expected_revision: 1,
      data: { approved_wording: 'Built the cache.' },
    })
  ).toMatchObject({
    ok: true,
    revision: 2,
    record: { data: { original_text: 'Team latency fell.', verification_status: 'unverified' } },
  });
  expect(
    await callCareer('rolepatch_career_records_delete', {
      profile_id,
      id: 'role',
      expected_revision: 1,
      permanent: true,
      confirm_id: 'role',
    })
  ).toMatchObject({ code: 'conflict' });
  expect(
    await callCareer('rolepatch_career_records_list', {
      profile_id,
      sections: ['achievement'],
      query: 'latency',
    })
  ).toMatchObject({ records: [{ id: 'ach', revision: 2 }] });
  owner = 'two';
  expect(await get(profile_id)).toMatchObject({ code: 'not_found' });
  expect(
    await callCareer('rolepatch_career_records_get', { profile_id, id: 'role' })
  ).toMatchObject({ code: 'not_found' });
  expect(
    await callCareer('rolepatch_career_records_upsert', { profile_id, ...role })
  ).toMatchObject({ code: 'not_found' });
  const other = await createProfile();
  expect(
    await callCareer('rolepatch_career_records_upsert', { profile_id: other.id, ...achievement })
  ).toMatchObject({ code: 'invalid_input' });
  owner = null;
  expect(await get(profile_id)).toMatchObject({ code: 'unauthenticated' });
});
it('keeps sensitive answers out of reads, writes and deletes without explicit opt-in', async () => {
  const { id: profile_id } = await createProfile();
  const input = { profile_id, id: 'pay', kind: 'answer', title: 'Pay', data: { value: 'Private' } };
  expect(
    await callCareer('rolepatch_career_records_upsert', { ...input, sensitive: true })
  ).toMatchObject({ code: 'invalid_input' });
  expect(
    await callCareer('rolepatch_career_records_upsert', {
      ...input,
      sensitive: true,
      include_sensitive: true,
    })
  ).toMatchObject({ ok: true });
  expect(await get(profile_id)).toMatchObject({ records: [] });
  expect(
    await callCareer('rolepatch_career_records_upsert', { ...input, expected_revision: 1 })
  ).toMatchObject({ code: 'not_found' });
  expect(
    await callCareer('rolepatch_career_records_delete', {
      profile_id,
      id: 'pay',
      expected_revision: 1,
    })
  ).toMatchObject({ code: 'not_found' });
  expect(
    await callCareer('rolepatch_career_records_get', {
      profile_id,
      id: 'pay',
      include_sensitive: true,
    })
  ).toMatchObject({ record: { sensitive: true, data: { value: 'Private' } } });
  sqlite.exec(
    "INSERT INTO profile_answers(id,user_id,label,answer,sensitive) VALUES ('old','one','Private','Original',1),('other','two','Private','Other',0)"
  );
  expect(
    await callCareer('rolepatch_profiles_get', { profile_id, legacy_sources: true })
  ).toMatchObject({ legacy_sources: [] });
  expect(
    await callCareer('rolepatch_profiles_get', {
      profile_id,
      legacy_sources: true,
      include_sensitive: true,
    })
  ).toMatchObject({ legacy_sources: [{ id: 'answer:old', data: { answer: 'Original' } }] });
});
it('rejects obvious credentials per import item without echoing values or altering legacy source text', async () => {
  const sample = 'synthetic-value-162';
  const profile = await createProfile('Cloud security');
  const response = await callCareer('rolepatch_profiles_update', {
    profile_id: profile.id,
    expected_revision: 1,
    source: `access token: ${sample}`,
  });
  expect(response).toMatchObject({ code: 'invalid_input' });
  expect(JSON.stringify(response)).not.toContain(sample);
  expect(
    await callCareer('rolepatch_profiles_create', {
      request_id: 'keys',
      name: 'Example',
      source: '-----BEGIN OPENSSH PRIVATE KEY-----',
    })
  ).toMatchObject({ code: 'invalid_input' });
  const syntheticToken = `ghp_${'X'.repeat(36)}`;
  expect(
    await callCareer('rolepatch_profiles_create', {
      request_id: 'provider',
      name: 'Example',
      source: syntheticToken,
    })
  ).toMatchObject({ code: 'invalid_input' });
  const items = [
    {
      id: 'ok',
      kind: 'education',
      title: 'Security credential',
      data: {
        credential: 'Professional Cloud Security Engineer',
        original_text: 'Designed password reset and access token rotation.',
        source_urls: ['https://portfolio.example.edu/certifications?id=123'],
      },
    },
    {
      id: 'link',
      kind: 'project',
      title: 'Portfolio',
      data: { source_urls: [`https://example:${sample}@portfolio.example.edu`] },
    },
    {
      id: 'query',
      kind: 'note',
      title: 'Repo',
      data: { value: `See https://example.test/example?access%5Ftoken=${sample}` },
    },
    {
      id: 'env',
      kind: 'note',
      title: 'Notes',
      data: { original_text: `EXAMPLE_API_KEY=${sample}` },
    },
    {
      id: 'answer',
      kind: 'answer',
      title: 'What is your password?',
      data: { value: sample },
      sensitive: true,
    },
  ];
  const result = await callCareer('rolepatch_career_records_bulk_upsert', {
    profile_id: profile.id,
    records: items,
    include_sensitive: true,
  });
  expect(result).toMatchObject({
    outcomes: [
      { ok: true },
      { code: 'invalid_input' },
      { code: 'invalid_input' },
      { code: 'invalid_input' },
      { code: 'invalid_input' },
    ],
  });
  expect(JSON.stringify(result)).not.toContain(sample);
  expect(
    await callCareer('rolepatch_career_records_upsert', {
      ...items[0],
      profile_id: profile.id,
      expected_revision: 1,
      data: { approved_wording: `Authorization: Bearer ${sample}` },
    })
  ).toMatchObject({ code: 'invalid_input' });
  expect(await get(profile.id)).toMatchObject({
    profile: { source: '# Unmodified', revision: 2 },
    records: [{ id: 'ok', revision: 1 }],
  });
  const oldSource = `Previously imported API_KEY=${sample}`;
  sqlite.prepare('UPDATE resumes SET source=? WHERE id=?').run(oldSource, profile.id);
  expect(await get(profile.id)).toMatchObject({ profile: { source: oldSource } });
  expect(
    await callCareer('rolepatch_profiles_update', {
      profile_id: profile.id,
      name: 'Renamed',
      expected_revision: 3,
    })
  ).toMatchObject({ profile: { source: oldSource } });
});
it('requires renewed confirmation when a verified claim changes and preserves it for metadata and replays', async () => {
  const profile_id = (await createProfile()).id;
  const write = (data: Record<string, unknown>, expected_revision?: number) =>
    callCareer('rolepatch_career_records_upsert', {
      profile_id,
      id: 'latency',
      kind: 'achievement',
      title: 'Latency',
      data,
      expected_revision,
    });
  const original = {
    approved_wording: 'Reduced latency 20%.',
    verification_status: 'document_supported',
    source_urls: ['https://example.test/report'],
  };
  expect(await write(original)).toMatchObject({ revision: 1 });
  expect(await write({ approved_wording: original.approved_wording }, 1)).toMatchObject({
    revision: 1,
    record: { data: { verification_status: 'document_supported' } },
  });
  expect(
    await write(
      {
        summary: 'Draft wording for review.',
        source_urls: [...original.source_urls, 'https://example.test/notes'],
      },
      1
    )
  ).toMatchObject({ revision: 2, record: { data: { verification_status: 'document_supported' } } });
  expect(await write({ approved_wording: 'Reduced latency 90%.' }, 2)).toMatchObject({
    revision: 3,
    record: { data: { verification_status: 'unverified' } },
  });
  expect(
    await write(
      { approved_wording: 'Reduced latency 22%.', verification_status: 'user_confirmed' },
      3
    )
  ).toMatchObject({ revision: 4, record: { data: { verification_status: 'user_confirmed' } } });
});
it('restores archived records with an owned active profile, explicit revision and matching sensitive access', async () => {
  const profile_id = (await createProfile()).id;
  const record = {
    profile_id,
    id: 'answer',
    title: 'Compensation',
    kind: 'answer',
    data: { value: 'Private fixture' },
  };
  expect(
    await callCareer('rolepatch_career_records_upsert', {
      ...record,
      sensitive: true,
      include_sensitive: true,
    })
  ).toMatchObject({ revision: 1 });
  expect(
    await callCareer('rolepatch_career_records_delete', {
      profile_id,
      id: 'answer',
      expected_revision: 1,
      include_sensitive: true,
    })
  ).toMatchObject({ revision: 2 });
  const restore = { ...record, data: {}, restore: true, include_sensitive: true };
  expect(await callCareer('rolepatch_career_records_upsert', restore)).toMatchObject({
    code: 'invalid_input',
  });
  expect(
    await callCareer('rolepatch_career_records_upsert', { ...restore, expected_revision: 1 })
  ).toMatchObject({ code: 'conflict' });
  expect(
    await callCareer('rolepatch_career_records_upsert', {
      ...restore,
      expected_revision: 2,
      include_sensitive: false,
    })
  ).toMatchObject({ code: 'not_found' });
  owner = 'two';
  expect(
    await callCareer('rolepatch_career_records_upsert', { ...restore, expected_revision: 2 })
  ).toMatchObject({ code: 'not_found' });
  owner = 'one';
  expect(
    await callCareer('rolepatch_profiles_archive', { profile_id, expected_revision: 3 })
  ).toMatchObject({ revision: 4 });
  expect(
    await callCareer('rolepatch_career_records_upsert', { ...restore, expected_revision: 2 })
  ).toMatchObject({ code: 'not_found' });
  expect(
    await callCareer('rolepatch_profiles_update', {
      profile_id,
      expected_revision: 4,
      restore: true,
      name: 'Restored',
    })
  ).toMatchObject({ profile: { name: 'Restored', archived_at: null, revision: 5 } });
  expect(
    await callCareer('rolepatch_career_records_upsert', { ...restore, expected_revision: 2 })
  ).toMatchObject({
    revision: 3,
    record: { sensitive: true, archived_at: null, data: { value: 'Private fixture' } },
  });
  expect(
    await callCareer('rolepatch_profiles_get', { profile_id, include_sensitive: true })
  ).toMatchObject({ profile: { revision: 6 }, records: [{ id: 'answer', revision: 3 }] });
});

it('requires a separate reconfirmation when a changed claim echoes the old confirmed status', async () => {
  const profile_id = (await createProfile()).id;
  const input = {
    profile_id,
    id: 'claim',
    kind: 'achievement',
    title: 'Outcome',
    data: { approved_wording: 'First claim', verification_status: 'user_confirmed' },
  };
  const write = (args: object) =>
    callCareer('rolepatch_career_records_upsert', { ...input, ...args });
  expect(await write({})).toMatchObject({ revision: 1 });
  for (const invalidStatus of [undefined, 'unverified', 'disputed']) {
    expect(
      careerWriteResult(
        await write({
          data: { approved_wording: 'Changed', verification_status: invalidStatus },
          expected_revision: 1,
          reconfirm: true,
        })
      )
    ).toMatchObject({
      ok: false,
      code: 'invalid_input',
      error: expect.stringContaining('alongside reconfirm'),
    });
  }
  const echoed = { ...input.data, approved_wording: 'Second claim' };
  const rejected = await write({ data: echoed, expected_revision: 1 });
  expect(careerWriteResult(rejected)).toMatchObject({
    ok: false,
    code: 'invalid_input',
    error: expect.stringContaining('reconfirm'),
  });
  const { profile_id: _, ...record } = input;
  const bulk = await callCareer('rolepatch_career_records_bulk_upsert', {
    profile_id,
    records: [{ ...record, data: echoed, expected_revision: 1 }],
  });
  expect(careerWriteResult(bulk)).toMatchObject({
    ok: true,
    outcomes: [{ ok: false, code: 'invalid_input' }],
  });
  expect(await get(profile_id)).toMatchObject({ records: [{ revision: 1, data: input.data }] });
  expect(
    await write({ data: { approved_wording: echoed.approved_wording }, expected_revision: 1 })
  ).toMatchObject({ revision: 2, record: { data: { verification_status: 'unverified' } } });
  expect(
    await write({
      data: { ...input.data, approved_wording: 'Second claim' },
      expected_revision: 2,
      reconfirm: true,
    })
  ).toMatchObject({ revision: 3, record: { data: { verification_status: 'user_confirmed' } } });
  expect(
    await write({
      data: { ...input.data, approved_wording: 'Third reviewed claim' },
      expected_revision: 3,
      reconfirm: true,
    })
  ).toMatchObject({ revision: 4, record: { data: { verification_status: 'user_confirmed' } } });
});
it('returns owned conflict revisions to individual and bulk writers while concealing inaccessible IDs', async () => {
  const profile_id = (await createProfile()).id;
  const input = { id: 'owned', kind: 'note', title: 'Note', data: { value: 'First' } };
  const upsert = async (args: object) =>
    careerWriteResult(
      await callCareer('rolepatch_career_records_upsert', { profile_id, ...input, ...args })
    );
  expect(await upsert({})).toMatchObject({ ok: true, revision: 1 });
  expect(await upsert({ expected_revision: 1, data: { value: 'Second' } })).toMatchObject({
    revision: 2,
  });
  const stale = { expected_revision: 1, data: { value: 'Stale value' } };
  const receipt = {
    ok: false,
    code: 'conflict',
    id: 'owned',
    revision: 2,
    error: expect.any(String),
  };
  expect(await upsert(stale)).toEqual(receipt);
  expect(
    careerWriteResult(
      await callCareer('rolepatch_career_records_bulk_upsert', {
        profile_id,
        records: [{ ...input, ...stale }],
      })
    )
  ).toEqual({ ok: true, outcomes: [receipt] });
  expect(
    careerWriteResult(
      await callCareer('rolepatch_profiles_update', {
        profile_id,
        expected_revision: 1,
        name: 'Stale name',
      })
    )
  ).toMatchObject({ ok: false, code: 'conflict', id: profile_id, revision: 3 });
  const hidden = { id: 'private', kind: 'answer', title: 'Pay' };
  expect(await upsert({ ...hidden, include_sensitive: true, sensitive: true })).toMatchObject({
    ok: true,
    revision: 1,
  });
  const inaccessible = { ok: false, code: 'not_found', error: expect.any(String) };
  expect(await upsert({ ...hidden, ...stale })).toMatchObject(inaccessible);
  expect(await upsert({ ...hidden, ...stale })).not.toEqual(
    expect.objectContaining({ revision: expect.any(Number) })
  );
  owner = 'different user';
  const foreign = await upsert(stale);
  expect(foreign).toMatchObject(inaccessible);
  expect(foreign).not.toEqual(expect.objectContaining({ id: expect.any(String) }));
});

it('limits interview revision to active, visible questions in the owned profile in ID order', async () => {
  const { id: profile_id } = await createProfile();
  for (const id of [
    'interview:02',
    'other',
    'interview:01',
    'interview:private',
    'interview:note',
  ]) {
    const sensitive = id === 'interview:private';
    expect(
      await callCareer('rolepatch_career_records_upsert', {
        profile_id,
        id,
        kind: id.endsWith('note') ? 'note' : 'answer',
        title: 'Why this role?',
        data: { context: 'Career' },
        sensitive,
        include_sensitive: sensitive,
      })
    ).toMatchObject({ ok: true });
  }
  const args = { profile_id, interview_only: true, limit: 1 };
  expect(await callCareer('rolepatch_career_records_list', args)).toMatchObject({
    records: [{ id: 'interview:01' }],
    next_cursor: 'interview:01',
  });
  expect(
    await callCareer('rolepatch_career_records_list', { ...args, cursor: 'interview:01' })
  ).toMatchObject({ records: [{ id: 'interview:02' }], next_cursor: null });
  owner = 'other';
  expect(await callCareer('rolepatch_career_records_list', args)).toMatchObject({ ok: false });
});

it('orders the whole interview set before pagination with stable ties and private cursors', async () => {
  const { id: profile_id } = await createProfile();
  const base = { profile_id, interview_only: true };
  for (const [i, title] of ['Zulu', 'Beta', 'alpha', 'Hidden'].entries()) {
    const sensitive = i === 3;
    expect(
      await callCareer('rolepatch_career_records_upsert', {
        profile_id,
        id: `interview:${i}`,
        kind: 'answer',
        title,
        sensitive,
        include_sensitive: sensitive,
        data: {
          employer: ['Zen', 'ACME', 'Acme', 'Secret'][i],
          context: ['Product', 'Career', 'AI', 'Private'][i],
          value: i === 1 ? 'Example' : ' \n',
          interview_order: [10, 2, undefined, 1][i],
        },
      })
    ).toMatchObject({ ok: true });
  }
  for (const [sort_by, order] of Object.entries({
    id: [0, 1, 2],
    company: [1, 2, 0],
    category: [2, 1, 0],
    question: [2, 1, 0],
    answered: [0, 2, 1],
    custom: [1, 0, 2],
  })) {
    for (const sort_direction of ['asc', 'desc']) {
      const expected =
        sort_direction === 'asc' ? order : sort_by === 'custom' ? [0, 1, 2] : [...order].reverse();
      let cursor: string | undefined;
      for (const [index, n] of expected.entries()) {
        const id = `interview:${n}`;
        const result = await callCareer('rolepatch_career_records_list', {
          ...base,
          sort_by,
          sort_direction,
          limit: 1,
          cursor,
        });
        expect(result).toMatchObject({
          records: [{ id }],
          next_cursor: index === 2 ? null : expect.any(String),
        });
        if (!('next_cursor' in result)) throw new Error('Missing cursor');
        cursor = result.next_cursor ?? undefined;
      }
    }
  }
  const list = (extra: Record<string, unknown>) =>
    callCareer('rolepatch_career_records_list', {
      ...base,
      sort_by: 'company',
      query: 'acme',
      limit: 1,
      ...extra,
    });
  const first = await list({});
  if (!('next_cursor' in first) || !first.next_cursor) throw new Error('Missing cursor');
  const cursor = first.next_cursor;
  expect(await list({ cursor })).toMatchObject({ records: [{ id: 'interview:2' }] });
  const stale = { ok: false, code: 'invalid_cursor' };
  expect(await list({ cursor, sort_direction: 'desc' })).toMatchObject(stale);
  expect(await list({ cursor: 'company:ASC:1:interview:3', query: '' })).toMatchObject(stale);
  expect(
    await callCareer('rolepatch_career_records_upsert', {
      profile_id,
      id: 'interview:1',
      expected_revision: 1,
      kind: 'answer',
      title: 'Beta',
      data: { employer: 'Acme A' },
    })
  ).toMatchObject({ ok: true });
  expect(await list({ cursor })).toMatchObject(stale);
  const refreshed = await list({});
  if (!('next_cursor' in refreshed) || !refreshed.next_cursor) throw new Error('Missing cursor');
  expect(
    await callCareer('rolepatch_career_records_delete', {
      profile_id,
      id: 'interview:2',
      expected_revision: 1,
    })
  ).toMatchObject({ ok: true });
  expect(await list({ cursor: refreshed.next_cursor })).toMatchObject(stale);
  expect(
    await callCareer('rolepatch_career_records_list', { ...base, sort_by: 'invalid' })
  ).toMatchObject({ ok: false });
});
