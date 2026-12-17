import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { GitInfo } from '../../src/domain/git';
import type { RepositoryLink } from '../../src/domain/types';
import type { connect } from './database';
import { events, repositoryLinks as links, runs, settings, tasks } from './schema';

export const repositoryRole = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[^\x00-\x1f\x7f]+$/);
export const linkRepositoryInput = z.strictObject({
  run_id: z.uuid(),
  path: z.string().min(1).max(4096),
  role: repositoryRole.optional(),
});

function toLink(row: typeof links.$inferSelect): RepositoryLink {
  return { ...row, runId: row.runId ?? undefined, role: row.role ?? undefined };
}

// Only these fields follow the working directory when an agent switches branches.
function current(info: GitInfo) {
  const { repository, branch, commit, linked, changed, upstream, ahead, behind } = info;
  return { repository, branch, commit, linked, changed, upstream, ahead, behind };
}

function refreshed(info: GitInfo) {
  // Distinguish concurrent refreshes even if both finish within one millisecond.
  return { ...current(info), checkedAt: sql`max(${links.checkedAt} + 1, ${Date.now()})` };
}

type Source = { runId: string; sessionId: string | null; receipt: string };

export function repositoryStore({ sqlite, db }: ReturnType<typeof connect>) {
  function hasAssignment(taskId: string) {
    return !!db.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, taskId)).get();
  }

  function record(taskId: string, message: string, source?: Source) {
    const now = Date.now();
    db.update(tasks)
      .set({ updatedAt: sql`max(${tasks.updatedAt} + 1, ${now})` })
      .where(eq(tasks.id, taskId))
      .run();
    db.insert(events)
      .values({ taskId, message, createdAt: now, ...source })
      .run();
  }

  function save(taskId: string, info: GitInfo, role?: string, source?: Source) {
    if (!hasAssignment(taskId)) return;
    const label = repositoryRole.optional().parse(role);
    const { path, mainPath } = info;
    const existing = db
      .select()
      .from(links)
      .where(and(eq(links.taskId, taskId), eq(links.path, path)))
      .get();
    // A replacement checkout must be linked explicitly after removing the old association.
    if (existing && existing.mainPath !== mainPath) return;
    const row = existing
      ? db
          .update(links)
          .set({ ...refreshed(info), role: label, runId: existing.runId ?? source?.runId })
          .where(eq(links.id, existing.id))
          .returning()
          .get()
      : db
          .insert(links)
          .values({
            id: randomUUID(),
            taskId,
            path,
            mainPath,
            role: label,
            runId: source?.runId,
            originalBranch: info.branch,
            originalCommit: info.commit,
            checkedAt: Date.now(),
            ...current(info),
          })
          .returning()
          .get();
    if (!existing) record(taskId, 'Linked Git checkout', source);
    else if (source || (label && label !== existing.role))
      record(taskId, 'Updated Git checkout', source);
    return toLink(row);
  }
  const link = sqlite.transaction(save).immediate;

  async function linkForRun(input: unknown) {
    const { run_id, path, role } = linkRepositoryInput.parse(input);
    const run = db.select().from(runs).where(eq(runs.id, run_id)).get();
    if (!run) throw new Error('Unknown run_id');
    // Run Git outside the SQLite write lock. Hooks never need to load the Git adapter.
    const { inspectCheckout } = await import('../local/git');
    const info = await inspectCheckout(path);
    const receipt = randomUUID();
    const result = link(run.taskId, info, role, {
      runId: run.id,
      sessionId: run.sessionId,
      receipt,
    });
    if (!result) throw new Error('Checkout no longer matches the saved repository');
    return { task_id: run.taskId, run_id, receipt, repository_id: result.id };
  }

  function unlinkRepository(taskId: string, id: string) {
    const removed = db
      .delete(links)
      .where(and(eq(links.taskId, taskId), eq(links.id, id)))
      .run();
    if (!removed.changes) return false;
    db.delete(settings)
      .where(eq(settings.name, 'skipDetection:' + id))
      .run();
    record(taskId, 'Unlinked Git checkout');
    return true;
  }

  return {
    linkForRun,
    hasAssignment,
    linkRepository: (taskId: string, info: GitInfo, role?: string) => link(taskId, info, role),
    repositories: (taskId: string) =>
      db
        .select()
        .from(links)
        .where(eq(links.taskId, taskId))
        .orderBy(sql`rowid`)
        .all()
        .map(toLink),
    repository(id: string) {
      const row = db.select().from(links).where(eq(links.id, id)).get();
      return row && toLink(row);
    },
    unlinkRepository: sqlite.transaction(unlinkRepository).immediate,
    refreshRepository(id: string, info: GitInfo, expectedCheckedAt?: number) {
      const row = db
        .update(links)
        .set(refreshed(info))
        .where(
          and(
            eq(links.id, id),
            eq(links.path, info.path),
            eq(links.mainPath, info.mainPath),
            expectedCheckedAt === undefined ? undefined : eq(links.checkedAt, expectedCheckedAt),
          ),
        )
        .returning()
        .get();
      return row && toLink(row);
    },
  };
}
