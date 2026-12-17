import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { recoverFolders } from '../packages/codex-hooks/recover-folders';
import { openTracker, type Tracker } from '../packages/tracker';
import { POST } from '../src/app/api/projects/route';
import { example } from '../src/design/example';
import { applyProjectAction, folderLabel, projectCatalog } from '../src/domain/projects';
import { collect } from '../src/domain/view';

it('derives projects from displayed assignments and keeps session-only names out of the list', () => {
  const data = example();
  data.assignments[0].project = 'MON';
  data.sessions = ['memories', 'memories', 'src', 'Montana'].map((project, i) => ({
    ...data.sessions[i],
    project,
    state: 'ended',
  }));
  const { projects, folders } = projectCatalog(data);
  expect(projects.map((p) => [p.name, p.assignments])).toEqual([
    ['Montana', 3],
    ['Personal', 2],
    ['Verdo', 2],
  ]);
  expect(folders).toEqual([
    { name: 'memories', sessions: 2, project: null },
    { name: 'Montana', sessions: 1, project: null },
    { name: 'src', sessions: 1, project: null },
  ]);
});

it('routes former names through merges, case changes and renaming back, without changing Jira', () => {
  const data = example();
  const issue = structuredClone(data.assignments[0].jira);
  data.projectSettings = applyProjectAction(data, {
    type: 'rename',
    name: 'Montana',
    to: 'montana',
  });
  const original = data.projectSettings;
  data.projectSettings = applyProjectAction(data, {
    type: 'visibility',
    name: 'Verdo',
    hidden: true,
  });
  data.projectSettings = applyProjectAction(data, { type: 'merge', name: 'montana', to: 'Verdo' });
  expect(original.projects[0]).toMatchObject({ name: 'montana', aliases: ['Montana'] });
  expect(projectCatalog(data).projects).toMatchObject([
    { name: 'Personal', assignments: 2 },
    { name: 'Verdo', hidden: true, assignments: 5 },
  ]);
  expect(collect(data)[0].project).toBe('Verdo');
  data.projectSettings = applyProjectAction(data, { type: 'rename', name: 'Verdo', to: 'Montana' });
  expect(data.projectSettings.projects[0].aliases).toEqual(['montana', 'Verdo']);
  expect(collect(data).filter((task) => task.project === 'Montana')).toHaveLength(5);
  expect(data.assignments[0].jira).toEqual(issue);
  for (const name of ['Montana', ' Verdo ', 'montana'])
    expect(() => applyProjectAction(data, { type: 'create', name })).toThrow(
      'This name is already in use. Choose another name.',
    );
  expect(() => applyProjectAction(data, { type: 'rename', name: 'Personal', to: 'Verdo' })).toThrow(
    /already in use/,
  );
  expect(() => applyProjectAction(data, { type: 'merge', name: 'Montana', to: 'Montana' })).toThrow(
    /different project/,
  );
});

