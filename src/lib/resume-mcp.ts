import { z } from 'zod';
import { calculateATSScore } from '@/lib/ats-score';
import { careerToolScopes, rendersOwnedVersion } from '@/lib/career-scopes';
import { trackerTools } from '@/lib/tracker-tools';
import { careerTools } from '@/lib/career-tools';
import { careerResumeTools } from '@/lib/career-resume-tools';
import { callTracker } from '@/lib/actions/tracker-records';
import { callCareer } from '@/lib/actions/career-records';
import { callCareerResume } from '@/lib/actions/career-resume';
import {
  listResumeAssistantProfiles,
  tailorResumeFromReference,
} from '@/lib/actions/resume-assistant-actions';
import { resolveJobReference, jobReferenceSchema } from '@/lib/resume-assistant-input';
import { renderResumePdfDraft } from '@/lib/resume-pdf-draft';

const keywordCheckInput = z.strictObject({
  resume_markdown: z.string().max(40_000).trim().min(1),
  jd_text: z.string().max(12_000).trim().min(1),
});
const { $schema: _, ...keywordCheckSchema } = z.toJSONSchema(keywordCheckInput, { io: 'input' });

export const RESUME_MCP_TOOLS = [
  {
    name: 'rolepatch_resume_profiles',
    description:
      'List signed-in cloud resume profiles. Guests should provide their base resume as resume_markdown instead.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  {
    name: 'rolepatch_resolve_job',
    description:
      'Resolve a public job URL or board-qualified ID. A bare ID needs a source; Greenhouse, Lever and Ashby also need a company board slug. Other boards use their full URL.',
    inputSchema: {
      type: 'object',
      properties: {
        job_id: { type: 'string' },
        source: { type: 'string', enum: ['rolepatch', 'linkedin', 'greenhouse', 'lever', 'ashby'] },
        company: { type: 'string' },
        job_url: { type: 'string' },
        jd_text: { type: 'string' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  {
    name: 'rolepatch_tailor_resume',
    description:
      'Return a complete tailored Markdown resume, grounded change explanations and optional HTML or PDF attachment. Provide a public job URL/board-qualified ID or pasted description. Connected accounts with one owned master may omit resume input; otherwise choose resume_id or supply resume_markdown. Guests are stateless. Signed-in generation uses one token. The original is preserved, output needs review (unsaved by default; explicitly request save_to_history for owned cloud history), and no application is submitted. On PDF failure, keep the returned draft and retry with rolepatch_render_resume_pdf without generating again.',
    inputSchema: {
      type: 'object',
      properties: {
        job_id: { type: 'string' },
        source: { type: 'string', enum: ['rolepatch', 'linkedin', 'greenhouse', 'lever', 'ashby'] },
        company: { type: 'string' },
        job_url: { type: 'string' },
        jd_text: { type: 'string' },
        resume_id: { type: 'string' },
        resume_markdown: { type: 'string' },
        format: { type: 'string', enum: ['markdown', 'html', 'pdf'], default: 'markdown' },
        save_to_history: { type: 'boolean', default: false },
        company_name: { type: 'string' },
        role_title: { type: 'string' },
      },
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  {
    name: 'rolepatch_render_resume_pdf',
    description:
      'Export supplied Markdown or an owned saved version as a PDF. Retrying an export uses no generation credits.',
    inputSchema: {
      type: 'object',
      properties: {
        resume_markdown: { type: 'string', minLength: 20, maxLength: 40000 },
        version_id: { type: 'string' },
      },
      oneOf: [{ required: ['resume_markdown'] }, { required: ['version_id'] }],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
  {
    name: 'rolepatch_check_keywords',
    description:
      'Compare supplied resume Markdown with a supplied job description using the same keyword checker as RolePatch. Returns the overlap score and matched and missing phrases. The text is sent to RolePatch for calculation. The tool reads no saved records, saves nothing, and uses no generation credits.',
    inputSchema: keywordCheckSchema,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  ...trackerTools,
  ...careerTools,
  ...careerResumeTools,
].map((tool) => {
  const oauth = { type: 'oauth2', scopes: careerToolScopes(tool.name, {}) };
  const guest = [
    'rolepatch_resolve_job',
    'rolepatch_tailor_resume',
    'rolepatch_render_resume_pdf',
    'rolepatch_check_keywords',
  ];
  const securitySchemes = guest.includes(tool.name) ? [{ type: 'noauth' }, oauth] : [oauth];
  return { ...tool, securitySchemes, _meta: { securitySchemes } };
});

export async function callResumeMcpTool(name: string, args: unknown) {
  if (trackerTools.some((tool) => tool.name === name)) return callTracker(name, args);
  if (careerTools.some((tool) => tool.name === name)) return callCareer(name, args);
  if (careerResumeTools.some((tool) => tool.name === name) || rendersOwnedVersion(name, args))
    return callCareerResume(name, args);
  return callLegacyTool(name, args);
}

async function callLegacyTool(name: string, args: unknown) {
  if (name === 'rolepatch_check_keywords') {
    const parsed = keywordCheckInput.safeParse(args);
    if (!parsed.success)
      return {
        ok: false,
        error: 'Supply 1–40,000 characters of resume_markdown and 1–12,000 characters of jd_text.',
      };
    const { resume_markdown, jd_text } = parsed.data;
    return { ok: true, result: calculateATSScore(resume_markdown, jd_text) };
  }
  if (name === 'rolepatch_render_resume_pdf') return renderResumePdfDraft(args);
  if (name === 'rolepatch_resume_profiles') {
    if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length)
      return { ok: false, error: 'This tool accepts an empty object.' };
    return listResumeAssistantProfiles();
  }
  if (name === 'rolepatch_tailor_resume') return tailorResumeFromReference(args);
  if (name === 'rolepatch_resolve_job') {
    const parsed = jobReferenceSchema.safeParse(args);
    if (!parsed.success)
      return {
        ok: false,
        error:
          'Invalid reference. Supply job_url or a board-qualified job_id, with company for board-scoped IDs.',
      };
    try {
      return { ok: true, ...resolveJobReference(parsed.data) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'Invalid reference.' };
    }
  }
  return { ok: false, error: 'Unknown tool.' };
}
