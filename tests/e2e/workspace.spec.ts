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
          cwd: '/example/' + task.project,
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

test('link local Git work, keep terminal preferences and recover a removed checkout', async ({
  page,
}, testInfo) => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, realpathSync, writeFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const root = process.env.ACC_TEST_DIR!;
  const tracker = openTracker(root);
  const title = 'Track local checkouts';
  const main = realpathSync(mkdtempSync(join(root, 'Git demo #')));
  const worktree = main + ' feature';
  function git(...args: string[]) {
    execFileSync('git', [
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'commit.gpgSign=false',
      '-C',
      main,
      ...args,
    ]);
  }
  git('init', '-q', '-b', 'main');
  git(
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    'Initial',
  );
  git('worktree', 'add', '-q', '-b', 'feature/demo', worktree);
  const { task_id } = tracker.callTool('register_task', { title, project: 'Test' });
  const launches: Record<string, string>[] = [];
  // Exercise the real Next server for local Git, isolate OS launches and installed apps.
  await page.route('**/api/repositories', async (route) => {
    const body = route.request().postDataJSON();
    if (['open', 'test'].includes(body.action)) {
      launches.push(body);
      return route.fulfill({ json: { ok: true } });
    }
    const response = await route.fetch();
    const json = await response.json();
    await route.fulfill({ response, json: { ...json, terminals: ['warp', 'iterm', 'terminal'] } });
  });
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  try {
    await page.goto('/');
    const row = page.getByRole('button', { name: /Standalone.*Track local checkouts/ });
    const drawer = page.getByRole('dialog', { name: 'Assignment details' });
    const tab = drawer.getByRole('tab', { name: 'Git & deployments', exact: true });
    const link = drawer.getByRole('button', { name: 'Link repository' });
    const folder = drawer.getByRole('textbox', { name: 'Local folder' });
    await row.click();
    await tab.click();
    await link.click();
    await folder.fill(main + '/missing');
    await folder.press('Enter');
    await expect(drawer.getByRole('alert')).toHaveText(
      'Choose a folder inside a local Git repository.',
    );
    await folder.fill(worktree);
    await drawer.getByRole('textbox', { name: 'Role (optional)' }).fill('Frontend');
    await link.click();
    await expect(drawer.getByText('Linked worktree')).toBeVisible();
    await expect(drawer.getByText(worktree, { exact: true })).toBeVisible();
    await expect(drawer.getByText('Clean')).toBeVisible();
    await link.click();
    await folder.fill(main);
    await folder.press('Enter');
    await expect(drawer.getByText('Main checkout')).toBeVisible();
    await expect(drawer.getByRole('region')).toHaveCount(1);
    await expect(drawer.getByText('1 repository · 1 worktree')).toBeVisible();
    await drawer.getByRole('button', { name: 'Open in Warp' }).first().click();
    await expect.poll(() => launches.length).toBe(1);
    expect(launches[0]).toMatchObject({
      action: 'open',
      taskId: task_id,
      target: 'warp',
      mode: 'tab',
    });
    expect(tracker.repository(launches[0].id)?.path).toBe(worktree);
    await expect(drawer.getByText('Sent the folder to Warp.')).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Open in Warp' }).first()).toBeFocused();
    await page.screenshot({ path: testInfo.outputPath('git.png') });
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(row).toContainText('1 repository · 1 worktree');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page
      .getByRole('button', { name: /Open in/ })
      .filter({ hasText: 'New tab' })
      .click();
    await page.getByRole('option', { name: 'New window' }).click();
    await page.getByRole('button', { name: 'Test terminal' }).click();
    await expect.poll(() => launches.length).toBe(2);
    expect(launches[1]).toEqual({ action: 'test', target: 'warp', mode: 'window' });
    await expect(page.getByText('Sent the home folder to Warp.')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('settings.png') });
    await page.reload();
    await row.click();
    await tab.click();
    await drawer.getByRole('button', { name: 'Open in Warp' }).first().click();
    await expect.poll(() => launches.length).toBe(3);
    expect(launches[2]).toMatchObject({ target: 'warp', mode: 'window' });
    writeFileSync(join(main, 'example.txt'), 'example');
    git('switch', '-q', '-c', 'next');
    git('worktree', 'remove', worktree);
    await drawer.getByRole('button', { name: 'Refresh' }).click();
    await expect(drawer.getByText('1 changed file', { exact: true })).toBeVisible();
    await expect(drawer.getByText(/When linked · main/)).toBeVisible();
    await expect(drawer.getByRole('alert')).toContainText('Folder missing.');
    await expect(drawer.getByText(/Last checked/)).toBeVisible();
    await expect(drawer.getByText('Sent the folder to Warp.')).toHaveCount(0);
    await expect(drawer.getByRole('button', { name: 'Open in Warp' })).toHaveCount(1);
    await page.setViewportSize({ width: 360, height: 800 });
    await expect(drawer.getByText(worktree, { exact: true })).toBeVisible();
    expect(await drawer.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('git-mobile.png') });
    await drawer.getByRole('button', { name: 'More…' }).first().click();
    await page.getByRole('menuitem', { name: 'Unlink checkout' }).click();
    await drawer.getByRole('button', { name: 'Unlink checkout' }).click();
    await expect(drawer.getByText('Linked worktree')).toHaveCount(0);
    expect(tracker.repositories(task_id).map((r) => r.path)).toEqual([main]);
    expect(errors).toEqual([]);
  } finally {
    tracker.close();
  }
});

