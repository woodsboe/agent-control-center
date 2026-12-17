import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { and, desc, eq, isNull, lt, ne } from 'drizzle-orm';
import type { Execution } from '../../src/domain/types';
import { normalizedCwd } from './cwd';
import type { Db } from './database';
import { attention, events, projects, runs, sessions } from './schema';

export type HookEvent = {
  id: string;
  event: string;
  sessionId: string;
  turnId?: string;
  agentId?: string;
  agentType?: string;
  cwd?: string;
  toolUseId?: string;
  preToolHookId?: string;
  toolName?: string;
  receipt?: string;
  at: string | number;
};

const lifecycle: Record<string, [Execution, string]> = {
  SessionStart: ['idle', 'Session started'],
  SubagentStart: ['running', 'Subagent started'],
  UserPromptSubmit: ['running', 'Turn started'],
  PreToolUse: ['running', 'Tool started'],
  PostToolUse: ['running', 'Tool finished'],
  PermissionRequest: ['waiting', 'Permission requested in Codex'],
  Stop: ['idle', 'Turn stopped'],
  SubagentStop: ['idle', 'Subagent stopped'],
  Interrupt: ['interrupted', 'Turn interrupted'],
  SessionEnd: ['ended', 'Session ended'],
};

// Only an exact, opaque MCP write receipt can establish ownership. Delayed or
// replayed hooks must never transfer a run to another conversation.
function bindReceipt(db: Db, sessionId: string, receipt: string) {
  const record = db
    .select({ runId: events.runId })
    .from(events)
    .where(eq(events.receipt, receipt))
    .get();
  if (!record?.runId) return;
  const run = db.select().from(runs).where(eq(runs.id, record.runId)).get();
  if (!run || (run.sessionId && run.sessionId !== sessionId)) return;
  if (!run.sessionId) {
    db.update(runs).set({ sessionId }).where(eq(runs.id, run.id)).run();
    db.update(events)
      .set({ sessionId })
      .where(and(eq(events.runId, run.id), isNull(events.sessionId)))
      .run();
    db.update(attention).set({ sessionId }).where(eq(attention.runId, run.id)).run();
  }
  return run;
}

// Codex can omit the tool ID on permission requests. A new start indicates
// resumed work even when a long-running command never sends a completion.
// Completions alone can belong to parallel calls, so also check the start.
function clearResumedPermission(
  db: Db,
  sessionId: string,
  turnId: string,
  input: HookEvent,
  createdAt: number,
) {
  const [request, other] = db
    .select()
    .from(attention)
    .where(and(eq(attention.sessionId, sessionId), eq(attention.kind, 'permission')))
    .limit(2)
    .all();
  if (!request || other || request.toolUseId !== null || request.createdAt >= createdAt) return;

  if (input.event === 'PostToolUse') {
    if (!input.preToolHookId) return;
    // Require this exact invocation immediately before the prompt. Back-to-back
    // starts make the association ambiguous, so wait for fresh activity.
    const [start, prior] = db
      .select({ hookId: events.hookId, message: events.message })
      .from(events)
      .where(
        and(
          eq(events.sessionId, sessionId),
          eq(events.turnId, turnId),
          lt(events.createdAt, request.createdAt),
        ),
      )
      .orderBy(desc(events.id))
      .limit(2)
      .all();
    if (start?.hookId !== input.preToolHookId || prior?.message === lifecycle.PreToolUse[1]) return;
  }
  db.delete(attention).where(eq(attention.id, request.id)).run();
}

