import { expect, test, type Page } from '@playwright/test';
import { example } from '../../src/design/example';
import { codexDraft } from '../../src/domain/codex-draft';

async function mockEvents(page: Page, sample: ReturnType<typeof example>) {
  await page.route('**/api/events', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: ' + JSON.stringify(sample) + '\n\n',
    }),
  );
}

// Accept the first copy and block the second without touching the system clipboard.
async function mockClipboard(page: Page) {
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
  return () =>
    page.evaluate(() => (navigator.clipboard as Clipboard & { writes: string[] }).writes);
}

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
  await mockEvents(page, sample);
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
  await mockEvents(page, sample);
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

test('a linked Jira session keeps the conversation link and moves draft actions into the menu', async ({
  page,
}) => {
  const sample = example(Date.now());
  const task = sample.assignments[4];
  const session = sample.sessions[4];
  session.state = 'ended';
  const draft = codexDraft(task)!;
  const clipboardWrites = await mockClipboard(page);
  await mockEvents(page, sample);
  await page.goto('/');
  await page.getByRole('button', { name: /^VER-204 ·/ }).click();
  const details = page.getByRole('dialog', { name: 'Assignment details' });
  const trigger = details.getByRole('button', { name: 'Codex actions' });
  const menu = page.getByRole('menu', { name: 'Codex actions' });
  const copy = menu.getByRole('menuitem', { name: 'Copy prompt' });
  await expect(trigger).toBeVisible();
  await expect(details.getByRole('button', { name: 'Mark complete' })).toBeVisible();
  await expect(details.getByRole('link', { name: /Open in Codex/ })).toHaveAttribute(
    'href',
    'codex://threads/' + session.threadId,
  );
  await expect(details.getByRole('link', { name: /Start in Codex/ })).toHaveCount(0);
  await expect(details.getByRole('button', { name: 'Copy prompt' })).toHaveCount(0);
  await expect(details.getByText(/Opens a draft/)).toHaveCount(0);

  await trigger.press('Enter');
  const start = menu.getByRole('menuitem', { name: 'Start in Codex' });
  await expect(start).toHaveAttribute('href', draft.href);
  const prompt = new URL((await start.getAttribute('href'))!).searchParams.get('prompt')!;
  expect(prompt).toContain(task.jiraKey);
  expect(prompt).toContain('"task_id":"' + task.id + '"');
  await expect(copy).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();

  await trigger.click();
  await copy.click();
  await expect(menu).toBeHidden();
  await expect.poll(clipboardWrites).toEqual([prompt]);
  await expect(details.getByText('Prompt copied.', { exact: true })).toBeVisible();

  await page.setViewportSize({ width: 360, height: 800 });
  await trigger.click();
  await expect(menu).toBeInViewport({ ratio: 1 });
  await copy.click();
  const fallback = details.getByRole('region', { name: 'Codex prompt' });
  await expect(fallback).toHaveText(prompt, { useInnerText: true });
  expect(await details.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await details.getByRole('button', { name: 'Dismiss' }).click();
  await expect(fallback).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('a registration alone keeps inline Jira actions and standalone sessions have no draft actions', async ({
  page,
}) => {
  const sample = example(Date.now());
  const registration = sample.runs[4];
  registration.stage = 'registered';
  registration.sessionId = undefined;
  await mockEvents(page, sample);
  await page.goto('/');
  await page.getByRole('button', { name: /^VER-204 ·/ }).click();
  const details = page.getByRole('dialog', { name: 'Assignment details' });
  const trigger = details.getByRole('button', { name: 'Codex actions' });
  const start = details.getByRole('link', { name: /Start in Codex/ });
  const copy = details.getByRole('button', { name: 'Copy prompt' });
  await expect(start).toBeVisible();
  await expect(copy).toBeVisible();
  await expect(trigger).toHaveCount(0);
  await details.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: /^Standalone .*Audit component accessibility/ }).click();
  await expect(details.getByRole('link', { name: /Open in Codex/ })).toBeVisible();
  await expect(trigger).toHaveCount(0);
  await expect(start).toHaveCount(0);
  await expect(copy).toHaveCount(0);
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
  const clipboardWrites = await mockClipboard(page);
  // Keep the browser test independent of the user's Keychain and Jira site.
  await mockEvents(page, sample);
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
