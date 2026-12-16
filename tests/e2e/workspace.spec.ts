import { test, expect } from '@playwright/test';
import { openTracker } from '../../packages/tracker';
import { example } from '../../src/design/example';
import { randomUUID } from 'node:crypto';
test('walk from an empty dashboard to parallel live assignments and back to the right thread', async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const root = process.env.ACC_TEST_DIR!;
  const tracker = openTracker(root);
  try {
    await page.goto('/');
    await expect(page.getByText('No assignments yet')).toBeVisible();
    const now = Date.now();
    const sample = example(now);
    for (const task of [...sample.assignments].reverse()) {
      for (const r of sample.runs.filter((run) => run.taskId === task.id).reverse()) {
        const session = sample.sessions.find((a) => a.id === r.sessionId)!;
        const started = tracker.callTool('register_task', {
          title: task.title,
          jira_key: task.jiraKey,
          project: task.project,
        });
        const run_id = started.run_id;
        tracker.recordHook({
          event: 'PostToolUse',
          receipt: started.receipt,
          id: randomUUID(),
          sessionId: session.threadId,
          agentId: session.parentId ? 'test' : undefined,
          agentType: session.name,
          cwd: task.project,
          at: session.updatedAt,
        });
        if (r.stage === 'awaiting_approval')
          tracker.callTool('complete_task', { run_id, summary: task.title });
        else tracker.callTool('update_stage', { run_id, stage: r.stage });
        if (r.activity)
          tracker.callTool('update_progress', {
            run_id,
            current_activity: r.activity,
            checklist: r.checklist,
          });
        if (session.state === 'waiting')
          tracker.callTool('report_blocker', {
            run_id,
            kind: 'question',
            summary: 'Confirm the default search radius',
          });
        if (session.state === 'idle')
          tracker.recordHook({
            id: randomUUID(),
            event: 'Stop',
            sessionId: session.threadId,
            at: now,
          });
      }
    }
    const title = page.getByRole('button', { name: /MON-142.*Improve product variation picker/ });
    await expect(title).toBeVisible({ timeout: 4000 });
    await expect(page.getByText('Confirm the default search radius')).toBeVisible();
    const expand = page.getByRole('button', { name: 'Expand Improve product variation picker' });
    if (await expand.isVisible()) await expand.click();
    await expect(page.getByText('Updating the picker controls', { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('desktop.png'), fullPage: true });
    await title.click();
    const dialog = page.getByRole('dialog', { name: 'Assignment details' });
    await expect(dialog.getByRole('link', { name: /Open in Codex/ })).toHaveCount(2);
    await expect(dialog.getByRole('progressbar').first()).toHaveAttribute('aria-valuenow', '3');
    const turn = { sessionId: sample.sessions[0].threadId, turnId: 'live-preview' };
    const status = dialog.getByText('Running', { exact: true });
    tracker.recordHook({
      ...turn,
      id: randomUUID(),
      at: Date.now(),
      event: 'PreToolUse',
      toolUseId: 'server',
    });
    tracker.recordHook({ ...turn, id: randomUUID(), at: Date.now(), event: 'PermissionRequest' });
    await expect(dialog.getByText('Permission requested in Codex')).toBeVisible();
    await expect(dialog.getByText('Waiting', { exact: true })).toBeVisible();
    tracker.recordHook({
      ...turn,
      id: randomUUID(),
      at: Date.now(),
      event: 'PreToolUse',
      toolUseId: 'inspect',
    });
    await expect(dialog.getByText('Permission requested in Codex')).toHaveCount(0);
    await expect(status).toHaveCount(2);
    await dialog.getByRole('tab', { name: 'History' }).click();
    await expect(
      dialog.getByRole('listitem').filter({ hasText: 'Joined assignment' }),
    ).toBeVisible();
    await expect(
      dialog.getByRole('listitem').filter({ hasText: 'Registered assignment' }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(title).toBeFocused();
    const search = page.getByRole('searchbox');
    await search.fill('VER-218');
    await expect(title).toHaveCount(0);
    await search.clear();
    await page.getByRole('button', { name: 'More filters' }).click();
    await expect(page.getByText('Execution state')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Agents', exact: true }).click();
    await expect(page.getByRole('grid', { name: 'Agent sessions' })).toBeVisible();
    await expect(page.getByText('Child of mple-0')).toBeVisible();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page.getByText('Jira Cloud')).toBeVisible();
    await page.getByRole('switch', { name: 'Dark mode' }).press('Space');
    await expect(page.getByRole('switch')).toBeChecked();
    const theme = await page.locator('html').getAttribute('data-theme');
    await page.reload();
    await expect(title).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme!);
    for (const width of [1024, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(page.getByRole('button', { name: 'Open navigation' })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      await expect(page.getByRole('heading', { name: 'Workspace overview' })).toHaveCount(1);
      await page.screenshot({ path: testInfo.outputPath(width + '.png') });
      const recent = page.getByRole('heading', { name: 'Recent activity' });
      await recent.scrollIntoViewIfNeeded();
      await expect(recent).toBeInViewport();
      await page.screenshot({ path: testInfo.outputPath(width + '-activity.png') });
      await page.evaluate(() => window.scrollTo(0, 0));
    }
    await page.getByRole('button', { name: 'Open navigation' }).click();
    await page.getByRole('button', { name: /Needs attention/ }).click();
    await expect(page.getByRole('heading', { name: 'Needs attention' })).toBeVisible();
    await expect(page.locator('main a').first()).toHaveAttribute(
      'href',
      /^codex:\/\/threads\/example-/,
    );
    expect(errors).toEqual([]);
  } finally {
    tracker.close();
  }
});
