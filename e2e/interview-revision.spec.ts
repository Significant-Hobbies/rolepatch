import { expect, test } from './fixtures/workspace';

test('practise profile questions and save an answer without revealing it on reload', async ({
  page,
  workspace,
}) => {
  await workspace.signIn();
  const profile = workspace.seedResume('# Alex');
  for (const [i, title] of ['Why this role?', 'What did you ship?'].entries()) {
    workspace.query(
      "INSERT INTO career_records(user_id,profile_id,id,kind,title,data_json) VALUES(?,?,?,'answer',?,?)",
      workspace.userId,
      profile,
      `interview:${i}`,
      title,
      JSON.stringify({
        context: i ? 'Engineering' : 'Motivation',
        summary: 'Use one concrete example.',
      })
    );
  }
  await page.goto('/resume-builder/interviews');
  await page.getByRole('button', { name: 'Show guide' }).click();
  await expect(page.getByText('Use one concrete example.')).toBeVisible();
  await page.getByRole('button', { name: 'Write answer' }).click();
  await page.getByLabel('Your answer').fill('I enjoy coaching junior engineers.');
  await page.getByRole('button', { name: 'Save question' }).click();
  await expect(page.getByText('I enjoy coaching junior engineers.')).toBeVisible();
  await page.reload();
  const reveal = page.getByRole('button', { name: 'Reveal answer' });
  await expect(reveal).toBeVisible();
  await expect(page.getByText('I enjoy coaching junior engineers.')).toHaveCount(0);
  await reveal.click();
  await expect(page.getByText('I enjoy coaching junior engineers.')).toBeVisible();
  await page.getByRole('button', { name: 'Unanswered' }).click();
  await expect(page.getByRole('heading', { name: 'What did you ship?' })).toBeVisible();
  await page.getByRole('button', { name: 'Add question' }).click();
  await page.getByLabel('Question', { exact: true }).fill('What surprised you?');
  await page.getByRole('button', { name: 'Save question' }).click();
  await expect(page.getByRole('heading', { name: 'What surprised you?' })).toBeVisible();
});

test('MCP exposes the question filter and answer format', async ({ request }) => {
  const response = await request.post('/api/mcp', {
    headers: { accept: 'application/json, text/event-stream' },
    data: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
  });
  const { result } = await response.json();
  expect(result.tools).toContainEqual(
    expect.objectContaining({
      name: 'rolepatch_career_records_list',
      inputSchema: expect.objectContaining({
        properties: expect.objectContaining({
          interview_only: expect.objectContaining({ type: 'boolean' }),
        }),
      }),
    })
  );
  expect(result.tools).toContainEqual(
    expect.objectContaining({
      name: 'rolepatch_career_records_upsert',
      description: expect.stringContaining('Interview Q&A'),
    })
  );
});