test('verify a checkout in production and hide live evidence after a failed check', async ({
  page,
}, testInfo) => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, realpathSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { inspectCheckout } = await import('../../packages/local/git');
  const root = process.env.ACC_TEST_DIR!;
  const tracker = openTracker(root);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  try {
    const repo = realpathSync(mkdtempSync(join(root, 'storefront-')));
    const git = (...args: string[]) =>
      execFileSync('git', [
        '-C',
        repo,
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'commit.gpgSign=false',
        ...args,
      ]);
    git('init', '-q', '-b', 'feature/checkout');
    git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'Fix checkout',
    );
    git('remote', 'add', 'origin', 'git@github.com:acme/storefront.git');
    const { task_id } = tracker.callTool('register_task', {
      title: 'Verify storefront checkout',
      project: 'Commerce',
    });
    const checkout = await inspectCheckout(repo);
    const { id } = tracker.linkRepository(task_id, checkout, 'Frontend')!;
    const url = 'https://github.com/acme/storefront';
    const domain = 'shop.example.com';
    const deployment = { provider: 'vercel', projectId: 'prj_storefront', domain };
    const sent: unknown[] = [];
    const githubOwners = ['acme', 'jules'];
    let state: import('../../src/domain/remote').RemoteState | undefined;
    // Keep local Git inspection and the first remote suggestion on the real server.
    // Isolate credentials and all external checks at the browser API boundary.
    await page.route('**/api/remote', async (route) => {
      const body = route.request().postDataJSON();
      if (body.action === 'connections')
        return route.fulfill({
          json: {
            connections: { github: false, githubOwners, azure: false, vercel: true, endpoints: [] },
          },
        });
      if (body.action === 'configure') {
        sent.push(body);
        const checkedAt = Date.now();
        const merge = '1bc789a'.padEnd(40, 'f');
        state = {
          config: body.config,
          githubAccount:
            body.githubAccount === undefined
              ? state?.githubAccount
              : (body.githubAccount ?? undefined),
          checkedAt,
          git: {
            pr: {
              number: 284,
              url: url + '/pull/284',
              state: 'merged',
              review: 'approved',
              head: checkout.commit!,
              mergeCommit: merge,
            },
            ci: { state: 'passed', url: url + '/actions/runs/38' },
          },
          deployment: {
            status: 'live',
            targetSha: merge,
            releaseSha: merge,
            checkedAt,
            deployedAt: checkedAt - 90_000,
            productionUrl: 'https://' + domain,
            deploymentUrl: 'https://vercel.com/acme/storefront/38',
            detail: 'The production domain serves the tracked commit.',
          },
        };
      }
      if (body.action === 'refresh' && state) {
        state = { ...state, error: 'Could not verify the current release.', stale: true };
      }
      if (body.action === 'remove') {
        sent.push(body);
        state = undefined;
      }
      if (!state) return route.continue();
      const summary = state.error
        ? { status: 'unknown', live: 0, total: 1 }
        : { status: 'live', live: 1, total: 1, checkedAt: state.checkedAt };
      return route.fulfill({ json: { remotes: { [id]: state }, summary } });
    });
    await page.goto('/');
    await page.getByRole('button', { name: /Standalone.*Verify storefront checkout/ }).click();
    const drawer = page.getByRole('dialog', { name: 'Assignment details' });
    await drawer.getByRole('tab', { name: 'Git & deployments' }).click();
    await expect(drawer.getByText('github.com/acme/storefront', { exact: true })).toBeVisible();
    await expect(drawer.getByText('Next check · Public access')).toBeVisible();
    const track = drawer.getByRole('button', { name: 'Track remote' });
    await track.click();
    const repositoryURL = drawer.getByRole('textbox', { name: 'Repository URL' });
    await expect(repositoryURL).toHaveValue(url);
    await expect(drawer.getByText('Next check · @acme token')).toBeVisible();
    await repositoryURL.fill('https://github.com/Jules/storefront');
    await expect(drawer.getByText('Next check · @jules token')).toBeVisible();
    await repositoryURL.fill('https://github.com/other/storefront');
    await expect(drawer.getByText('Next check · Public access')).toBeVisible();
    const account = page.getByRole('button', { name: /GitHub account/ });
    await repositoryURL.fill('https://dev.azure.com/org/project/_git/repo');
    await expect(account).toHaveCount(0);
    await repositoryURL.fill(url);
    await expect(account).toHaveText('Automatic');
    await expect(
      drawer.getByText('Applies to ' + checkout.mainPath + ' and its worktrees.'),
    ).toBeVisible();
    await account.click();
    await page.getByRole('option', { name: '@jules' }).click();
    await expect(account).toHaveText('@jules');
    await expect(drawer.getByText('Next check · @acme token')).toHaveCount(0);
    await drawer
      .locator('form')
      .filter({ has: account })
      .screenshot({ path: testInfo.outputPath('github-project-account.png') });
    await expect(drawer.getByRole('textbox', { name: 'Commit SHA' })).toHaveValue(checkout.commit!);
    await drawer.getByRole('button', { name: /Production verification/ }).click();
    await page.getByRole('option', { name: 'Vercel' }).click();
    await drawer.getByRole('textbox', { name: 'Project ID' }).fill(deployment.projectId);
    await drawer.getByRole('textbox', { name: 'Production domain' }).fill(domain);
    const save = drawer.getByRole('button', { name: 'Save and check' });
    await save.click();
    await expect(drawer.getByText('1 of 1 service live')).toBeVisible();
    expect(sent[0]).toEqual({
      action: 'configure',
      reuseDeployment: true,
      id,
      taskId: task_id,
      githubAccount: { owner: 'jules' },
      config: { url, commit: checkout.commit, branch: checkout.branch, deployment },
    });
    await expect(drawer.getByRole('link', { name: 'PR #284 · Merged' })).toHaveAttribute(
      'href',
      url + '/pull/284',
    );
    await expect(drawer.getByText('Approved', { exact: true })).toBeVisible();
    await expect(drawer.getByRole('link', { name: 'Latest workflow · passed' })).toHaveAttribute(
      'href',
      url + '/actions/runs/38',
    );
    const production = drawer.getByRole('link', { name: 'Production site' });
    await expect(production).toHaveAttribute('href', 'https://' + domain);
    await drawer.getByRole('heading', { name: 'Production' }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('production.png') });

    const edit = drawer.getByRole('button', { name: 'Edit', exact: true });
    await edit.click();
    await expect(account).toHaveText('@jules');
    await account.click();
    await page.getByRole('option', { name: 'Automatic' }).click();
    await expect(drawer.getByText('Next check · @acme token')).toBeVisible();
    await drawer.getByRole('button', { name: /Specific commit/ }).click();
    await page.getByRole('option', { name: 'Pull request', exact: true }).click();
    await expect(drawer.getByRole('textbox', { name: 'Pull request number' })).toHaveValue('284');
    await save.click();
    await expect(production).toBeVisible();
    expect(sent[1]).toEqual({
      action: 'configure',
      reuseDeployment: true,
      id,
      taskId: task_id,
      githubAccount: null,
      config: { url, pr: 284, commit: null, branch: null, deployment },
    });
    await page.setViewportSize({ width: 360, height: 800 });
    expect(await drawer.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await drawer.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(drawer.getByRole('alert')).toContainText('Could not verify the current release.');
    await expect(drawer.getByText('Live', { exact: true })).toHaveCount(0);
    await expect(production).toHaveCount(0);
    await edit.click();
    await expect(account).toHaveText('Automatic');
    await expect(drawer.getByText('Next check · @acme token')).toBeVisible();
    expect(await drawer.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await drawer
      .locator('form')
      .filter({ has: account })
      .screenshot({ path: testInfo.outputPath('github-project-auto-mobile.png') });
    const remove = drawer.getByRole('button', { name: 'Remove tracking' });
    await remove.click();
    await expect(drawer.getByText(/Local Git tracking will stay linked/)).toBeVisible();
    await remove.click();
    await expect(track).toBeVisible();
    expect(sent[2]).toEqual({ action: 'remove', id, taskId: task_id });
    expect(tracker.repository(id)?.path).toBe(repo);
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Connections' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Manage @acme' })).toBeVisible();
    await page.getByRole('button', { name: 'Manage Vercel Original token' }).click();
    await expect(page.getByText('pnpm remote setup vercel')).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    tracker.close();
  }
});

