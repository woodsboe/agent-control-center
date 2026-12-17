import { expect, test } from '@playwright/test';
import { example } from '../../src/design/example';

test('filter outstanding Jira candidates, including completed local work in Assignments', async ({
  page,
}, testInfo) => {
  const now = Date.now();
  const sample = example(now);
  const [untracked, staging, deployed, , completed, other] = sample.assignments;
  for (const issue of [untracked, staging, deployed, completed])
    issue.jira!.status = 'Release Candidate';
  for (const issue of [staging, completed, other]) {
    issue.git = { repositories: 1, worktrees: 0 };
    issue.production = { status: 'staging', live: 0, total: 1, outstandingCheckedAt: now };
  }
  deployed.git = { repositories: 1, worktrees: 0 };
  deployed.production = { status: 'deployed', live: 0, total: 1, checkedAt: now };
  for (const run of sample.runs) if (run.taskId === completed.id) run.stage = 'completed';
  await page.route('**/api/events', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: ' + JSON.stringify(sample) + '\n\n',
    }),
  );
  await page.goto('/');
  const label = 'Release candidates awaiting production';
  const filter = page.getByRole('checkbox', { name: label });
  const toggle = page.getByText(label, { exact: true });
  const search = page.getByRole('searchbox');
  await expect(filter).not.toBeChecked();
  await toggle.click();
  await expect(page.getByText('1 match')).toBeVisible();
  await expect(page.getByRole('button', { name: /^VER-218 ·/ })).toBeVisible();
  await page.getByRole('button', { name: 'Assignments', exact: true }).click();
  await toggle.click();
  await expect(page.getByText('2 matches')).toBeVisible();
  await expect(page.getByRole('button', { name: /^VER-204 ·/ })).toBeVisible();
  await expect(page.getByText('Jira · Release Candidate')).toHaveCount(2);
  await expect(page.getByText(/Production · Deployed/)).toHaveCount(0);
  await search.fill('VER-218');
  await expect(page.getByText('1 match')).toBeVisible();
  await page.getByRole('main').screenshot({ path: testInfo.outputPath('awaiting-production.png') });
  await page.getByRole('button', { name: 'Use dark mode' }).click();
  await page.setViewportSize({ width: 360, height: 800 });
  await expect(filter).toBeChecked();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.screenshot({ path: testInfo.outputPath('awaiting-production-mobile.png') });
  await search.fill('MON-142');
  await expect(page.getByText('Unverified deployments are hidden.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(filter).not.toBeChecked();
  await expect(search).toHaveValue('');
  await expect(page.getByRole('button', { name: /^MON-142 ·/ })).toBeVisible();
});

test('distinguish Jira release candidates from production evidence on assignment rows', async ({
  page,
}, testInfo) => {
  const sample = example(Date.now());
  const [, candidate, active, , completed, other] = sample.assignments;
  candidate.jira!.status = 'Release Candidate';
  candidate.git = { repositories: 1, worktrees: 0 };
  candidate.production = { status: 'staging', live: 0, total: 1, checkedAt: Date.now() };
  active.jira!.status = 'I gang';
  other.jira!.status = 'Ready for production';
  completed.jira!.status = 'Release Candidate';
  completed.git = { repositories: 1, worktrees: 0 };
  completed.production = { status: 'live', live: 1, total: 1, checkedAt: Date.now() };
  for (const run of sample.runs) if (run.taskId === completed.id) run.stage = 'completed';
  await page.route('**/api/events', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: ' + JSON.stringify(sample) + '\n\n',
    }),
  );
  await page.goto('/');
  const row = (key: string) => page.getByRole('button', { name: new RegExp('^' + key + ' · ') });
  const status = 'Jira · Release Candidate';
  const staging = row('VER-218');
  await expect(staging.getByText(status)).toHaveAttribute('data-tone', 'accent');
  await expect(staging).toContainText('Production · Staging');
  await expect(row('MON-157').getByText('Jira · I gang')).toHaveAttribute('data-tone', 'neutral');
  await expect(row('MON-163').getByText('Jira · Ready for production')).toHaveAttribute(
    'data-tone',
    'neutral',
  );
  await expect(row('VER-204')).toHaveCount(0);
  await page.getByRole('button', { name: 'Assignments', exact: true }).click();
  await expect(row('VER-204').getByText(status)).toBeVisible();
  await expect(row('VER-204')).toContainText('Production · Live');
  await page.getByRole('searchbox').fill('release candidate');
  await expect(page.getByText(status)).toHaveCount(2);
  await expect(row('MON-157')).toHaveCount(0);
  const list = page.getByRole('list').filter({ has: staging });
  await list.screenshot({ path: testInfo.outputPath('jira-status.png') });
  await page.getByRole('button', { name: 'Use dark mode' }).click();
  await page.setViewportSize({ width: 360, height: 800 });
  await expect(staging.getByText(status)).toBeVisible();
  await expect(staging.getByText(/Production · Staging/)).toBeVisible();
  expect(await list.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await list.screenshot({ path: testInfo.outputPath('jira-status-compact.png') });
  await staging.getByText(status).click();
  await expect(page.getByRole('dialog').getByRole('link', { name: status })).toBeVisible();
});

