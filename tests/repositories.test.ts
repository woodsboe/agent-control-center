import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { openTracker, type Tracker } from '../packages/tracker';
import type { GitInfo } from '../src/domain/git';

let dir: string;
let tracker: Tracker;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'acc-links-'));
  tracker = openTracker(dir);
});
afterEach(() => {
  tracker.close();
  rmSync(dir, { recursive: true, force: true });
});

const checkout: GitInfo = {
  path: '/private/frontend/store',
  mainPath: '/private/frontend/store',
  repository: 'store',
  branch: 'feature/private-branch',
  commit: 'a'.repeat(40),
  changed: 1,
  upstream: 'origin/feature/private-branch',
  ahead: 1,
  behind: 0,
  linked: false,
};

it('upgrades an existing tracker and links several checkouts to an imported issue without starting a run', () => {
  const { assignment } = tracker.importJiraIssue('https://example.atlassian.net', {
    key: 'APP-1',
    summary: 'Checkout',
    project: 'App',
    status: 'Open',
    priority: 'High',
    url: 'https://example.atlassian.net/browse/APP-1',
    updatedAt: Date.now(),
  });
  tracker.completeAssignment(assignment.id, assignment.updatedAt);
  tracker.close();
  // Recreate the previous schema in this test's temporary database.
  const db = new Database(join(dir, 'tracker.sqlite3'));
  db.exec(
    'ALTER TABLE agent_sessions DROP COLUMN cwd; DROP TABLE provider_project_accounts; DROP TABLE github_project_accounts; DROP TABLE assignment_remotes; DROP TABLE assignment_repositories; PRAGMA user_version=3;',
  );
  db.close();
  tracker = openTracker(dir);
  const id = assignment.id;
  expect(tracker.hasAssignment(id)).toBe(true);
  const main = tracker.linkRepository(id, checkout, ' Frontend ')!;
  const worktree = tracker.linkRepository(id, {
    ...checkout,
    path: '/private/test',
    linked: true,
  })!;
  const backend = tracker.linkRepository(
    id,
    {
      ...checkout,
      path: '/private/backend/store',
      mainPath: '/private/backend/store',
    },
    'Backend',
  )!;
  tracker.close();
  tracker = openTracker(dir);
  expect(main.role).toBe('Frontend');
  expect(tracker.repositories(id)).toEqual([main, worktree, backend]);
  const snapshot = tracker.snapshot();
  const reimported = tracker.importJiraIssue('https://example.atlassian.net', assignment.jira!);
  expect(reimported.assignment).toEqual(snapshot.assignments[0]);
  expect(snapshot).toMatchObject({
    assignments: [{ id, completedAt: expect.any(Number), git: { repositories: 2, worktrees: 1 } }],
    runs: [],
  });
  const details = tracker.callTool('get_task', { task_id: id });
  expect(details).toMatchObject({ task: { git: { repositories: 2, worktrees: 1 } } });
  expect(JSON.stringify([snapshot, details, tracker.callTool('list_tasks', {})])).not.toMatch(
    /private|Frontend|Backend|a{40}/,
  );
});