test('manage GitHub owners without entering a token in the browser', async ({ page }, testInfo) => {
  // Apply local configuration changes between refreshes as the CLI would.
  // Never touch the user's clipboard or Keychain.
  let githubOwners = ['example', 'jules'];
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (command: string) => {
          document.body.dataset.copied = command;
        },
      },
    });
  });
  await page.route('**/api/remote', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ action: 'connections' });
    return route.fulfill({
      json: {
        connections: { github: true, githubOwners, azure: true, vercel: true, endpoints: [] },
      },
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const panel = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Connections' }) })
    .last();
  await panel.getByRole('button', { name: 'Add owner' }).click();
  const input = panel.getByRole('textbox', { name: 'GitHub username or organization' });
  await input.fill('@EXAMPLE');
  await expect(panel.getByRole('alert')).toContainText('already configured');
  await input.fill('studio-north');
  const link = panel.getByRole('link', { name: 'Create a fine-grained token' });
  await expect(link).toHaveAttribute('href', /target_name=studio-north/);
  const copy = panel.getByRole('button', { name: 'Copy setup command for @studio-north' });
  await copy.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('github-setup.png') });
  await copy.click();
  await expect(page.locator('body')).toHaveAttribute(
    'data-copied',
    'pnpm remote setup github studio-north',
  );
  githubOwners.push('studio-north');
  const refresh = panel.getByRole('button', { name: 'Refresh', exact: true });
  await refresh.click();
  await panel.getByRole('button', { name: 'Manage @studio-north' }).click();
  await expect(panel.getByText('pnpm remote remove github studio-north')).toBeVisible();
  await expect(panel.getByText('Default token', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 360, height: 800 });
  await panel.getByRole('button', { name: 'Copy remove command for @studio-north' }).click();
  await expect(page.locator('body')).toHaveAttribute(
    'data-copied',
    'pnpm remote remove github studio-north',
  );
  await expect(panel).toBeVisible();
  expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await panel.screenshot({ path: testInfo.outputPath('github-mobile.png') });
  githubOwners = githubOwners.filter((name) => name !== 'studio-north');
  await refresh.click();
  await expect(panel.getByRole('button', { name: 'Manage @example' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Manage @studio-north' })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Manage Default token' })).toBeVisible();
});

