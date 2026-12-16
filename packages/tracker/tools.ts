import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { jiraKeyPattern } from '../../src/domain/jira-reference';
import { stages } from '../../src/domain/types';
import type { Db } from './database';
import { assignments, history, snapshot } from './read';
import { linkRepositoryInput } from './repositories';
import { attention, deliverables, events, jira, projects, runs, tasks } from './schema';

const id = z.uuid();
const summary = z.string().trim().min(1).max(1000);
const title = z.string().trim().min(1).max(240);
const checklist = z
  .strictObject({
    completed: z.int().nonnegative(),
    total: z.int().positive(),
  })
  .refine((value) => value.completed <= value.total, 'Completed count exceeds total');

export const toolSchemas = {
  register_task: z.strictObject({
    title,
    project: title.optional(),
    jira_key: z.string().trim().toUpperCase().max(64).regex(jiraKeyPattern).optional(),
    task_id: id.optional(),
  }),
  link_repository: linkRepositoryInput,
  update_stage: z.strictObject({
    run_id: id,
    stage: z.enum(stages).exclude(['awaiting_approval', 'completed']),
  }),
  update_progress: z.strictObject({
    run_id: id,
    summary: summary.optional(),
    current_activity: summary.optional(),
    next_step: summary.optional(),
    checklist: checklist.optional(),
  }),
  report_blocker: z.strictObject({
    run_id: id,
    kind: z.enum(['blocker', 'question']).optional(),
    summary,
  }),
  resolve_blocker: z.strictObject({ run_id: id, blocker_id: id }),
  add_deliverable: z.strictObject({
    run_id: id,
    label: title,
    url: z
      .url({ protocol: z.regexes.httpProtocol })
      .max(2048)
      .refine((input) => {
        const url = URL.parse(input);
        if (!url) return false;
        const allowedHost =
          z.regexes.domain.test(url.hostname) ||
          ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
        return allowedHost && !url.password && !url.username;
      }, 'Use a web domain or loopback address without embedded credentials'),
  }),
  complete_task: z.strictObject({ run_id: id, summary, confirmed: z.boolean().optional() }),
  list_tasks: z.strictObject({}),
  get_task: z.strictObject({ task_id: id }),
};

export type ToolName = keyof typeof toolSchemas;
export type WriteTool = Exclude<ToolName, 'list_tasks' | 'get_task' | 'link_repository'>;
export type WriteResult = { task_id: string; run_id: string; receipt: string; blocker_id?: string };

function findJiraTask(db: Db, key: string) {
  // Jira can return a new key after a move. Keep the original local link and its runs.
  return (
    db.select().from(tasks).where(eq(tasks.jiraKey, key)).get() ??
    db
      .select({ task: tasks })
      .from(jira)
      .innerJoin(tasks, eq(tasks.jiraKey, jira.key))
      .where(sql`json_extract(${jira.issue}, '$.key') = ${key}`)
      .get()?.task
  );
}

export function ensureAssignment(db: Db, input: unknown, now: number, requestedKey?: string) {
  const { task_id, jira_key, title, project } = toolSchemas.register_task.parse(input);
  let existing = jira_key
    ? findJiraTask(db, jira_key)
    : task_id
      ? db.select().from(tasks).where(eq(tasks.id, task_id)).get()
      : undefined;
  // An agent may already have registered the pasted key before its first sync.
  if (!existing && requestedKey && requestedKey !== jira_key)
    existing = findJiraTask(db, requestedKey);
  if (task_id && existing?.id !== task_id)
    throw new Error(jira_key ? 'Jira key does not match task' : 'Unknown task_id');
  if (existing) return { task: existing, created: false };

  const name = project ?? jira_key?.split('-')[0] ?? 'Personal';
  db.insert(projects).values({ name }).onConflictDoNothing().run();
  const task = db
    .insert(tasks)
    .values({ id: randomUUID(), title, project: name, jiraKey: jira_key, updatedAt: now })
    .returning()
    .get();
  return { task, created: true };
}

function register(db: Db, input: unknown, now: number) {
  const { task, created } = ensureAssignment(db, input, now);
  const run = db
    .insert(runs)
    .values({
      id: randomUUID(),
      taskId: task.id,
      stage: 'registered',
      updatedAt: now,
    })
    .returning()
    .get();
  return {
    run,
    message: created ? 'Registered assignment' : 'Joined assignment',
    blockerId: undefined,
  };
}