it('shares a GitHub account by main folder across assignments, worktrees, restarts and relinking', () => {
  const task = tracker.callTool('register_task', { title: 'Main' }).task_id;
  const other = tracker.callTool('register_task', { title: 'Worktree' }).task_id;
  const main = tracker.linkRepository(task, checkout)!;
  const worktree = tracker.linkRepository(other, {
    ...checkout,
    path: '/private/wt',
    linked: true,
  })!;
  const clone = tracker.linkRepository(other, {
    ...checkout,
    path: '/private/second/store',
    mainPath: '/private/second/store',
  })!;
  const config = {
    url: 'https://github.com/company/store',
    branch: null,
    commit: checkout.commit,
    deployment: { provider: 'none' as const },
  };
  const previous = tracker.configureRemote(worktree.id, config);
  const independent = tracker.configureRemote(clone.id, config);
  // Simulate upgrading an existing database with active tracking.
  tracker.close();
  const before = new Database(join(dir, 'tracker.sqlite3'));
  before.exec(
    'ALTER TABLE agent_sessions DROP COLUMN cwd; DROP TABLE provider_project_accounts; DROP TABLE github_project_accounts; PRAGMA user_version=5;',
  );
  before.close();
  tracker = openTracker(dir);
  expect(tracker.githubAccount(worktree.id)).toBeUndefined();
  expect(tracker.remoteMappings(other)).toHaveLength(2);
  const account = { owner: 'team' };
  tracker.configureRemote(main.id, config, account);
  expect(tracker.githubAccount(worktree.id)).toEqual(account);
  expect(tracker.githubAccount(clone.id)).toBeUndefined();
  expect(tracker.saveRemote(previous, previous.state)).toBe(false);
  expect(tracker.saveRemote(independent, independent.state)).toBe(true);
  tracker.configureRemote(worktree.id, config);
  expect(tracker.githubAccount(main.id)).toEqual(account);
  tracker.removeRemote(main.id);
  tracker.unlinkRepository(task, main.id);
  tracker.unlinkRepository(other, worktree.id);
  tracker.close();
  tracker = openTracker(dir);
  const relinked = tracker.linkRepository(task, checkout)!;
  expect(tracker.githubAccount(relinked.id)).toEqual(account);
  tracker.configureRemote(relinked.id, config, { owner: null });
  expect(tracker.githubAccount(relinked.id)).toEqual({ owner: null });
  tracker.configureRemote(relinked.id, config, null);
  expect(tracker.githubAccount(relinked.id)).toBeUndefined();
});

it('preserves GitHub preferences on upgrade and saves each provider independently per project folder', () => {
  const taskId = tracker.callTool('register_task', { title: 'Release' }).task_id;
  const other = tracker.callTool('register_task', { title: 'Hotfix' }).task_id;
  const main = tracker.linkRepository(taskId, checkout)!;
  const worktree = tracker.linkRepository(other, {
    ...checkout,
    path: '/private/wt',
    linked: true,
  })!;
  const clone = tracker.linkRepository(taskId, {
    ...checkout,
    path: '/other',
    mainPath: '/other',
  })!;
  const config = {
    url: 'https://github.com/company/store',
    branch: null,
    commit: checkout.commit,
    deployment: { provider: 'none' as const },
  };
  tracker.configureRemote(main.id, config, { owner: 'github' });
  const previous = tracker.configureRemote(worktree.id, config);
  const independent = tracker.configureRemote(clone.id, config, { owner: null });
  tracker.close();
  const before = new Database(join(dir, 'tracker.sqlite3'));
  before.exec(
    'ALTER TABLE agent_sessions DROP COLUMN cwd; DROP TABLE provider_project_accounts; PRAGMA user_version=6;',
  );
  before.close();
  tracker = openTracker(dir);
  expect(tracker.providerAccounts(main.id)).toEqual({});
  const azureConfig = {
    ...config,
    url: 'https://dev.azure.com/org/shop/_git/web',
    deployment: { provider: 'vercel' as const, domain: 'shop.example.com', projectId: 'prj_shop' },
  };
  const azure = { owner: 'studio' };
  const vercel = { owner: null };
  tracker.configureRemote(main.id, azureConfig, undefined, { azure, vercel });
  expect(tracker.githubAccount(main.id)).toEqual({ owner: 'github' });
  expect(tracker.githubAccount(clone.id)).toEqual({ owner: null });
  expect(tracker.providerAccounts(worktree.id)).toEqual({ azure, vercel });
  expect(tracker.providerAccounts(clone.id)).toEqual({});
  expect(tracker.saveRemote(previous, previous.state)).toBe(false);
  expect(tracker.saveRemote(independent, independent.state)).toBe(true);
  tracker.removeRemote(main.id);
  tracker.unlinkRepository(taskId, main.id);
  tracker.unlinkRepository(other, worktree.id);
  tracker.close();
  tracker = openTracker(dir);
  const relinked = tracker.linkRepository(taskId, checkout)!;
  expect(tracker.providerAccounts(relinked.id)).toEqual({ azure, vercel });
  tracker.configureRemote(relinked.id, azureConfig, undefined, { azure: null });
  expect(tracker.providerAccounts(relinked.id)).toEqual({ vercel });
  tracker.configureRemote(relinked.id, azureConfig, undefined, { vercel: { owner: 'team_A' } });
  expect(tracker.providerAccounts(relinked.id)).toEqual({ vercel: { owner: 'team_A' } });
});