test('show each GitHub connection only in its repository’s deployment details', async ({
  page,
}, testInfo) => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, writeFileSync, unlinkSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { inspectCheckout } = await import('../../packages/local/git');
  const root = process.env.ACC_TEST_DIR!;
  const folder = mkdtempSync(join(root, 'accounts-'));
  const settings = join(root, 'remote.json');
  const connections = {
    github: true,
    githubOwners: ['acme', 'jules'],
    githubNames: [
      { owner: 'acme', name: 'Studio North' },
      { owner: 'jules', name: 'Personal' },
    ],
    azure: false,
    vercel: false,
    endpoints: [],
  };
  writeFileSync(settings, JSON.stringify(connections), { flag: 'wx', mode: 0o600 });
  const tracker = openTracker(root);
  const { task_id } = tracker.callTool('register_task', {
    title: 'Check GitHub accounts',
    project: 'Commerce',
  });
  try {
    for (const repo of ['web', 'service', 'docs']) {
      const path = join(folder, repo);
      execFileSync('git', ['init', '-q', '-b', 'main', path]);
      const { id } = tracker.linkRepository(task_id, await inspectCheckout(path))!;
      const url = 'https://github.com/' + (repo === 'docs' ? 'other/' : 'acme/') + repo;
      const mapping = tracker.configureRemote(
        id,
        { url, pr: 1, branch: null, commit: null, deployment: { provider: 'none' } },
        repo === 'web' ? { owner: 'jules' } : undefined,
      );
      // Seed a fresh check so the live dashboard never needs a provider request.
      const checkedAt = Date.now();
      tracker.saveRemote(mapping, { ...mapping.state, attemptedAt: checkedAt, checkedAt });
    }
    await page.goto('/');
    await page.getByRole('button', { name: /Standalone.*Check GitHub accounts/ }).click();
    const drawer = page.getByRole('dialog', { name: 'Assignment details' });
    await drawer.getByRole('tab', { name: 'Git & deployments' }).click();
    const repository = (name: string) => drawer.getByRole('region', { name, exact: true });
    for (const [name, account] of [
      ['web', 'GitHub · Project account · Personal · @jules'],
      ['service', 'GitHub · Owner account · Studio North · @acme'],
      ['docs', 'GitHub · Default account · Original token'],
    ]) {
      const card = repository(name);
      await expect(card.getByRole('link', { name: 'GitHub' })).toBeVisible();
      await expect(card.getByText(account)).toHaveCount(0);
      await card.getByRole('button', { name: 'Deployment details' }).click();
      await expect(card.getByText(account)).toBeVisible();
    }
    await expect(drawer.getByRole('textbox', { name: 'Repository URL' })).toHaveCount(0);
    await repository('web').screenshot({ path: testInfo.outputPath('github-account-card.png') });
    await page.setViewportSize({ width: 360, height: 800 });
    expect(await drawer.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await repository('service').screenshot({
      path: testInfo.outputPath('github-account-mobile.png'),
    });
  } finally {
    for (const { id } of tracker.repositories(task_id)) tracker.unlinkRepository(task_id, id);
    tracker.close();
    unlinkSync(settings);
  }
});

