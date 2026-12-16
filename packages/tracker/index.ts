import { eq, isNotNull } from 'drizzle-orm';
import type { JiraIssue, Snapshot } from '../../src/domain/types';
import { connect, resolveDataDir } from './database';
import { recordHook, type HookEvent } from './hooks';
import { history, snapshot } from './read';
import { jira, settings, tasks } from './schema';
import { readTool, toolSchemas, writeTool, type WriteResult, type WriteTool } from './tools';

export { resolveDataDir, toolSchemas };
export { getRetentionDays } from './database';
export type { HookEvent };
export type { ToolName, WriteResult } from './tools';
export type Tracker = ReturnType<typeof openTracker>;

export function openTracker(dataDir = resolveDataDir()) {
  const { sqlite, db } = connect(dataDir);

  function callTool(name: WriteTool, input: unknown): WriteResult;
  function callTool(name: string, input: unknown): WriteResult | ReturnType<typeof readTool>;
  function callTool(name: string, input: unknown) {
    if (!Object.hasOwn(toolSchemas, name)) throw new Error('Unsupported tracking tool');
    if (name === 'list_tasks' || name === 'get_task') {
      return sqlite.transaction(() => readTool(db, name, input))();
    }
    return sqlite.transaction(() => writeTool(db, name as WriteTool, input)).immediate();
  }

  return {
    callTool,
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
    setJiraSite: (site: string) =>
      sqlite
        .transaction(() => {
          const current = db.select().from(settings).where(eq(settings.name, 'jiraSite')).get();
          if (current?.value === site) return;
          // The same issue key can refer to unrelated work on different sites.
          db.delete(jira).run();
          db.insert(settings)
            .values({ name: 'jiraSite', value: site })
            .onConflictDoUpdate({ target: settings.name, set: { value: site } })
            .run();
        })
        .immediate(),
    saveJira: (key: string, issue: JiraIssue) => {
      db.insert(jira)
        .values({ key, issue })
        .onConflictDoUpdate({ target: jira.key, set: { issue } })
        .run();
    },
    close: () => sqlite.close(),
  };
}
