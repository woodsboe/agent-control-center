import { eq, isNotNull } from 'drizzle-orm';
import type { JiraIssue, Snapshot } from '../../src/domain/types';
import { connect, resolveDataDir } from './database';
import { recordHook, type HookEvent } from './hooks';
import { assignments, history, snapshot } from './read';
import { remoteStore } from './remote';
import { repositoryStore } from './repositories';
import { events, jira, settings, tasks } from './schema';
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