test('choose independent Azure DevOps and Vercel accounts for one project folder', async ({
  page,
}, testInfo) => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, writeFileSync, unlinkSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { inspectCheckout } = await import('../../packages/local/git');
  const root = process.env.ACC_TEST_DIR!;
  const path = join(mkdtempSync(join(root, 'providers-')), 'storefront');
  execFileSync('git', ['init', '-q', '-b', 'main', path]);
  const settings = join(root, 'remote.json');
  const connections = {
    github: false,
    azure: true,
    azureOwners: ['org'],
    azureNames: [
      { owner: 'org', name: 'Studio' },
      { owner: null, name: 'Work' },
    ],
    vercel: false,
    vercelOwners: ['personal', 'team_Example'],
    vercelNames: [
      { owner: 'personal', name: 'Personal' },
      { owner: 'team_Example', name: 'Hosting' },
    ],
    vercelDefaultOwner: 'personal',
    endpoints: [],
  };
  writeFileSync(settings, JSON.stringify(connections), { flag: 'wx', mode: 0o600 });
  const tracker = openTracker(root);
  const { task_id } = tracker.callTool('register_task', {
    title: 'Verify provider choices',
    project: 'Commerce',
  });
  try {
    const { id } = tracker.linkRepository(task_id, await inspectCheckout(path))!;
    const config = {
      url: 'https://dev.azure.com/Org/shop/_git/web',
      branch: null,
      commit: null,
      pr: 42,
      deployment: {
        provider: 'vercel',
        projectId: 'prj_Example',
        domain: 'shop.example.com',
        teamId: 'team_Example',
      },
    } as const;
    // Keep the real folder preferences and details route, but replace provider
    // checks with a fresh local result. This test never needs a Keychain entry.
    function seed(accounts?: Parameters<typeof tracker.configureRemote>[3]) {
      const mapping = tracker.configureRemote(id, config, undefined, accounts);
      const checkedAt = Date.now();
      const sha = '8b19c74'.padEnd(40, '1');
      tracker.saveRemote(mapping, {
        ...mapping.state,
        attemptedAt: checkedAt,
        checkedAt,
        git: {
          pr: {
            number: 42,
            url: config.url + '/pullrequest/42',
            state: 'merged',
            review: 'approved',
            head: sha,
            mergeCommit: sha,
          },
        },
        deployment: {
          status: 'live',
          checkedAt,
          releaseSha: sha,
          detail: 'The production domain serves the tracked commit.',
        },
      });
    }
    seed();
    const sent: unknown[] = [];
    await page.route('**/api/remote', async (route) => {
      const body = route.request().postDataJSON();
      if (body.action === 'connections' || body.action === 'details') return route.continue();
      if (body.action !== 'configure') return route.abort();
      sent.push(body);
      seed({ azure: body.azureAccount, vercel: body.vercelAccount });
      return route.continue({ postData: JSON.stringify({ action: 'details', taskId: task_id }) });
    });
    await page.goto('/');
    await page.getByRole('button', { name: /Standalone.*Verify provider choices/ }).click();
    const drawer = page.getByRole('dialog', { name: 'Assignment details' });
    await drawer.getByRole('tab', { name: 'Git & deployments' }).click();
    const card = drawer.getByRole('region', { name: 'storefront', exact: true });
    await card.getByRole('button', { name: 'Deployment details' }).click();
    await expect(card.getByText('Azure Repos · Organization account · Studio · org')).toBeVisible();
    await expect(card.getByText('Vercel · Team account · Hosting · team_Example')).toBeVisible();
    await card.screenshot({ path: testInfo.outputPath('provider-accounts.png') });

    const edit = card.getByRole('button', { name: 'Edit', exact: true });
    const azure = card.getByRole('button', { name: /Azure DevOps account/ });
    const vercel = card.getByRole('button', { name: /Vercel account/ });
    const save = card.getByRole('button', { name: 'Save and check' });
    const option = (name: string) => page.getByRole('option', { name, exact: true }).click();
    await edit.click();
    await expect(azure).toHaveText('Automatic');
    await expect(vercel).toHaveText('Automatic');
    await expect(card.getByText('Next check · Studio · org')).toBeVisible();
    const team = card.getByRole('textbox', { name: 'Team ID (optional)' });
    await team.fill('team_example');
    await expect(card.getByText('Next check · Personal · personal (default)')).toBeVisible();
    await team.fill('team_Example');
    await expect(card.getByText('Next check · Hosting · team_Example')).toBeVisible();
    await azure.click();
    await option('Work · Original token');
    await vercel.click();
    await option('Personal · personal');
    await card
      .locator('form')
      .filter({ has: page.getByRole('button', { name: /Vercel account/ }) })
      .screenshot({ path: testInfo.outputPath('provider-overrides.png') });
    await save.click();
    await card.getByRole('button', { name: 'Deployment details' }).click();
    await expect(
      card.getByText('Azure Repos · Project account · Work · Original token'),
    ).toBeVisible();
    await expect(card.getByText('Vercel · Project account · Personal · personal')).toBeVisible();
    const request = { action: 'configure', taskId: task_id, id, config, reuseDeployment: true };
    expect(sent[0]).toEqual({
      ...request,
      azureAccount: { owner: null },
      vercelAccount: { owner: 'personal' },
    });

    await page.setViewportSize({ width: 360, height: 800 });
    await card.screenshot({ path: testInfo.outputPath('provider-accounts-mobile.png') });
    await edit.click();
    await expect(azure).toHaveText('Work · Original token');
    await expect(vercel).toHaveText('Personal · personal');
    expect(await drawer.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await azure.click();
    await option('Automatic');
    await save.click();
    await card.getByRole('button', { name: 'Deployment details' }).click();
    await expect(card.getByText('Azure Repos · Organization account · Studio · org')).toBeVisible();
    await expect(card.getByText('Vercel · Project account · Personal · personal')).toBeVisible();
    expect(sent[1]).toEqual({ ...request, azureAccount: null });
  } finally {
    for (const { id } of tracker.repositories(task_id)) tracker.unlinkRepository(task_id, id);
    tracker.close();
    unlinkSync(settings);
  }
});

