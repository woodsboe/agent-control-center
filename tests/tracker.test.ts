import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openTracker, type HookEvent, type Tracker } from '../packages/tracker';

let dir: string;
let tracker: Tracker;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'acc-tracker-'));
  vi.stubEnv('ACC_DATA_DIR', dir);
  tracker = openTracker();
});
afterEach(() => {
  tracker.close();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

function hook(event: string, extra: Partial<HookEvent> = {}) {
  tracker.recordHook({ id: randomUUID(), sessionId: 'root', at: Date.now(), event, ...extra });
}

it('migrates once, survives restart and records independent runs from parallel processes', async () => {
  tracker.close();
  const command = `
    const tracker = require('./packages/tracker').openTracker()
    const { run_id } = tracker.callTool('register_task', {title:'Project', jira_key:'app-123'})
    tracker.callTool('update_progress', {run_id, summary:process.argv[1]})
    tracker.close()
  `;
  await Promise.all(
    ['Design', 'Tests'].map((label) =>
      promisify(execFile)(process.execPath, ['--import', 'tsx', '-e', command, label], {
        env: { ...process.env, ACC_DATA_DIR: dir },
      }),
    ),
  );
  tracker = openTracker();
  const db = new Database(join(dir, 'tracker.sqlite3'), { readonly: true });
  try {
    expect(db.pragma('user_version', { simple: true })).toBe(8);
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(db.pragma('foreign_key_check')).toEqual([]);
  } finally {
    db.close();
  }
  const { assignments, runs } = tracker.snapshot();
  expect(assignments).toHaveLength(1);
  expect(assignments[0].jiraKey).toBe('APP-123');
  expect(runs.map((run) => run.summary).sort()).toEqual(['Design', 'Tests']);
  expect(new Set(runs.map((run) => run.taskId))).toEqual(new Set([assignments[0].id]));
}, 15000);

it('keeps exact session directories distinct from compact project labels', () => {
  const at = Date.now();
  const child = { agentId: 'child', turnId: 'one' };
  hook('SubagentStart', { ...child, at, cwd: '/client/one/src/' });
  const session = (id: string) => tracker.snapshot().sessions.find((s) => s.id === id);
  expect(session('root')?.cwd).toBeUndefined();
  expect(session('root:child')).toMatchObject({ project: 'src', cwd: '/client/one/src' });
  hook('UserPromptSubmit', { at: at + 1, cwd: '/client/two/src', turnId: 'two' });
  hook('Stop', { ...child, at: at + 2 });
  hook('PostToolUse', { ...child, at: at + 3, cwd: '/late/src' });
  hook('PreToolUse', { at, turnId: 'two', cwd: '/old/src' });
  expect(session('root:child')?.cwd).toBe('/client/one/src');
  expect(session('root')).toMatchObject({ project: 'src', cwd: '/client/two/src' });
  const folder = 'x'.repeat(140);
  hook('PreToolUse', { turnId: 'two', at: at + 4, cwd: '/client/./' + folder });
  expect(session('root')).toMatchObject({
    project: folder.slice(0, 128),
    cwd: '/client/' + folder,
  });
  expect(JSON.stringify(tracker.history())).not.toContain('/client');
});

it('binds only the matching run, including delayed receipts for a child session', () => {
  const task = tracker.callTool('register_task', { title: 'Review' });
  const other = tracker.callTool('register_task', { title: 'Review', task_id: task.task_id });
  const child = { agentId: 'child', agentType: 'reviewer', turnId: 'one' };
  hook('SubagentStart', child);
  expect(tracker.snapshot().runs.every((run) => !run.sessionId)).toBe(true);
  hook('SubagentStop', child);
  hook('PostToolUse', { ...child, receipt: task.receipt, id: 'delivery' });
  hook('PostToolUse', { ...child, receipt: task.receipt, id: 'delivery' });
  hook('PostToolUse', { receipt: task.receipt });
  hook('PostToolUse', { receipt: other.receipt });
  const data = tracker.snapshot();
  expect(data.sessions.find((s) => s.parentId)).toMatchObject({
    id: 'root:child',
    threadId: 'root',
    parentId: 'root',
    state: 'idle',
    name: 'reviewer',
  });
  expect(data.runs.find((r) => r.id === task.run_id)?.sessionId).toBe('root:child');
  expect(data.runs.find((r) => r.id === other.run_id)?.sessionId).toBe('root');
  expect(data.events.filter((event) => event.sessionId === 'root:child')).toHaveLength(4);
  expect(JSON.stringify(data)).not.toContain(task.receipt);
});

it('keeps sibling states and permission requests isolated through delayed hook batches', () => {
  const now = Date.now();
  const one = { agentId: 'one', turnId: 'old' };
  const two = { agentId: 'two', turnId: 'sibling' };
  const resumed = { ...one, turnId: 'new' };
  const task = tracker.callTool('register_task', { title: 'Review layout' });
  hook('UserPromptSubmit', { turnId: 'root-turn' });
  hook('SubagentStart', one);
  hook('PermissionRequest', two);
  hook('SubagentStart', resumed);
  hook('SubagentStop', one);
  hook('SubagentStart', { ...two, at: now - 10 });
  hook('PostToolUse', { ...two, at: now - 10, receipt: task.receipt });
  const data = tracker.snapshot();
  expect(data.sessions.find((s) => s.id === 'root')?.state).toBe('running');
  expect(data.sessions.find((s) => s.id === 'root:one')?.state).toBe('running');
  expect(data.sessions.find((s) => s.id === 'root:two')?.state).toBe('waiting');
  expect(data.attention).toMatchObject([{ sessionId: 'root:two', kind: 'permission' }]);
  expect(data.runs).toMatchObject([{ sessionId: 'root:two' }]);
});

it('binds delayed receipts without letting an old turn reclaim the session', () => {
  const task = tracker.callTool('register_task', { title: 'Review' });
  hook('UserPromptSubmit', { turnId: 'old' });
  hook('Stop', { turnId: 'old' });
  hook('UserPromptSubmit', { turnId: 'new' });
  hook('PostToolUse', { turnId: 'old', receipt: task.receipt });
  hook('Stop', { turnId: 'new' });
  hook('PermissionRequest', { turnId: 'old' });
  hook('UserPromptSubmit', { turnId: 'old' });
  expect(tracker.snapshot()).toMatchObject({
    runs: [{ sessionId: 'root' }],
    sessions: [{ state: 'idle' }],
    attention: [],
  });
});

it('clears a single unkeyed permission when the same turn resumes while the original command stays open', () => {
  const { receipt, run_id } = tracker.callTool('register_task', { title: 'Preview' });
  const turn = { turnId: 'current' };
  hook('PostToolUse', { ...turn, receipt });
  tracker.callTool('complete_task', { run_id, summary: 'Ready to review' });
  const at = Date.now();
  hook('PreToolUse', { ...turn, at, toolUseId: 'server' });
  hook('PermissionRequest', { ...turn, at: at + 1 });
  expect(tracker.snapshot().sessions[0].state).toBe('waiting');

  // A parallel call finishing, a sibling, or a late event is not evidence of resumption.
  hook('PostToolUse', { ...turn, at: at + 2, toolUseId: 'parallel' });
  hook('PreToolUse', { ...turn, at: at + 3, agentId: 'child' });
  hook('PreToolUse', { ...turn, at });
  hook('PreToolUse', { turnId: 'old', at: at + 4 });
  hook('PreToolUse', { at: at + 5 });
  expect(tracker.snapshot().sessions.find((s) => s.id === 'root')?.state).toBe('waiting');

  // A server can keep running for the rest of the turn, without a PostToolUse.
  hook('PreToolUse', { ...turn, at: at + 15000, toolUseId: 'inspect' });
  const data = tracker.snapshot();
  expect(data.sessions.find((s) => s.id === 'root')?.state).toBe('running');
  expect(data.attention).toMatchObject([{ kind: 'review', runId: run_id }]);
  expect(data.runs[0].stage).toBe('awaiting_approval');
  expect(data.events.some((e) => e.message === 'Permission requested in Codex')).toBe(true);
});

it('does not guess which of two overlapping tool starts requested permission', () => {
  const at = Date.now();
  const turnId = 'batch';
  hook('PreToolUse', { turnId, at, id: 'one' });
  hook('PreToolUse', { turnId, at: at + 1, id: 'two' });
  hook('PermissionRequest', { turnId, at: at + 2 });
  hook('PostToolUse', { turnId, at: at + 3, preToolHookId: 'two', toolUseId: 'second' });
  expect(tracker.snapshot()).toMatchObject({
    sessions: [{ state: 'waiting' }],
    attention: [{ kind: 'permission' }],
  });
});

it('leaves concurrent requests and explicit questions intact when a new tool starts', () => {
  const { receipt, run_id } = tracker.callTool('register_task', { title: 'Parallel tools' });
  const turnId = 'turn';
  const pending = () =>
    tracker
      .snapshot()
      .attention.map((a) => a.kind)
      .sort();
  hook('PostToolUse', { turnId, receipt });
  tracker.callTool('report_blocker', { run_id, kind: 'question', summary: 'Which view?' });
  hook('PermissionRequest', { turnId, toolUseId: 'keyed' });
  hook('PermissionRequest', { turnId });
  hook('PreToolUse', { turnId, toolUseId: 'unrelated', at: Date.now() + 1 });
  expect(pending()).toEqual(['permission', 'permission', 'question']);
  hook('PostToolUse', { turnId, toolUseId: 'keyed', at: Date.now() + 2 });
  hook('PermissionRequest', { turnId, at: Date.now() + 3 });
  hook('PreToolUse', { turnId, toolUseId: 'other', at: Date.now() + 4 });
  expect(pending()).toEqual(['permission', 'permission', 'question']);
});

it('keeps parallel permission requests visible until the matching tool finishes or the turn ends', () => {
  hook('PermissionRequest', { toolUseId: 'one' });
  hook('PermissionRequest', { toolUseId: 'two' });
  const { attention } = tracker.snapshot();
  expect(attention).toHaveLength(2);
  expect(attention[0]).not.toHaveProperty('toolUseId');
  hook('PostToolUse', { toolUseId: 'unrelated' });
  hook('PostToolUse');
  expect(tracker.snapshot().attention).toHaveLength(2);
  hook('PostToolUse', { toolUseId: 'two' });
  expect(tracker.snapshot()).toMatchObject({
    sessions: [{ state: 'waiting' }],
    attention: [{ kind: 'permission' }],
  });
  hook('PostToolUse', { toolUseId: 'one' });
  expect(tracker.snapshot()).toMatchObject({ sessions: [{ state: 'running' }], attention: [] });
  hook('PermissionRequest');
  hook('PostToolUse', { toolUseId: 'three' });
  expect(tracker.snapshot().attention).toHaveLength(1);
  hook('Stop');
  expect(tracker.snapshot().attention).toEqual([]);
});

it('deduplicates hooks and keeps execution independent from stage across late arrivals', () => {
  vi.useFakeTimers();
  const task = tracker.callTool('register_task', { title: 'Standalone' });
  tracker.callTool('update_stage', { run_id: task.run_id, stage: 'planning' });
  hook('PostToolUse', { receipt: task.receipt, id: 'same' });
  hook('PostToolUse', { receipt: task.receipt, id: 'same' });
  expect(tracker.snapshot().events).toHaveLength(3);
  vi.advanceTimersByTime(900_000);
  expect(tracker.snapshot().sessions[0].state).toBe('stale');
  hook('PermissionRequest');
  expect(tracker.snapshot().attention[0]).toMatchObject({
    kind: 'permission',
    taskId: task.task_id,
  });
  hook('Stop');
  hook('PreToolUse', { at: Date.now() - 1 });
  const data = tracker.snapshot();
  expect(data.attention).toEqual([]);
  expect(data.sessions[0].state).toBe('idle');
  expect(data.runs[0].stage).toBe('planning');
  hook('UserPromptSubmit');
  hook('Interrupt');
  expect(tracker.snapshot().sessions[0].state).toBe('interrupted');
  hook('SessionEnd');
  expect(tracker.snapshot().sessions[0].state).toBe('ended');
});

it('tracks blockers, checklist progress, submit and acceptance on a single run', () => {
  const { task_id, run_id, receipt } = tracker.callTool('register_task', { title: 'Check' });
  const { blocker_id } = tracker.callTool('report_blocker', {
    run_id,
    kind: 'question',
    summary: 'Which project?',
  });
  hook('PostToolUse', { receipt });
  expect(tracker.snapshot().attention[0]).toMatchObject({ sessionId: 'root', kind: 'question' });
  tracker.callTool('resolve_blocker', { run_id, blocker_id });
  tracker.callTool('update_progress', { run_id, checklist: { completed: 2, total: 3 } });
  tracker.callTool('update_progress', { run_id, summary: 'Tests pass' });
  expect(tracker.snapshot().runs[0].checklist).toEqual({ completed: 2, total: 3 });
  tracker.callTool('complete_task', { run_id, summary: 'Ready' });
  expect(tracker.snapshot().attention[0]).toMatchObject({ kind: 'review', sessionId: 'root' });
  tracker.callTool('complete_task', { run_id, summary: 'Done', confirmed: true });
  expect(tracker.callTool('get_task', { task_id })).toMatchObject({
    attention: [],
    runs: [{ stage: 'completed', summary: 'Done' }],
  });
});

it('completes linked and unassigned runs together while keeping Codex permissions and other work', () => {
  const { task_id, run_id, receipt } = tracker.callTool('register_task', { title: 'Review' });
  hook('PostToolUse', { receipt });
  tracker.callTool('complete_task', { run_id, summary: 'Ready' });
  tracker.callTool('add_deliverable', { run_id, label: 'Preview', url: 'http://localhost:4120' });
  hook('PermissionRequest', { toolUseId: 'pending' });
  const unlinked = tracker.callTool('register_task', { task_id, title: 'Second run' });
  const checklist = { completed: 1, total: 3 };
  tracker.callTool('update_progress', {
    run_id: unlinked.run_id,
    summary: 'Draft',
    checklist,
    current_activity: 'Editing',
    next_step: 'Verify',
  });
  for (const kind of ['question', 'blocker'])
    tracker.callTool('report_blocker', { run_id: unlinked.run_id, kind, summary: 'Waiting' });
  const other = tracker.callTool('register_task', { title: 'Independent' });
  tracker.callTool('complete_task', { run_id: other.run_id, summary: 'Another review' });
  const before = tracker.snapshot();
  const { updatedAt } = before.assignments.find((task) => task.id === task_id)!;
  tracker.completeAssignment(task_id, updatedAt);
  const after = tracker.snapshot();
  expect(after.runs.find((run) => run.id === run_id)).toMatchObject({
    stage: 'completed',
    summary: 'Ready',
  });
  expect(after.runs.find((run) => run.id === unlinked.run_id)).toMatchObject({
    stage: 'completed',
    summary: 'Draft',
    checklist,
    activity: undefined,
    nextStep: undefined,
    sessionId: undefined,
  });
  expect(after.attention).toEqual(
    before.attention.filter((item) => item.taskId === other.task_id || item.kind === 'permission'),
  );
  expect(after.sessions).toEqual(before.sessions);
  expect(after.deliverables).toEqual(before.deliverables);
  expect(after.events[0]).toMatchObject({ taskId: task_id, message: 'Marked assignment complete' });
  tracker.completeAssignment(task_id, updatedAt);
  expect(tracker.snapshot()).toEqual(after);

  tracker.callTool('complete_task', { run_id, summary: 'Late submission' });
  expect(tracker.snapshot().runs.find((run) => run.id === run_id)?.stage).toBe('completed');
  expect(tracker.snapshot().attention).toEqual(after.attention);
  tracker.callTool('update_stage', { run_id, stage: 'planning' });
  expect(tracker.snapshot().runs.find((run) => run.id === run_id)?.stage).toBe('planning');
  expect(tracker.completeAssignment(task_id, updatedAt)).toBe('conflict');
});

it('allows links to local previews while rejecting credentials and arbitrary IPs', () => {
  const { run_id } = tracker.callTool('register_task', { title: 'Preview' });
  const add = (url: string) =>
    tracker.callTool('add_deliverable', { run_id, label: 'Preview', url });
  add('http://127.0.0.1:6006/?path=/story/screens-workspace--dashboard');
  add('http://localhost:4120');
  expect(() => add('http://user:password@localhost')).toThrow();
  expect(() => add('http://192.0.2.1')).toThrow();
  expect(() => add('file:///etc/hosts')).toThrow();
  expect(tracker.snapshot().deliverables).toHaveLength(2);
});

it('rejects invalid input without recording partial writes', () => {
  const { run_id } = tracker.callTool('register_task', { title: 'Check' });
  const before = tracker.snapshot();
  expect(() => tracker.callTool('register_task', { title: 'Bad', jira_key: 'invalid' })).toThrow();
  expect(() =>
    tracker.callTool('update_progress', { run_id, checklist: { completed: 4, total: 3 } }),
  ).toThrow();
  expect(() => tracker.callTool('update_stage', { run_id, stage: 'completed' })).toThrow();
  expect(() =>
    tracker.callTool('add_deliverable', { run_id, label: 'Bad', url: 'javascript:alert()' }),
  ).toThrow();
  expect(() =>
    tracker.callTool('add_deliverable', { run_id, label: 'Bad', url: 'https://u:pw@test.com' }),
  ).toThrow();
  expect(() => tracker.callTool('register_task', { title: 'Bad', prompt: 'private' })).toThrow();
  expect(tracker.snapshot()).toEqual(before);
});

const site = 'https://one.atlassian.net';
const issue = {
  key: 'APP-1',
  summary: 'Jira title',
  status: 'Open',
  priority: 'High',
  project: 'Application',
  url: site + '/browse/APP-1',
  updatedAt: Date.now(),
};

it('keeps an unstarted issue complete across restarts and Jira sync until an agent joins', () => {
  const { assignment } = tracker.importJiraIssue(site, issue);
  tracker.completeAssignment(assignment.id, assignment.updatedAt);
  tracker.close();
  tracker = openTracker();
  tracker.importJiraIssue(site, issue);
  const completed = tracker.snapshot();
  expect(completed.assignments[0]).toMatchObject({ completedAt: expect.any(Number), jira: issue });
  expect(completed.runs).toEqual([]);
  tracker.completeAssignment(assignment.id, assignment.updatedAt);
  expect(tracker.snapshot()).toEqual(completed);
  tracker.callTool('register_task', { title: 'New work', jira_key: issue.key });
  expect(tracker.snapshot()).toMatchObject({
    assignments: [{ id: assignment.id, completedAt: null }],
    runs: [{ stage: 'registered' }],
  });
});

it('imports an issue once without creating a run and lets the first agent join it', () => {
  const { assignment, created } = tracker.importJiraIssue(site, issue);
  expect(created).toBe(true);
  expect(assignment).toMatchObject({
    title: 'APP-1',
    project: 'APP',
    jiraKey: 'APP-1',
    jira: issue,
  });
  tracker.close();
  tracker = openTracker();
  expect(tracker.pendingJiraKeys()).toEqual(['APP-1']);
  const refreshed = { ...issue, summary: 'Updated title' };
  const updated = { ...assignment, jira: refreshed };
  expect(tracker.importJiraIssue(site, refreshed)).toEqual({ assignment: updated, created: false });
  expect(tracker.snapshot()).toMatchObject({
    assignments: [updated],
    sessions: [],
    runs: [],
    events: [
      {
        taskId: assignment.id,
        message: 'Added Jira issue',
        runId: undefined,
        sessionId: undefined,
      },
    ],
  });
  const run = tracker.callTool('register_task', { title: 'Start work', jira_key: 'app-1' });
  expect(run.task_id).toBe(assignment.id);
  expect(tracker.snapshot().runs).toMatchObject([{ id: run.run_id }]);
  expect(tracker.history(assignment.id).map((e) => e.message)).toEqual([
    'Joined assignment',
    'Added Jira issue',
  ]);
});

it('reuses an existing Jira assignment and preserves its history and runs after an issue move', () => {
  const run = tracker.callTool('register_task', { title: 'Local title', jira_key: 'OLD-1' });
  tracker.setJiraSite(site);
  tracker.saveJira('OLD-1', issue);
  const before = tracker.snapshot();
  const changed = { ...issue, status: 'Done' };
  const assignment = { ...before.assignments[0], jira: changed };
  expect(tracker.importJiraIssue(site, changed)).toEqual({ assignment, created: false });
  expect(tracker.snapshot()).toEqual({ ...before, assignments: [assignment] });
  const next = tracker.callTool('register_task', { title: 'Another agent', jira_key: issue.key });
  expect(next.task_id).toBe(run.task_id);
});

it.each(['OLD-1', 'APP-1'])(
  'reuses an unsynced assignment under %s when Jira resolves OLD-1 to APP-1',
  (key) => {
    const { task_id } = tracker.callTool('register_task', { title: 'Local title', jira_key: key });
    const before = tracker.snapshot();
    const imported = tracker.importJiraIssue(site, issue, 'OLD-1');
    expect(imported).toEqual({
      assignment: { ...before.assignments[0], jira: issue },
      created: false,
    });
    expect(imported.assignment.id).toBe(task_id);
    expect(tracker.importJiraIssue(site, issue, issue.key)).toEqual(imported);
    expect(tracker.snapshot()).toEqual({ ...before, assignments: [imported.assignment] });
  },
);

it('imports atomically and drops site-specific issue details when switching Jira sites', () => {
  const { assignment } = tracker.importJiraIssue(site, issue);
  const second = 'https://two.atlassian.net';
  const other = { ...issue, key: 'NEW-2', url: second + '/browse/NEW-2', summary: 'New site' };
  const before = tracker.snapshot();
  const db = new Database(join(dir, 'tracker.sqlite3'));
  try {
    db.exec(
      "CREATE TRIGGER fail BEFORE INSERT ON jira_issues BEGIN SELECT RAISE(ABORT, 'Cache failure'); END",
    );
    expect(() => tracker.importJiraIssue(second, other)).toThrow();
    expect(tracker.snapshot()).toEqual(before);
    db.exec('DROP TRIGGER fail');
  } finally {
    db.close();
  }
  tracker.importJiraIssue(second, other);
  const old = tracker.snapshot().assignments.find((task) => task.id === assignment.id);
  expect(old).toEqual({ ...assignment, jira: undefined });
  expect(old).toMatchObject({ title: 'APP-1', project: 'APP' });
});

it('refreshes only linked Jira metadata and clears the cache on site changes', () => {
  tracker.callTool('register_task', { title: 'Unlinked' });
  tracker.callTool('register_task', { title: 'Work', jira_key: 'APP-1' });
  tracker.setJiraSite(site);
  expect(tracker.pendingJiraKeys()).toEqual(['APP-1']);
  tracker.saveJira('APP-1', issue);
  tracker.setJiraSite(site);
  expect(tracker.snapshot().assignments.find((task) => task.jiraKey)).toMatchObject({
    title: 'Work',
    jira: issue,
  });
  tracker.setJiraSite('https://two.atlassian.net');
  expect(tracker.snapshot().assignments.every((task) => !task.jira)).toBe(true);
});

it('expires only event history after 90 days', () => {
  vi.useFakeTimers();
  const { run_id } = tracker.callTool('register_task', { title: 'Archive' });
  tracker.callTool('update_progress', { run_id, summary: 'Saved' });
  tracker.callTool('add_deliverable', {
    run_id,
    label: 'Report',
    url: 'https://example.com/report',
  });
  tracker.close();
  vi.advanceTimersByTime(91 * 86400000);
  tracker = openTracker();
  expect(tracker.snapshot()).toMatchObject({
    events: [],
    runs: [{ summary: 'Saved' }],
    deliverables: [{ title: 'Report' }],
  });
});
