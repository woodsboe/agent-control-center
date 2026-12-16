import { z } from 'zod';
import { CheckoutError, inspectCheckout } from '../../packages/local/git';
import { installedTerminals, openCheckout, testTerminal } from '../../packages/local/terminal';
import { openTracker, repositoryRole, type Tracker } from '../../packages/tracker';
import { terminals } from '@/domain/git';
import { isLocal } from './api';

const taskId = z.uuid();
const id = z.uuid();
const mode = z.enum(['tab', 'window']);
const requestSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('terminals') }),
  z.strictObject({ action: z.literal('test'), target: z.enum(terminals), mode }),
  z.strictObject({ action: z.literal('refresh'), taskId }),
  z.strictObject({
    action: z.literal('link'),
    taskId,
    path: z.string().min(1).max(4096),
    role: repositoryRole.optional(),
  }),
  z.strictObject({ action: z.literal('unlink'), taskId, id }),
  z.strictObject({
    action: z.literal('open'),
    taskId,
    id,
    target: z.enum([...terminals, 'finder']),
    mode,
  }),
]);

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const fail = (status: number, error: string) => json({ error }, status);

// Keep the last known branch and revision for inaccessible checkouts. Never
// adopt another repository that happens to occupy a previously linked path.
async function refresh(db: Tracker, taskId: string, signal: AbortSignal, justLinked?: string) {
  const links = db.repositories(taskId).filter((link) => link.id !== justLinked);
  const errors = new Map<string, { checkedAt: number; code: CheckoutError['code'] }>();
  // Bound concurrent Git processes even for assignments with many worktrees.
  for (let i = 0; i < links.length; i += 4) {
    signal.throwIfAborted();
    const checks = await Promise.all(
      links.slice(i, i + 4).map(async (link) => {
        try {
          return { link, info: await inspectCheckout(link.path) };
        } catch (error) {
          errors.set(link.id, {
            checkedAt: link.checkedAt,
            code: error instanceof CheckoutError ? error.code : 'unavailable',
          });
        }
      }),
    );
    signal.throwIfAborted();
    for (const result of checks) {
      if (!result) continue;
      const { link, info } = result;
      if (!db.refreshRepository(link.id, info, link.checkedAt))
        errors.set(link.id, { checkedAt: link.checkedAt, code: 'invalid' });
    }
  }
  // A concurrent refresh may already have saved newer data or removed a link.
  const repositories = db.repositories(taskId).map((link) => {
    const failure = errors.get(link.id);
    return failure?.checkedAt === link.checkedAt ? { ...link, error: failure.code } : link;
  });
  return json({ repositories, terminals: installedTerminals() });
}

export async function repositories(req: Request) {
  if (!isLocal(req)) return fail(403, 'Forbidden.');
  if (req.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
    return fail(415, 'Expected JSON.');
  const input = requestSchema.safeParse(await req.json().catch(() => null));
  if (!input.success) return fail(400, 'Invalid repository request.');
  const action = input.data;
  try {
    req.signal.throwIfAborted();
    if (action.action === 'terminals') return json({ terminals: installedTerminals() });
    if (action.action === 'test') {
      await testTerminal(action.target, action.mode);
      return json({ ok: true });
    }
    const db = openTracker();
    try {
      if (!db.hasAssignment(action.taskId)) return fail(404, 'Assignment not found.');
      let linkedId: string | undefined;
      if (action.action === 'link') {
        const info = await inspectCheckout(action.path);
        req.signal.throwIfAborted();
        const link = db.linkRepository(action.taskId, info, action.role);
        if (!link)
          return fail(409, 'This folder belongs to a different repository. Unlink it first.');
        linkedId = link.id;
      } else if (action.action === 'unlink') {
        if (!db.unlinkRepository(action.taskId, action.id))
          return fail(404, 'Repository link not found.');
      } else if (action.action === 'open') {
        const link = db.repository(action.id);
        if (link?.taskId !== action.taskId) return fail(404, 'Repository link not found.');
        await openCheckout(link, action.target, action.mode);
        return json({ ok: true });
      }
      return await refresh(db, action.taskId, req.signal, linkedId);
    } finally {
      db.close();
    }
  } catch (error) {
    if (error instanceof CheckoutError) {
      if (action.action === 'open')
        return fail(409, 'Checkout unavailable. Refresh and try again.');
      if (error.code === 'unavailable') return fail(503, 'Unable to read Git status. Try again.');
      return fail(400, 'Choose a folder inside a local Git repository.');
    }
    if (action.action === 'open' || action.action === 'test')
      return fail(500, 'Could not open the app. Check that it is installed and try again.');
    return fail(500, 'Could not update local repositories. Try again.');
  }
}