test('check a GitHub PR and a branch snapshot across Azure release environments', async ({
  page,
}, testInfo) => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { inspectCheckout } = await import('../../packages/local/git');
  const { withAccountAccess } = await import('../../src/domain/provider-accounts');
  const root = process.env.ACC_TEST_DIR!;
  const path = join(mkdtempSync(join(root, 'releases-')), 'shop');
  const url = 'https://github.com/example/shop';
  execFileSync('git', ['init', '-q', '-b', 'main', path]);
  execFileSync('git', ['-C', path, 'remote', 'add', 'origin', url]);
  const tracker = openTracker(root);
  const { task_id } = tracker.callTool('register_task', {
    title: 'Verify shop releases',
    project: 'Commerce',
  });
  try {
    const { id } = tracker.linkRepository(task_id, await inspectCheckout(path))!;
    const connections = {
      github: false,
      azure: false,
      vercel: false,
      endpoints: [],
      azureOwners: ['org'],
      azureNames: [{ owner: 'org', name: 'Studio North' }],
    };
    const azureAccount = { owner: 'org' };
    const location = { organization: 'example', project: 'Commerce' };
    const pipeline = { id: 17, name: 'Deploy shop' };
    const environments = [
      { id: 53, name: 'Integration' },
      { id: 54, name: 'Preproduction' },
      { id: 55, name: 'Production' },
    ];
    const deployment = {
      provider: 'azure-releases',
      ...location,
      definitionId: pipeline.id,
      artifactAlias: '_Shop',
      productionEnvironmentId: 55,
    };
    const branch = 'release/summer';
    const sha = '8b19c74'.padEnd(40, '1');
    const releaseUrl = 'https://dev.azure.com/example/Commerce/_releaseProgress?releaseId=75';
    const buildUrl = 'https://dev.azure.com/example/Commerce/_build/results?buildId=38';
    const discovery: unknown[] = [];
    const changes: unknown[] = [];
    let state: import('../../src/domain/remote').RemoteState = {
      suggestion: { provider: 'github', url },
    };
    // Keep provider traffic and credentials outside the browser test. The checkout
    // and assignment use the same local API as a regular dashboard session.
    await page.route('**/api/remote', async (route) => {
      const body = route.request().postDataJSON();
      if (body.action === 'connections') return route.fulfill({ json: { connections } });
      if (body.action === 'azureReleaseOptions') {
        discovery.push(body);
        return route.fulfill({
          json: body.definitionId
            ? { environments, artifacts: ['_API', '_Shop'] }
            : { pipelines: [{ id: 2, name: 'Deploy API' }, pipeline] },
        });
      }
      if (body.action === 'configure') {
        changes.push(body);
        const checkedAt = Date.now();
        const released = {
          releaseName: 'Release-75',
          releaseUrl,
          buildNumber: '20261215.1',
          buildUrl,
          sha,
          deployedAt: checkedAt - 60_000,
        };
        state = {
          config: body.config.trackBranch ? { ...body.config, commit: sha } : body.config,
          azureAccount: body.azureAccount ?? state.azureAccount,
          checkedAt,
          git: body.config.pr
            ? {
                pr: {
                  number: 284,
                  url: url + '/pull/284',
                  head: 'a'.repeat(40),
                  state: 'merged',
                  review: 'approved',
                  mergeCommit: sha,
                },
              }
            : { branchCommit: sha },
          deployment: {
            checkedAt,
            targetSha: sha,
            status: body.config.pr ? 'staging' : 'deployed',
            detail: body.config.pr ? 'Waiting for production.' : 'Released to production.',
            azureRelease: {
              pipeline: pipeline.name,
              environments: body.config.pr
                ? [
                    { ...environments[0], ...released, status: 'released' },
                    { ...environments[1], status: 'deploying' },
                    { ...environments[2], status: 'pending' },
                  ]
                : environments.map((env) => ({ ...env, ...released, status: 'released' })),
            },
          },
        };
      }
      if (body.action === 'refresh')
        state = { ...state, stale: true, error: 'Check release access.' };
      return route.fulfill({
        json: { remotes: { [id]: withAccountAccess(connections, state) } },
      });
    });

    await page.goto('/');
    await page.getByRole('button', { name: /Standalone.*Verify shop releases/ }).click();
    const drawer = page.getByRole('dialog', { name: 'Assignment details' });
    await drawer.getByRole('tab', { name: 'Git & deployments' }).click();
    const card = drawer.getByRole('region', { name: 'shop', exact: true });
    const button = (name: string | RegExp) => card.getByRole('button', { name });
    const choose = async (label: RegExp, option: string) => {
      await button(label).click();
      await page.getByRole('option', { name: option, exact: true }).click();
    };
    await button('Track remote').click();
    await choose(/Specific commit/, 'Pull request');
    await card.getByRole('textbox', { name: 'Pull request number' }).fill('284');
    await choose(/Production verification/, 'Azure DevOps Releases');
    await card.getByRole('textbox', { name: /Organization/i }).fill(location.organization);
    await card.getByRole('textbox', { name: /Project/i }).fill(location.project);
    await choose(/Azure DevOps account/, 'Studio North · org');
    await button('Load pipelines').click();
    await choose(/Release pipeline/, pipeline.name);
    await choose(/Build artifact/, '_Shop');
    await expect(button('Save and check')).toBeDisabled();
    await choose(/Production environment/, 'Production');
    const options = { action: 'azureReleaseOptions', ...location, azureAccount };
    expect(discovery).toEqual([options, { ...options, definitionId: pipeline.id }]);
    await card.locator('form').screenshot({ path: testInfo.outputPath('azure-release-setup.png') });
    await button('Save and check').click();
    await expect(card.getByRole('link', { name: 'PR #284 · Merged' })).toBeVisible();
    const request = { action: 'configure', taskId: task_id, id, reuseDeployment: true };
    expect(changes[0]).toEqual({
      ...request,
      azureAccount,
      config: { url, pr: 284, commit: null, branch: null, deployment },
    });
    const details = button('Deployment details');
    await expect(details).toHaveAttribute('aria-expanded', 'false');
    await expect(card.getByRole('link', { name: 'Build 20261215.1' })).toHaveCount(0);
    await details.click();
    await expect(
      card.getByText('Azure DevOps · Project account · Studio North · org'),
    ).toBeVisible();
    const environment = (name: string) => card.getByRole('region', { name, exact: true });
    const integration = environment('Integration');
    await expect(integration.getByText('Released', { exact: true })).toBeVisible();
    await expect(integration.getByRole('link', { name: 'Release-75' })).toHaveAttribute(
      'href',
      releaseUrl,
    );
    await expect(card.getByRole('link', { name: 'Build 20261215.1' })).toHaveAttribute(
      'href',
      buildUrl,
    );
    await expect(environment('Preproduction')).toContainText('Deploying');
    await expect(environment('Production')).toContainText('Outstanding');
    await expect(card.getByText('Live', { exact: true })).toHaveCount(0);
    await card.screenshot({ path: testInfo.outputPath('azure-release-pr.png') });

    await button(/^Edit$/).click();
    await expect(button(/Azure DevOps account/)).toHaveText('Studio North · org');
    await choose(/Pull request/, 'Branch snapshot');
    await card.getByRole('textbox', { name: /Branch/ }).fill(branch);
    await button('Save and check').click();
    await expect(card.getByText(/Branch · release\/summer · 8b19c74/)).toBeVisible();
    await expect(environment('Production')).toContainText('Released');
    await expect(card.getByText('Released', { exact: true })).toHaveCount(3);
    await expect(card.getByText('Live', { exact: true })).toHaveCount(0);
    expect(changes[1]).toEqual({
      ...request,
      config: { url, branch, commit: null, trackBranch: true, deployment },
    });
    await page.setViewportSize({ width: 360, height: 800 });
    expect(await drawer.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await card.screenshot({ path: testInfo.outputPath('azure-release-branch-mobile.png') });
    await button(/^Edit$/).click();
    await expect(card.getByText(/Pinned to 8b19c74/)).toBeVisible();
    await button('Use latest tip').click();
    await expect(card.getByText(/Saving pins the latest remote commit/)).toBeVisible();
    await button(/^Cancel$/).click();
    await drawer.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(card.getByRole('alert')).toContainText('Check release access.');
    await expect(card.getByText('Released', { exact: true })).toHaveCount(0);
    await expect(card.getByRole('link', { name: 'Release-75' })).toHaveCount(0);
  } finally {
    tracker.close();
  }
});

