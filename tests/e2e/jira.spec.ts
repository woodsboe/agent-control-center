import { expect, test } from '@playwright/test';
import { example } from '../../src/design/example';

test('add a Jira issue with Enter, reopen it by key and keep one local assignment', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const sample = example(Date.now());
  const [task] = sample.assignments.splice(0, 1);
  sample.runs = sample.runs.filter((r) => r.taskId !== task.id);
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
  await input.fill(task.jira!.url + '?source=copy#note');
  await input.press('Enter');
  await expect(details.getByText('No agent runs yet')).toBeVisible();
  await expect(details.getByRole('link', { name: /Jira ·/ })).toHaveAttribute(
    'href',
    task.jira!.url,
  );
  await page.keyboard.press('Escape');
  await expect(add).toBeFocused();
  const row = page.getByRole('button', { name: /MON-142.*Improve product variation picker/ });
  await expect(row).toHaveCount(1);
  await page.setViewportSize({ width: 360, height: 800 });
  await add.click();
  await input.fill('  mon-142  ');
  await expect(page.getByRole('button', { name: 'Open assignment' })).toBeVisible();
  await input.press('Enter');
  await expect(details.getByText('No agent runs yet')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(row).toHaveCount(1);
  expect(requests).toEqual([task.jira!.url]);
  expect(errors).toEqual([]);
});