test('add a Jira issue with Enter, reopen it by key and keep one local assignment', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const sample = example(Date.now());
  const [task] = sample.assignments.splice(0, 1);
  const issue = task.jira!;
  issue.summary += ' & sort Ø + #1';
  sample.runs = sample.runs.filter((r) => r.taskId !== task.id);
  // Capture the fallback locally without reading or writing the system clipboard.
  await page.addInitScript(() => {
    const writes: string[] = [];
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writes,
        writeText: async (value: string) => {
          if (writes.length) throw new DOMException('Clipboard blocked', 'NotAllowedError');
          writes.push(value);
        },
      },
    });
  });
  // Keep the browser test independent of the user's Keychain and Jira site.
  await page.route('**/api/events', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: ' + JSON.stringify(sample) + '\n\n',
    }),
  );
  const requests: string[] = [];
  await page.route('**/api/jira/issues', async (route) => {
    requests.push(route.request().postDataJSON().issue);
    sample.assignments.unshift(task);
    await route.fulfill({ status: 201, json: { assignment: task, created: true } });
  });
  await page.goto('/');
  const add = page.getByRole('button', { name: 'Add Jira issue' });
  const input = page.getByRole('textbox', { name: 'Issue URL or key' });
  const details = page.getByRole('dialog', { name: 'Assignment details' });
  await page.getByRole('searchbox').fill('other work');
  await add.click();
  await expect(input).toBeFocused();
  await input.fill('https://other.atlassian.net/browse/MON-142');
  await input.press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: 'Use a link from' })).toBeVisible();
  await input.fill(issue.url + '?source=copy#note');
  await input.press('Enter');
  await expect(details).toBeFocused();
  await expect(details.getByText('No agent runs yet')).toBeVisible();
  await expect(details.getByRole('link', { name: /Jira ·/ })).toHaveAttribute('href', issue.url);
  // Inspect the draft without launching the desktop app or sending a turn.
  const start = details.getByRole('link', { name: /Start in Codex/i });
  await expect(start).toBeVisible();
  const href = (await start.getAttribute('href'))!;
  const draft = new URL(href);
  expect(href.split('?')[0]).toBe('codex://threads/new');
  expect([...draft.searchParams.keys()]).toEqual(['prompt', 'mode']);
  expect(draft.searchParams.get('mode')).toBe('codex');
  expect(draft.hash).toBe('');
  const prompt = draft.searchParams.get('prompt');
  for (const text of [issue.key, issue.summary, issue.url, 'register_task', 'task_id', task.id]) {
    expect(prompt).toContain(text);
  }
  const clipboardWrites = () =>
    page.evaluate(() => (navigator.clipboard as Clipboard & { writes: string[] }).writes);
  expect(await clipboardWrites()).toEqual([]);
  await details.getByRole('button', { name: 'Copy prompt' }).click();
  await expect.poll(clipboardWrites).toEqual([prompt]);
  await expect(details.getByText(/Prompt copied/)).toBeVisible();
  await expect(details.getByText('No agent runs yet')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(add).toBeFocused();
  const row = page.getByRole('button', { name: /MON-142.*Improve product variation picker/ });
  await expect(row).toHaveCount(1);
  await page.setViewportSize({ width: 360, height: 800 });
  const rowStart = page
    .getByRole('listitem')
    .filter({ has: row })
    .getByRole('link', { name: /Start in Codex/i });
  await expect(rowStart).toBeVisible();
  await expect(rowStart).toHaveAttribute('href', href);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await add.click();
  await input.fill('  mon-142  ');
  await expect(page.getByRole('button', { name: 'Open assignment' })).toBeVisible();
  await input.press('Enter');
  await expect(details).toBeFocused();
  await expect(details.getByText('No agent runs yet')).toBeVisible();
  await expect(start).toHaveAttribute('href', href);
  await details.getByRole('button', { name: 'Copy prompt' }).click();
  await expect(details.getByLabel('Codex prompt')).toHaveText(prompt!, { useInnerText: true });
  expect(await details.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(add).toBeFocused();
  await expect(row).toHaveCount(1);
  await row.click();
  await expect(details).toBeVisible();
  await details.getByRole('button', { name: 'Close dialog' }).click();
  await expect(row).toBeFocused();
  expect(requests).toEqual([issue.url]);
  expect(errors).toEqual([]);
});