function update(db: Db, name: Exclude<WriteTool, 'register_task'>, input: unknown, now: number) {
  const { run_id } = z.object({ run_id: id }).parse(input);
  const run = db.select().from(runs).where(eq(runs.id, run_id)).get();
  if (!run) throw new Error('Unknown run_id');
  const owner = { taskId: run.taskId, runId: run.id, sessionId: run.sessionId };
  const review = and(eq(attention.runId, run.id), eq(attention.kind, 'review'));
  const patch: Partial<typeof runs.$inferInsert> = { updatedAt: now };
  let message: string;
  let blockerId: string | undefined;
  switch (name) {
    case 'update_stage': {
      const { stage } = toolSchemas.update_stage.parse(input);
      db.delete(attention).where(review).run();
      patch.stage = stage;
      message = `Started ${stage}`;
      break;
    }
    case 'update_progress': {
      const { summary, current_activity, next_step, checklist } =
        toolSchemas.update_progress.parse(input);
      if (!summary && !current_activity && !next_step && !checklist)
        throw new Error('Missing progress');
      patch.summary = summary;
      patch.activity = current_activity;
      patch.nextStep = next_step;
      patch.checklist = checklist;
      message = summary ?? current_activity ?? 'Updated progress';
      break;
    }
    case 'report_blocker': {
      const { kind = 'blocker', summary } = toolSchemas.report_blocker.parse(input);
      blockerId = randomUUID();
      db.insert(attention)
        .values({
          ...owner,
          id: blockerId,
          kind,
          message: summary,
          createdAt: now,
        })
        .run();
      message = summary;
      break;
    }
    case 'resolve_blocker': {
      const { blocker_id } = toolSchemas.resolve_blocker.parse(input);
      const result = db
        .delete(attention)
        .where(
          and(
            eq(attention.id, blocker_id),
            eq(attention.runId, run.id),
            inArray(attention.kind, ['blocker', 'question']),
          ),
        )
        .run();
      if (!result.changes) throw new Error('No matching open blocker for run');
      message = 'Resolved blocker';
      break;
    }
    case 'add_deliverable': {
      const { label, url } = toolSchemas.add_deliverable.parse(input);
      db.insert(deliverables).values({ id: randomUUID(), runId: run.id, title: label, url }).run();
      message = `Attached ${label}`;
      break;
    }
    case 'complete_task': {
      const { confirmed, summary } = toolSchemas.complete_task.parse(input);
      // The dashboard may have completed the run while the agent was submitting it.
      if (!confirmed && run.stage === 'completed') {
        patch.summary = summary;
        message = 'Updated completion summary';
        break;
      }
      const blocked = db
        .select()
        .from(attention)
        .where(and(eq(attention.runId, run.id), inArray(attention.kind, ['blocker', 'question'])))
        .get();
      if (blocked) throw new Error('Resolve open blockers before submitting work');
      db.delete(attention).where(review).run();
      if (!confirmed)
        db.insert(attention)
          .values({
            ...owner,
            id: randomUUID(),
            kind: 'review',
            message: summary,
            createdAt: now,
          })
          .run();
      patch.stage = confirmed ? 'completed' : 'awaiting_approval';
      patch.summary = summary;
      patch.activity = null;
      patch.nextStep = null;
      message = confirmed ? 'Confirmed completion' : 'Submitted for review';
      break;
    }
  }
  db.update(runs).set(patch).where(eq(runs.id, run.id)).run();
  return { run, message, blockerId };
}

export function writeTool(db: Db, name: WriteTool, input: unknown): WriteResult {
  const now = Date.now();
  const result = name === 'register_task' ? register(db, input, now) : update(db, name, input, now);
  const { run, message } = result;
  const receipt = randomUUID();
  db.update(tasks)
    .set({
      // The dashboard checks this version even when two writes share a millisecond.
      updatedAt: sql`max(${tasks.updatedAt} + 1, ${now})`,
      completedAt: name === 'register_task' || name === 'update_stage' ? null : undefined,
    })
    .where(eq(tasks.id, run.taskId))
    .run();
  db.insert(events)
    .values({
      receipt,
      taskId: run.taskId,
      runId: run.id,
      sessionId: run.sessionId,
      message,
      createdAt: now,
    })
    .run();
  return {
    task_id: run.taskId,
    run_id: run.id,
    receipt,
    ...(result.blockerId ? { blocker_id: result.blockerId } : {}),
  };
}

export function readTool(db: Db, name: 'list_tasks' | 'get_task', input: unknown) {
  if (name === 'list_tasks') {
    toolSchemas.list_tasks.parse(input);
    return { tasks: assignments(db) };
  }
  const { task_id } = toolSchemas.get_task.parse(input);
  const data = snapshot(db);
  const task = data.assignments.find((item) => item.id === task_id);
  if (!task) throw new Error('Unknown task_id');
  const linked = data.runs.filter((run) => run.taskId === task_id);
  return {
    task,
    runs: linked,
    events: history(db, task_id),
    attention: data.attention.filter((item) => item.taskId === task_id),
    deliverables: data.deliverables.filter((item) => linked.some((run) => run.id === item.runId)),
  };
}
