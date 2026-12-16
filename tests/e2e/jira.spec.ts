import { expect, test } from '@playwright/test';
import { example } from '../../src/design/example';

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