describe('local project management', () => {
  const host = '127.0.0.1:4120';
  const origin = 'http://' + host;
  function post(input: unknown, extra: Record<string, string> = {}) {
    return POST(
      new Request(origin + '/api/projects', {
        method: 'POST',
        headers: { host, origin, 'content-type': 'application/json', ...extra },
        body: JSON.stringify(input),
      }),
    );
  }
  let directory: string;
  let db: Tracker;
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'acc-projects-'));
    vi.stubEnv('ACC_DATA_DIR', directory);
    db = openTracker(directory);
  });
  afterEach(() => {
    db.close();
    vi.unstubAllEnvs();
    rmSync(directory, { recursive: true, force: true });
  });

  it('rejects foreign writes, unknown commands, malformed names and noncanonical paths', async () => {
    const request = { revision: 0, action: { type: 'create', name: 'Studio' } };
    expect((await post(request, { origin: 'https://other.example' })).status).toBe(403);
    expect((await post(request, { origin: '' })).status).toBe(403);
    expect((await post(request, { 'content-type': 'text/plain' })).status).toBe(415);
    for (const action of [
      { type: 'create', name: ' ' },
      { type: 'create', name: 'Example\nTitle' },
      { type: 'create', name: 'x'.repeat(241) },
      { type: 'create', name: 'Studio', folders: ['src'] },
      { type: 'assign', folder: 'src', project: 'Studio' },
      { type: 'assign', folder: '/a/../src', project: 'Studio' },
      { type: 'assign', folder: '/a/src/', project: 'Studio' },
      { type: 'assign', folder: '/a//src', project: 'Studio' },
      { type: 'assign', folder: '/a/./src', project: 'Studio' },
      { type: 'assign', folder: '/a/\u0000src', project: 'Studio' },
      { type: 'assign', folder: '..', project: null },
      { type: 'visibility', name: 'Studio', hidden: 'yes' },
      { type: 'remove' },
    ])
      expect((await post({ action, revision: 0 })).status).toBe(400);
    expect((await post({ action: request.action })).status).toBe(400);
    expect(db.snapshot().projectSettings).toBeUndefined();
  });

  it('persists aliases and explicit folder rules across tracker restarts and future hooks', async () => {
    db.callTool('register_task', { title: 'Review', project: 'Studio' });
    const first = await post({ revision: 0, action: { type: 'create', name: ' Main ' } });
    expect(first.headers.get('cache-control')).toBe('private, no-store');
    expect(await first.json()).toEqual({ projectSettings: db.snapshot().projectSettings });
    const assign = await post({
      revision: 1,
      action: { type: 'assign', project: 'Studio', folder: '/path/src' },
    });
    expect(assign.status).toBe(200);
    db.updateProjects(2, { type: 'assign', project: 'Main', folder: '/path/docs' });
    expect(projectCatalog(db.snapshot()).folders[1]).toEqual({
      name: '/path/src',
      project: 'Studio',
      sessions: 0,
    });
    const before = db.snapshot();
    const merge = await post({
      revision: 3,
      action: { type: 'merge', name: 'Studio', to: 'Main' },
    });
    expect(merge.status).toBe(200);
    db.close();
    db = openTracker(directory);
    expect(db.snapshot()).toEqual({
      ...before,
      projectSettings: {
        revision: 4,
        projects: [
          {
            name: 'Main',
            hidden: false,
            aliases: ['Studio'],
            folders: ['/path/docs', '/path/src'],
          },
        ],
      },
    });
    db.callTool('register_task', { title: 'New task', project: 'Studio' });
    for (const id of ['src', 'SRC', 'Studio'])
      db.recordHook({
        event: 'SessionStart',
        id,
        sessionId: id,
        at: Date.now(),
        cwd: '/path/' + id,
      });
    const snapshot = db.snapshot();
    expect(collect(snapshot).map((task) => task.project)).toEqual(['Main', 'Main']);
    const catalog = projectCatalog(snapshot);
    expect(catalog.projects).toMatchObject([{ name: 'Main', assignments: 2 }]);
    expect(catalog.folders).toContainEqual({ name: '/path/src', sessions: 1, project: 'Main' });
    expect(catalog.folders).toContainEqual({ name: '/path/SRC', sessions: 1, project: null });
    expect(catalog.folders).toContainEqual({ name: '/path/Studio', sessions: 1, project: null });
  });

  it('recovers missing paths only by exact Codex ID and matching label, including subagents', () => {
    vi.stubEnv('CODEX_HOME', directory);
    const codex = new Database(join(directory, 'state_5.sqlite'));
    codex.exec(`CREATE TABLE threads(id TEXT PRIMARY KEY, cwd TEXT);
      INSERT INTO threads VALUES ('first','/work/shop/src'),('child','/work/other/src'),('changed','/work/docs'),('current','/work/old/src');`);
    codex.close();
    for (const id of ['first', 'changed', 'unknown', 'current']) {
      db.recordHook({ id, sessionId: id, cwd: '/work/current/src', event: 'SessionStart', at: 10 });
    }
    db.recordHook({
      id: 'child',
      sessionId: 'first',
      agentId: 'child',
      cwd: '/work/current/src',
      event: 'SubagentStart',
      at: 11,
    });
    const old = new Database(join(directory, 'tracker.sqlite3'));
    old.exec("UPDATE agent_sessions SET cwd = NULL WHERE id != 'current'");
    old.close();
    const before = db.snapshot();
    expect(recoverFolders(true)).toBe(2);
    expect(db.snapshot()).toEqual(before);
    expect(recoverFolders(false)).toBe(2);
    expect(recoverFolders(false)).toBe(0);
    const after = db.snapshot();
    expect(after.events).toEqual(before.events);
    expect(Object.fromEntries(after.sessions.map((s) => [s.id, s.cwd]))).toEqual({
      first: '/work/shop/src',
      'first:child': '/work/other/src',
      current: '/work/current/src',
      unknown: undefined,
      changed: undefined,
    });
  });
  it('rechecks deletion under the write lock and rejects edits from a stale tab', async () => {
    db.updateProjects(0, { type: 'create', name: 'A' });
    db.updateProjects(1, { type: 'create', name: 'B' });
    db.updateProjects(2, { type: 'assign', folder: '/path/src', project: 'A' });
    const remove = (name: string, revision: number) =>
      post({ revision, action: { type: 'delete', name } });
    expect((await remove('B', 1)).status).toBe(409);
    expect((await remove('A', 3)).status).toBe(409);
    db.updateProjects(3, { type: 'assign', folder: '/path/src', project: 'B' });
    expect((await remove('A', 4)).status).toBe(200);
    db.updateProjects(5, { type: 'assign', folder: '/path/src', project: null });
    expect(projectCatalog(db.snapshot()).folders).toEqual([]);
    db.callTool('register_task', { title: 'Urgent', project: 'B' });
    const before = db.snapshot();
    expect((await remove('B', 6)).status).toBe(409);
    expect((await remove('A', 6)).status).toBe(404);
    expect(db.snapshot()).toEqual(before);
  });
});

it('keeps duplicate folder names distinct and never expands a legacy rule to all matching paths', () => {
  const data = example();
  data.projectSettings = {
    revision: 2,
    projects: [{ name: 'Montana', hidden: false, aliases: [], folders: ['src'] }],
  };
  const paths = ['/a/shop/src', '/b/shop/src', '/c/src', '/a/shop/src/other'];
  data.sessions = [...paths, undefined].map((cwd, index) => ({
    ...data.sessions[index],
    cwd,
    project: cwd?.split('/').pop() ?? 'src',
  }));
  expect(paths.map((path) => folderLabel(path, paths))).toEqual([
    'a/shop/src',
    'b/shop/src',
    'c/src',
    'other',
  ]);
  expect(projectCatalog(data).folders.filter((f) => f.project)).toEqual([
    { name: 'src', sessions: 1, project: 'Montana' },
  ]);
  const assign = (folder: string, project: string | null) => {
    data.projectSettings = applyProjectAction(data, { type: 'assign', folder, project });
  };
  expect(() => assign('src', 'Personal')).toThrow('absolute folder path');
  assign(paths[0], 'Personal');
  assign(paths[1], 'Montana');
  assign('src', null);
  const folders = projectCatalog(data).folders;
  expect(folders.filter((f) => f.project)).toEqual([
    { name: paths[0], sessions: 1, project: 'Personal' },
    { name: paths[1], sessions: 1, project: 'Montana' },
  ]);
  expect(folders.find((f) => f.name === 'src')?.project).toBeNull();
});
