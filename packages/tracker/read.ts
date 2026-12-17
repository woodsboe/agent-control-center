import { countDistinct, desc, eq, sql } from 'drizzle-orm';
import type { Snapshot } from '../../src/domain/types';
import type { Db } from './database';
import { productionByTask, productionSummary } from './remote';
import {
  attention,
  deliverables,
  events,
  jira,
  repositoryLinks,
  runs,
  sessions,
  settings,
  tasks,
} from './schema';

const STALE_AFTER_MS = 15 * 60 * 1000;

export function assignments(db: Db, taskId?: string) {
  const grouped = productionByTask(db, taskId);
  const now = Date.now();
  // Snapshots and MCP reads expose counts only. Local paths belong in assignment details.
  return db
    .select({
      task: tasks,
      issue: jira.issue,
      repositories: countDistinct(repositoryLinks.mainPath),
      worktrees: sql<number>`coalesce(sum(${repositoryLinks.linked}), 0)`,
    })
    .from(tasks)
    .leftJoin(jira, eq(jira.key, tasks.jiraKey))
    .leftJoin(repositoryLinks, eq(repositoryLinks.taskId, tasks.id))
    .where(taskId ? eq(tasks.id, taskId) : undefined)
    .groupBy(tasks.id)
    .orderBy(desc(tasks.updatedAt))
    .all()
    .map(({ task, issue, repositories, worktrees }) => ({
      ...task,
      jiraKey: task.jiraKey ?? undefined,
      jira: issue ?? undefined,
      ...(repositories ? { git: { repositories, worktrees } } : {}),
      ...(grouped.has(task.id)
        ? { production: productionSummary(grouped.get(task.id)!, repositories, now) }
        : {}),
    }));
}

export function history(db: Db, taskId?: string) {
  const rows = db
    .select({
      id: events.id,
      message: events.message,
      taskId: events.taskId,
      sessionId: events.sessionId,
      runId: events.runId,
      createdAt: events.createdAt,
    })
    .from(events)
    .where(taskId ? eq(events.taskId, taskId) : undefined)
    .orderBy(desc(events.createdAt), desc(events.id))
    .limit(200)
    .all();
  return rows.map((row) => ({
    ...row,
    taskId: row.taskId ?? undefined,
    sessionId: row.sessionId ?? undefined,
    runId: row.runId ?? undefined,
  }));
}

export function snapshot(db: Db): Snapshot {
  const now = Date.now();
  const projectSettings = db.select().from(settings).where(eq(settings.name, 'projects')).get();
  const active = db.select().from(attention).orderBy(desc(attention.createdAt)).all();
  const waiting = new Set(
    active.filter((item) => item.kind !== 'review').map((item) => item.sessionId),
  );
  return {
    ...(projectSettings && { projectSettings: JSON.parse(projectSettings.value) }),
    assignments: assignments(db),
    sessions: db
      .select()
      .from(sessions)
      .orderBy(desc(sessions.updatedAt))
      .all()
      .map(({ turnId: _turnId, ...row }) => {
        let state = row.state;
        if (state === 'running' && now - row.updatedAt >= STALE_AFTER_MS) state = 'stale';
        if ((state === 'running' || state === 'idle') && waiting.has(row.id)) state = 'waiting';
        return { ...row, cwd: row.cwd ?? undefined, parentId: row.parentId ?? undefined, state };
      }),
    runs: db
      .select()
      .from(runs)
      .orderBy(desc(runs.updatedAt))
      .all()
      .map((row) => ({
        ...row,
        sessionId: row.sessionId ?? undefined,
        summary: row.summary ?? undefined,
        activity: row.activity ?? undefined,
        nextStep: row.nextStep ?? undefined,
        checklist: row.checklist ?? undefined,
      })),
    attention: active.map(({ toolUseId: _toolUseId, ...row }) => ({
      ...row,
      sessionId: row.sessionId ?? undefined,
      runId: row.runId ?? undefined,
      taskId: row.taskId ?? undefined,
    })),
    deliverables: db.select().from(deliverables).all(),
    events: history(db),
  };
}