export function recordHook(db: Db, input: HookEvent) {
  const { event, sessionId: threadId, agentId, turnId } = input;
  const createdAt = typeof input.at === 'string' ? Date.parse(input.at) : input.at;
  if (
    !Object.hasOwn(lifecycle, event) ||
    !threadId ||
    !input.id ||
    !Number.isSafeInteger(createdAt)
  )
    return;
  if (event.startsWith('Subagent') && !agentId) return;
  if (db.select({ id: events.id }).from(events).where(eq(events.hookId, input.id)).get()) return;

  const [state, message] = lifecycle[event];
  const sessionId = agentId ? `${threadId}:${agentId}` : threadId;
  const previous = db.select().from(sessions).where(eq(sessions.id, sessionId)).get();
  if (agentId) {
    // A child's working directory says nothing about its parent.
    db.insert(projects).values({ name: 'Local' }).onConflictDoNothing().run();
    db.insert(sessions)
      .values({
        id: threadId,
        threadId,
        name: 'Codex',
        project: 'Local',
        state: 'unknown',
        updatedAt: createdAt,
      })
      .onConflictDoNothing()
      .run();
  }
  // A background hook may reach the database after Stop or even after the
  // next turn begins. Process its receipt without reopening a finished turn.
  const afterStop =
    previous &&
    turnId &&
    previous.turnId === turnId &&
    ['idle', 'interrupted', 'ended'].includes(previous.state) &&
    [
      'PreToolUse',
      'PostToolUse',
      'PermissionRequest',
      'UserPromptSubmit',
      'SubagentStart',
    ].includes(event);
  // Only an explicit start can replace a running turn. Once a later turn
  // starts, a delayed event (including a duplicate start) cannot reclaim it.
  const otherTurn =
    previous &&
    turnId &&
    previous.turnId !== turnId &&
    ((previous.turnId &&
      ['running', 'waiting'].includes(previous.state) &&
      !['UserPromptSubmit', 'SubagentStart'].includes(event)) ||
      db
        .select({ id: events.id })
        .from(events)
        .where(and(eq(events.sessionId, sessionId), eq(events.turnId, turnId)))
        .get());
  const current =
    !previous ||
    previous.state === 'unknown' ||
    (createdAt >= previous.updatedAt && !afterStop && !otherTurn);
  if (current) {
    const cwd = normalizedCwd(input.cwd) ?? previous?.cwd ?? null;
    const project = cwd ? basename(cwd).slice(0, 128) || 'Local' : (previous?.project ?? 'Local');
    db.insert(projects).values({ name: project }).onConflictDoNothing().run();
    const row = {
      id: sessionId,
      threadId,
      parentId: agentId ? threadId : null,
      turnId: event === 'SessionStart' ? null : (turnId ?? previous?.turnId ?? null),
      name: agentId ? input.agentType || previous?.name || 'Subagent' : 'Codex',
      project,
      cwd,
      state,
      updatedAt: createdAt,
    };
    db.insert(sessions).values(row).onConflictDoUpdate({ target: sessions.id, set: row }).run();
  }
  const linked =
    event === 'PostToolUse' && input.receipt
      ? bindReceipt(db, sessionId, input.receipt)
      : undefined;
  // An ordinary hook has no assignment id. Only attribute it if unambiguous.
  const candidates = db
    .select()
    .from(runs)
    .where(and(eq(runs.sessionId, sessionId), ne(runs.stage, 'completed')))
    .limit(2)
    .all();
  const run = input.receipt
    ? linked
    : current && candidates.length === 1
      ? candidates[0]
      : undefined;
  const activity = {
    sessionId,
    taskId: run?.taskId,
    runId: run?.id,
    createdAt,
    message,
  };
  db.insert(events)
    .values({ ...activity, hookId: input.id, turnId: current ? turnId : undefined })
    .run();
  if (!current) return;
  const permissions = and(eq(attention.sessionId, sessionId), eq(attention.kind, 'permission'));
  if (event === 'PermissionRequest') {
    db.insert(attention)
      .values({ ...activity, id: randomUUID(), kind: 'permission', toolUseId: input.toolUseId })
      .run();
  } else if (event === 'PreToolUse' || event === 'PostToolUse') {
    if (event === 'PostToolUse' && input.toolUseId) {
      const result = db
        .delete(attention)
        .where(and(permissions, eq(attention.toolUseId, input.toolUseId)))
        .run();
      if (result.changes) return;
    }
    if (turnId && turnId === previous?.turnId)
      clearResumedPermission(db, sessionId, turnId, input, createdAt);
  } else {
    db.delete(attention).where(permissions).run();
  }
}
