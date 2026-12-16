import { desc, eq } from 'drizzle-orm';
import type { Snapshot } from '../../src/domain/types';
import type { Db } from './database';
import { attention, deliverables, events, jira, runs, sessions, tasks } from './schema';

const STALE_AFTER_MS = 15 * 60 * 1000;

export function assignments(db: Db) {
  return db
    .select({ task: tasks, issue: jira.issue })
    .from(tasks)
    .leftJoin(jira, eq(jira.key, tasks.jiraKey))
    .orderBy(desc(tasks.updatedAt))
    .all()
    .map(({ task, issue }) => ({
      ...task,
      jiraKey: task.jiraKey ?? undefined,
      jira: issue ?? undefined,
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
  const active = db.select().from(attention).orderBy(desc(attention.createdAt)).all();
  const waiting = new Set(
    active.filter((item) => item.kind !== 'review').map((item) => item.sessionId),
  );
  return {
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
        return { ...row, parentId: row.parentId ?? undefined, state };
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
