// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { POST } from '@/app/api/mcp/route';
import { careerToolScopes } from '@/lib/career-scopes';
import { RESUME_MCP_TOOLS, callResumeMcpTool } from '@/lib/resume-mcp';
import { withResumeAccess } from '@/lib/resume-access';
import { resumeCatalog } from '@/lib/resume-catalog';

vi.mock('@/lib/resume-mcp', async (load) => ({
  ...(await load<typeof import('@/lib/resume-mcp')>()),
  callResumeMcpTool: vi.fn(async () => ({ ok: false, error: 'fixture' })),
}));
vi.mock('@/lib/resume-access', () => ({
  withResumeAccess: vi.fn((_req, fn) => fn()),
}));

async function send(method: string, params: unknown) {
  const req = new Request('http://localhost:3000/api/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return (await POST(req)).json();
}

it('publishes each of 33 operations once and checks the same grants as direct calls', async () => {
  const {
    result: { tools },
  } = await send('tools/list', {});
  expect(tools).toHaveLength(10);
  // Introducing local refs requires rebasing them under the chosen option.
  expect(JSON.stringify(tools)).not.toContain('"$ref":"#');
  const seen: string[] = [];
  for (const tool of tools) {
    const grouped = tool.inputSchema.maxProperties === 1;
    const keys = grouped ? Object.keys(tool.inputSchema.properties) : [''];
    if (grouped)
      expect(tool.inputSchema).toMatchObject({ minProperties: 1, additionalProperties: false });
    for (const key of keys) {
      const args = {
        include_sensitive: true,
        reference_id: 'fixture',
        version_id: 'draft',
        application_id: 'job',
        save_to_history: true,
      };
      const input = key ? { [key]: args } : args;
      const { name } = resumeCatalog.resolve(tool.name, input)!;
      const legacy = RESUME_MCP_TOOLS.find((t) => t.name === name)!;
      seen.push(name);
      expect(tool.securitySchemes).toEqual(legacy.securitySchemes);
      expect(tool._meta).toEqual(legacy._meta);
      expect(tool.annotations.readOnlyHint).toBe(legacy.annotations.readOnlyHint);
      if (legacy.annotations.destructiveHint) expect(tool.annotations.destructiveHint).toBe(true);
      if (key)
        expect(tool.inputSchema.properties[key]).toEqual({
          ...legacy.inputSchema,
          description: legacy.description,
        });
      for (const params of [
        { name, arguments: args },
        { name: tool.name, arguments: input },
      ]) {
        vi.clearAllMocks();
        await send('tools/call', params);
        expect(callResumeMcpTool).toHaveBeenCalledExactlyOnceWith(name, args);
        expect(withResumeAccess).toHaveBeenCalledExactlyOnceWith(
          expect.any(Request),
          expect.any(Function),
          expect.any(Boolean),
          careerToolScopes(name, args)
        );
      }
    }
  }
  expect(new Set(seen)).toEqual(new Set(RESUME_MCP_TOOLS.map((t) => t.name)));
  expect(seen).toHaveLength(33);
});

it('rejects mixed, inherited and malformed choices without dispatch', async () => {
  vi.clearAllMocks();
  for (const args of [
    {},
    null,
    [],
    { constructor: {} },
    { records: {}, profile: {} },
    { records: [] },
    { save_record: {} },
  ]) {
    expect(
      await send('tools/call', { name: 'rolepatch_read_career', arguments: args })
    ).toMatchObject({ error: { code: -32602 } });
  }
  expect(callResumeMcpTool).not.toHaveBeenCalled();
  expect(withResumeAccess).not.toHaveBeenCalled();
});

it('keeps guarded submit separate from local queue and browser preparation', () => {
  const messages = [
    { method: 'tools/list' },
    {
      method: 'tools/call',
      params: { name: 'rolepatch_check_readiness', arguments: { submit: {} } },
    },
    {
      method: 'tools/call',
      params: { name: 'rolepatch_edit_queue', arguments: { retry: {}, add: {} } },
    },
    { method: 'tools/call', params: { name: 'rolepatch_edit_queue', arguments: { retry: {} } } },
    { method: 'tools/call', params: { name: 'rolepatch_queue_retry', arguments: {} } },
  ];
  const input = messages
    .map((m, id) => {
      const json = JSON.stringify({ jsonrpc: '2.0', id, ...m });
      return `Content-Length: ${Buffer.byteLength(json)}\r\n\r\n${json}`;
    })
    .join('');
  const child = spawnSync(process.execPath, ['scripts/apply-agent-mcp.mjs'], {
    input,
    encoding: 'utf8',
    env: { NODE_ENV: 'test' },
    timeout: 5000,
  });
  expect(child.status).toBe(0);
  const replies = child.stdout
    .split(/Content-Length: \d+\r\n\r\n/)
    .slice(1)
    .map((v) => JSON.parse(v))
    .sort((a, b) => a.id - b.id);
  const tools = replies[0].result.tools;
  expect(tools.map((t: { name: string }) => t.name)).toEqual([
    'rolepatch_read_queue',
    'rolepatch_edit_queue',
    'rolepatch_check_readiness',
    'rolepatch_browser_submit',
    'rolepatch_browser_submit_batch',
    'rolepatch_receipts_record',
  ]);
  expect(replies[1].error.code).toBe(-32602);
  expect(replies[2].error.code).toBe(-32602);
  expect(replies[3].error.message).toContain('queue_id');
  expect(replies[3].error).toEqual(replies[4].error);
});
