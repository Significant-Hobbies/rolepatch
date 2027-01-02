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
  const sort = page.getByLabel('Sort questions by');
  await sort.selectOption('category');
  await expect(page.getByRole('heading', { name: 'What did you ship?' })).toBeVisible();
  await page.getByRole('button', { name: 'Sort descending' }).click();
  await expect(page.getByRole('heading', { name: 'Why this role?' })).toBeVisible();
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
  await page.getByLabel('Custom position').fill('1');
  await page.getByRole('button', { name: 'Save question' }).click();
  await expect(page.getByRole('heading', { name: 'What surprised you?' })).toBeVisible();
  await page.reload();
  await sort.selectOption('custom');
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
      name: 'rolepatch_read_career',
      inputSchema: expect.objectContaining({
        properties: expect.objectContaining({
          records: expect.objectContaining({
            properties: expect.objectContaining({
              sort_by: expect.objectContaining({
                enum: ['id', 'category', 'company', 'question', 'answered', 'custom'],
              }),
              sort_direction: expect.objectContaining({ enum: ['asc', 'desc'] }),
              interview_only: expect.objectContaining({ type: 'boolean' }),
            }),
          }),
        }),
      }),
    })
  );
  expect(result.tools).toContainEqual(
    expect.objectContaining({
      name: 'rolepatch_edit_career',
      inputSchema: expect.objectContaining({
        properties: expect.objectContaining({
          save_record: expect.objectContaining({
            description: expect.stringContaining('Interview Q&A'),
          }),
        }),
      }),
      description: expect.stringContaining('Interview Q&A'),
    })
  );
});

test('reordering preserves a confirmed answer and clearing it removes verification', async ({
  page,
  workspace,
}) => {
  await workspace.signIn();
  const profile = workspace.seedResume('# Alex');
  workspace.query(
    "INSERT INTO career_records(user_id,profile_id,id,kind,title,data_json) VALUES(?,?,?,'answer',?,?)",
    workspace.userId,
    profile,
    'interview:verified',
    'Why this\r\nrole?',
    JSON.stringify({ value: 'My answer', verification_status: 'user_confirmed' })
  );
  const data = () =>
    JSON.parse(
      String(
        workspace.query(
          'SELECT data_json FROM career_records WHERE user_id=? AND profile_id=? AND id=?',
          workspace.userId,
          profile,
          'interview:verified'
        )[0].data_json
      )
    );
  await page.goto('/resume-builder/interviews');
  const edit = page.getByRole('button', { name: 'Edit answer' });
  const save = page.getByRole('button', { name: 'Save question' });
  await edit.click();
  await page.getByLabel('Custom position').fill('2');
  await save.click();
  await expect(edit).toBeVisible();
  expect(data()).toEqual({
    value: 'My answer',
    verification_status: 'user_confirmed',
    interview_order: 2,
  });
  await edit.click();
  await page.getByLabel('Your answer').fill('');
  await save.click();
  await expect(page.getByRole('button', { name: 'Write answer' })).toBeVisible();
  expect(data()).toEqual({ verification_status: 'unverified', interview_order: 2 });
});