test('manage projects without losing session or assignment history', async ({ page }, testInfo) => {
  const db = openTracker(process.env.ACC_TEST_DIR!);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const manage = button('Manage projects');
  const menu = async (project: string, action: string) => {
    await button('Project actions for ' + project).click();
    await page.getByRole('menuitem', { name: action, exact: true }).click();
  };
  const nav = page.getByRole('navigation', { name: 'Projects' });
  const field = page.getByRole('textbox', { name: 'Project name' });
  const select = async (label: RegExp, option: string) => {
    await page.getByRole('button', { name: label }).click();
    await page.getByRole('option', { name: option, exact: true }).click();
  };
  const assignExample = /Assign \/example\/src/;
  const exampleFolder = page.getByRole('button', { name: assignExample });
  const anotherFolder = page.getByRole('button', { name: /Assign \/another\/src/ });
  const session = (cwd?: string) => {
    const sessionId = randomUUID();
    db.recordHook({
      id: randomUUID(),
      sessionId,
      cwd,
      event: 'SessionStart',
      at: Date.now(),
    });
    return 'Codex · ' + sessionId.slice(-6);
  };
  try {
    db.callTool('register_task', { title: 'Original assignment', project: 'studio-tools' });
    const withoutPath = session();
    const memories = session('/example/memories');
    const exampleAgent = session('/example/src');
    const anotherAgent = session('/another/src');
    await page.goto('/');
    await expect(button('studio-tools')).toBeVisible();
    await expect(nav.getByText('memories')).toHaveCount(0);
    await expect(nav.getByText('src')).toHaveCount(0);
    await manage.click();
    await expect(page.getByRole('heading', { name: 'Manage projects' })).toBeVisible();
    const folders = page.getByRole('region', { name: 'Session folders' });
    await expect(folders.getByText('Local', { exact: true })).toHaveCount(0);
    await expect(folders.getByText('/example/memories')).toBeVisible();
    await button('New project').click();
    await field.fill('Studio');
    await field.press('Enter');
    await expect(button('Hide Studio')).toBeVisible();
    await select(assignExample, 'studio-tools');
    await expect(exampleFolder).toHaveText('studio-tools');
    await expect(nav.getByRole('button', { name: 'studio-tools' })).toBeVisible();
    await expect(nav.getByRole('listitem')).toHaveCount(0);
    await expect(nav).not.toContainText('src');
    await expect(anotherFolder).toHaveText('Unassigned');
    await menu('studio-tools', 'Rename');
    await field.fill('Studio tools');
    await button('Save changes').click();
    await expect(button('Studio tools')).toBeVisible();
    await menu('Studio tools', 'Merge into…');
    await expect(button('Merge projects')).toBeDisabled();
    await select(/Merge into/, 'Studio');
    await page.getByRole('dialog').screenshot({ path: testInfo.outputPath('merge-projects.png') });
    await button('Merge projects').click();
    await expect(button('Studio tools')).toHaveCount(0);
    await expect(exampleFolder).toHaveText('Studio');
    await expect(anotherFolder).toHaveText('Unassigned');
    await page.screenshot({ path: testInfo.outputPath('projects.png'), fullPage: true });
    await button('Project actions for Studio').click();
    await expect(page.getByRole('menuitem', { name: 'Delete…' })).toBeDisabled();
    await page.keyboard.press('Escape');
    const showHidden = button('Show hidden folders (1)');
    await button('Hide folder /example/src').click();
    await expect(showHidden).toHaveAttribute('aria-expanded', 'false');
    await expect(folders.getByText('/example/src', { exact: true })).toHaveCount(0);
    await expect(anotherFolder).toHaveText('Unassigned');
    await button('Hide Studio').click();
    await expect(nav.getByText('Studio')).toHaveCount(0);
    await page.reload();
    await expect(manage).toBeVisible();
    await expect(nav.getByText('Studio')).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: /Standalone.*Studio.*Original assignment/ }),
    ).toBeVisible();
    await manage.click();
    await button('Show Studio').click();
    await expect(button('Studio')).toBeVisible();
    await expect(showHidden).toBeVisible();
    await expect(exampleFolder).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('projects-hidden.png'), fullPage: true });
    await button('Studio').click();
    db.callTool('register_task', { title: 'Future assignment', project: 'studio-tools' });
    await expect(
      page.getByRole('button', { name: /Standalone.*Studio.*Future assignment/ }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: /Standalone.*Studio.*Original assignment/ }),
    ).toBeVisible();
    await button('Agents').click();
    const grid = page.getByRole('grid', { name: 'Agent sessions' });
    await expect(grid.getByText(exampleAgent)).toBeVisible();
    await expect(grid.getByText(anotherAgent)).toHaveCount(0);
    await expect(grid.getByText(memories)).toHaveCount(0);
    // A folder match must not hide an agent's real assignment in a different project.
    const linked = db.callTool('register_task', { title: 'Linked elsewhere', project: 'Library' });
    db.recordHook({
      id: randomUUID(),
      sessionId: randomUUID(),
      cwd: '/example/src',
      event: 'PostToolUse',
      receipt: linked.receipt,
      at: Date.now(),
    });
    await expect(grid.getByRole('button', { name: 'Linked elsewhere' })).toBeVisible();
    await expect(grid.getByText(exampleAgent)).toBeVisible();
    await expect(grid.getByText(anotherAgent)).toHaveCount(0);
    await button('Studio').click();
    await expect(grid.getByText(anotherAgent)).toBeVisible();
    await expect(grid.getByText(memories)).toBeVisible();
    await expect(grid.getByText(withoutPath)).toBeVisible();
    await button('Use dark mode').click();
    await page.setViewportSize({ width: 390, height: 844 });
    await button('Open navigation').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Manage projects' }).click();
    await expect(page.getByRole('heading', { name: 'Manage projects' })).toBeVisible();
    await showHidden.click();
    await expect(button('Collapse hidden folders (1)')).toHaveAttribute('aria-expanded', 'true');
    const restore = button('Restore folder /example/src');
    await expect(restore).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath('projects-restore-mobile.png'),
      fullPage: true,
    });
    await restore.click();
    await expect(exampleFolder).toHaveText('Studio');
    await expect(restore).toHaveCount(0);
    await expect(folders.getByRole('button', { name: /hidden folders/i })).toHaveCount(0);
    await expect(anotherFolder).toHaveText('Unassigned');
    await button('Open navigation').click();
    const mobileProjects = page.getByRole('dialog').getByRole('navigation', { name: 'Projects' });
    await expect(mobileProjects.getByRole('button', { name: 'Studio' })).toBeVisible();
    await expect(mobileProjects).not.toContainText('src');
    await page.keyboard.press('Escape');
    await expect(mobileProjects).toBeHidden();
    await page.screenshot({
      path: testInfo.outputPath('projects-dark-mobile.png'),
      fullPage: true,
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await select(assignExample, 'Unassigned');
    await expect(exampleFolder).toHaveText('Unassigned');
    await button('New project').click();
    await field.fill('Test empty');
    await button('Create project').click();
    await menu('Test empty', 'Delete…');
    await expect(button('Cancel')).toBeFocused();
    await button('Delete project').click();
    await expect(button('Hide Test empty')).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    db.close();
  }
});
