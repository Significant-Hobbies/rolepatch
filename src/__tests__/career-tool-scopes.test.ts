import { describe, expect, it } from 'vitest';
import { careerWriteResult } from '@/lib/career-write-result';
import { careerToolScopes } from '@/lib/career-scopes';
import { calculateATSScore } from '@/lib/ats-score';
import { callResumeMcpTool, RESUME_MCP_TOOLS } from '@/lib/resume-mcp';

describe('remote career tool authorization', () => {
  it('requires an explicit policy for each advertised tool and preserves the legacy grant', () => {
    const resumeTools = [
      'rolepatch_resume_profiles',
      'rolepatch_resolve_job',
      'rolepatch_tailor_resume',
      'rolepatch_render_resume_pdf',
      'rolepatch_check_keywords',
    ];
    for (const tool of RESUME_MCP_TOOLS) {
      const scopes = careerToolScopes(tool.name, {});
      const oauth = { type: 'oauth2', scopes };
      const guest = resumeTools.includes(tool.name) && tool.name !== 'rolepatch_resume_profiles';
      expect(tool.securitySchemes).toEqual(guest ? [{ type: 'noauth' }, oauth] : [oauth]);
      expect(tool._meta.securitySchemes).toEqual(tool.securitySchemes);
      expect(scopes.length).toBeGreaterThan(0);
      expect(scopes.includes('resume')).toBe(resumeTools.includes(tool.name));
    }
    expect(() => careerToolScopes('unmapped', {})).toThrow();
  });
  it('uses the editor keyword score with caller-supplied text', async () => {
    const name = 'rolepatch_check_keywords';
    const input = {
      resume_markdown: '# Example\nBuilt TypeScript services.',
      jd_text: 'TypeScript services. Experience with Python and SQL.',
    };
    await expect(callResumeMcpTool(name, input)).resolves.toEqual({
      ok: true,
      result: calculateATSScore(input.resume_markdown, input.jd_text),
    });
    for (const args of [
      { ...input, resume_id: 'synthetic-owned-id' },
      { ...input, jd_text: ' ' },
      { ...input, jd_text: 'x'.repeat(12_001) },
    ]) {
      await expect(callResumeMcpTool(name, args)).resolves.toMatchObject({ ok: false });
    }
  });

  it('returns only persisted IDs and revisions from writes, including bulk replays', () => {
    const changed = {
      ok: true,
      id: 'owned',
      revision: 2,
      profile: { source: 'private master' },
      markdown: 'private draft',
      record: { answer: 'private answer' },
    };
    const conflict = {
      ok: false,
      code: 'conflict',
      error: 'Read the current revision',
      id: 'owned',
      revision: 2,
    };
    expect(careerWriteResult(changed)).toEqual({ ok: true, id: 'owned', revision: 2 });
    expect(
      careerWriteResult({
        ok: true,
        outcomes: [changed, { ...conflict, record: changed.record } as typeof conflict],
      })
    ).toEqual({
      ok: true,
      outcomes: [{ ok: true, id: 'owned', revision: 2 }, conflict],
    });
  });
  it('requires additional grants when a call reads sensitive answers, loads job context or saves a draft', () => {
    expect(careerToolScopes('rolepatch_profiles_get', { include_sensitive: true })).toEqual([
      'profile:read',
      'answers:sensitive',
    ]);
    expect(
      careerToolScopes('rolepatch_career_records_bulk_upsert', { include_sensitive: true })
    ).toEqual(['profile:write', 'answers:sensitive']);
    expect(
      careerToolScopes('rolepatch_generate_resume', {
        application_id: 'job',
        save_to_history: true,
      })
    ).toEqual(['resume:generate', 'profile:read', 'applications:read', 'materials:write']);
    expect(careerToolScopes('rolepatch_render_resume_pdf', { version_id: 'snapshot' })).toEqual([
      'materials:read',
    ]);
  });
});