it('deduplicates within one assignment and preserves its starting revision through branch changes', () => {
  const { task_id } = tracker.callTool('register_task', { title: 'Update' });
  const other = tracker.callTool('register_task', { title: 'Other' });
  const first = tracker.linkRepository(task_id, checkout, 'Frontend')!;
  const second = tracker.linkRepository(other.task_id, checkout)!;
  expect(first.id).not.toBe(second.id);
  const before = tracker.snapshot();
  const detached = { ...checkout, branch: null, commit: 'b'.repeat(40), changed: 0 };
  const relinked = tracker.linkRepository(task_id, detached)!;
  expect(relinked).toMatchObject({
    id: first.id,
    role: 'Frontend',
    originalBranch: checkout.branch,
    originalCommit: checkout.commit,
    branch: null,
    commit: detached.commit,
    changed: 0,
  });
  expect(tracker.repositories(task_id)).toEqual([relinked]);
  const updated = tracker.refreshRepository(
    first.id,
    { ...detached, branch: 'main' },
    relinked.checkedAt,
  );
  expect(updated).toMatchObject({ branch: 'main', originalBranch: checkout.branch });
  expect(tracker.refreshRepository(first.id, checkout, relinked.checkedAt)).toBeUndefined();
  expect(tracker.snapshot()).toEqual(before);
  expect(tracker.unlinkRepository(other.task_id, first.id)).toBe(false);
  expect(tracker.repository(first.id)).toEqual(updated);
  expect(tracker.unlinkRepository(task_id, first.id)).toBe(true);
  expect(tracker.unlinkRepository(task_id, first.id)).toBe(false);
  expect(tracker.repository(first.id)).toBeUndefined();
  expect(tracker.refreshRepository(first.id, checkout)).toBeUndefined();
  expect(tracker.repository(second.id)).toEqual(second);
  expect(tracker.snapshot().assignments.find((task) => task.id === task_id)?.git).toBeUndefined();
});

it('rejects unknown owners, mismatched checkouts, invalid roles and unverified MCP input atomically', async () => {
  const { task_id, run_id } = tracker.callTool('register_task', { title: 'Update' });
  const original = tracker.linkRepository(task_id, checkout)!;
  const before = tracker.snapshot();
  const replaced = { ...checkout, mainPath: '/private/replacement' };
  expect(tracker.linkRepository(randomUUID(), checkout)).toBeUndefined();
  expect(tracker.linkRepository(task_id, replaced)).toBeUndefined();
  expect(tracker.refreshRepository(original.id, replaced)).toBeUndefined();
  expect(() => tracker.linkRepository(task_id, checkout, 'Bad\nrole')).toThrow();
  await expect(
    tracker.callTool('link_repository', { run_id: randomUUID(), path: dir }),
  ).rejects.toThrow('Unknown run_id');
  await expect(tracker.callTool('link_repository', { run_id, ...checkout })).rejects.toThrow();
  await expect(tracker.callTool('link_repository', { run_id, path: 'relative' })).rejects.toThrow();
  expect(tracker.repositories(task_id)).toEqual([original]);
  expect(tracker.snapshot()).toEqual(before);
});
