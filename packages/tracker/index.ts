import { and, eq, inArray, isNotNull, ne } from 'drizzle-orm';
import { applyProjectAction, ProjectError, type ProjectAction } from '../../src/domain/projects';
import type { JiraIssue, Snapshot } from '../../src/domain/types';
import { connect, resolveDataDir } from './database';
import { recordHook, type HookEvent } from './hooks';
import { assignments, history, snapshot } from './read';
import { remoteStore } from './remote';
import { repositoryStore } from './repositories';
import { attention, events, jira, runs, settings, tasks } from './schema';
import {
  ensureAssignment,
  readTool,
  toolSchemas,
  writeTool,
  type WriteResult,
  type WriteTool,
} from './tools';

export { resolveDataDir, toolSchemas };
export { repositoryRole } from './repositories';
export { getRetentionDays } from './database';
export type { HookEvent };
export type { ToolName, WriteResult } from './tools';
export type Tracker = ReturnType<typeof openTracker>;

export function openTracker(dataDir = resolveDataDir()) {
  const { sqlite, db } = connect(dataDir);
  const { linkForRun, ...repositories } = repositoryStore({ sqlite, db });

  function callTool(name: 'link_repository', input: unknown): ReturnType<typeof linkForRun>;
  function callTool(name: WriteTool, input: unknown): WriteResult;
  function callTool(
    name: string,
    input: unknown,
  ): WriteResult | ReturnType<typeof readTool> | ReturnType<typeof linkForRun>;
  function callTool(name: string, input: unknown) {
    if (!Object.hasOwn(toolSchemas, name)) throw new Error('Unsupported tracking tool');
    if (name === 'link_repository') return linkForRun(input);
    if (name === 'list_tasks' || name === 'get_task') {
      return sqlite.transaction(() => readTool(db, name, input))();
    }
    return sqlite.transaction(() => writeTool(db, name as WriteTool, input)).immediate();
  }

  function completeAssignment(taskId: string, updatedAt: number) {
    const task = db.select().from(tasks).where(eq(tasks.id, taskId)).get();
    if (!task) return 'missing';
    const work = db.select({ stage: runs.stage }).from(runs).where(eq(runs.taskId, taskId)).all();
    // A retry is harmless unless new work has arrived since the user reviewed it.
    if (work.length ? work.every((run) => run.stage === 'completed') : task.completedAt !== null)
      return 'completed';
    if (task.updatedAt !== updatedAt) return 'conflict';

    const now = Date.now();
    db.update(runs)
      .set({ stage: 'completed', activity: null, nextStep: null, updatedAt: now })
      .where(and(eq(runs.taskId, taskId), ne(runs.stage, 'completed')))
      .run();
    db.delete(attention)
      .where(
        and(
          eq(attention.taskId, taskId),
          inArray(attention.kind, ['review', 'blocker', 'question']),
        ),
      )
      .run();
    db.update(tasks)
      .set({ completedAt: now, updatedAt: Math.max(now, updatedAt + 1) })
      .where(eq(tasks.id, taskId))
      .run();
    db.insert(events)
      .values({ taskId, message: 'Marked assignment complete', createdAt: now })
      .run();
    return 'completed';
  }

  function updateProjects(revision: number, action: ProjectAction) {
    // Recheck assignment counts and preferences under the same writer lock.
    // Older hook clients still use the original project names and schema.
    const data = snapshot(db);
    if ((data.projectSettings?.revision ?? 0) !== revision)
      throw new ProjectError('Projects changed. Review the latest list and try again.');
    const projectSettings = applyProjectAction(data, action);
    const value = JSON.stringify(projectSettings);
    db.insert(settings)
      .values({ name: 'projects', value })
      .onConflictDoUpdate({ target: settings.name, set: { value } })
      .run();
    return projectSettings;
  }

  function setJiraSite(site: string) {
    const current = db.select().from(settings).where(eq(settings.name, 'jiraSite')).get();
    if (current?.value === site) return;
    // The same issue key can refer to unrelated work on different sites.
    db.delete(jira).run();
    db.insert(settings)
      .values({ name: 'jiraSite', value: site })
      .onConflictDoUpdate({ target: settings.name, set: { value: site } })
      .run();
  }

  function saveJira(key: string, issue: JiraIssue) {
    db.insert(jira)
      .values({ key, issue })
      .onConflictDoUpdate({ target: jira.key, set: { issue } })
      .run();
  }

  function importJiraIssue(site: string, issue: JiraIssue, requestedKey?: string) {
    setJiraSite(site);
    const now = Date.now();
    // Keep site-specific details in the cache so switching sites clears them.
    const { task, created } = ensureAssignment(
      db,
      { title: issue.key, jira_key: issue.key },
      now,
      requestedKey,
    );
    if (!task.jiraKey) throw new Error('Missing Jira key');
    if (created)
      db.insert(events)
        .values({ taskId: task.id, message: 'Added Jira issue', createdAt: now })
        .run();
    saveJira(task.jiraKey, issue);
    // Re-importing an existing issue must preserve its repository summary in the dashboard.
    return { assignment: assignments(db, task.id)[0], created };
  }

  return {
    callTool,
    ...repositories,
    ...remoteStore(db),
    completeAssignment: sqlite.transaction(completeAssignment).immediate,
    updateProjects: sqlite.transaction(updateProjects).immediate,
    snapshot: (): Snapshot => sqlite.transaction(() => snapshot(db))(),
    history: (taskId?: string) => history(db, taskId),
    recordHook: (hook: HookEvent) => sqlite.transaction(() => recordHook(db, hook)).immediate(),
    pendingJiraKeys: () =>
      db
        .select({ key: tasks.jiraKey })
        .from(tasks)
        .where(isNotNull(tasks.jiraKey))
        .all()
        .flatMap((row) => (row.key ? [row.key] : [])),
    setJiraSite: sqlite.transaction(setJiraSite).immediate,
    saveJira,
    importJiraIssue: sqlite.transaction(importJiraIssue).immediate,
    close: () => sqlite.close(),
  };
}
