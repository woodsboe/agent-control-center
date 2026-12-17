import { createHash } from 'node:crypto';
import { z } from 'zod';
import { getTrackingStatus } from '../../packages/codex-hooks/config';
import { getRetentionDays, openTracker, type Tracker } from '../../packages/tracker';
import { jiraStatus, lookupJiraIssue, refreshJira, SyncError } from './jira';
import { pollRemotes } from './remote-sync';
import { ProjectError } from '../domain/projects';
import type { Workspace } from '@/domain/workspace';

export function isLocal(request: Request) {
  const host = request.headers.get('host')?.toLowerCase();
  if (!host || !/^(localhost|127\.0\.0\.1|\[::1\])(:[0-9]{1,5})?$/.test(host)) return false;
  const origin = request.headers.get('origin');
  if (origin && origin !== 'http://' + host) return false;
  if (request.method !== 'GET' && !origin) return false;
  return !['cross-site', 'same-site'].includes(request.headers.get('sec-fetch-site') ?? '');
}
const denied = () => new Response('Forbidden', { status: 403 });
function workspace(db: Tracker): Workspace {
  return {
    ...db.snapshot(),
    tracking: getTrackingStatus(),
    retentionDays: getRetentionDays(),
    jira: jiraStatus(),
  };
}
export function read(section: 'snapshot' | 'assignments' | 'sessions' | 'attention' | 'events') {
  return function GET(req: Request) {
    if (!isLocal(req)) return denied();
    const db = openTracker();
    try {
      const headers = { 'Cache-Control': 'private, no-store' };
      if (section === 'events') {
        const taskId = new URL(req.url).searchParams.get('taskId');
        if (taskId !== null && !z.uuid().safeParse(taskId).success) {
          return new Response('Invalid taskId', { status: 400, headers });
        }
        return Response.json(db.history(taskId ?? undefined), { headers });
      }
      const current = workspace(db);
      return Response.json(section === 'snapshot' ? current : current[section], { headers });
    } finally {
      db.close();
    }
  };
}
export async function sync(req: Request) {
  if (!isLocal(req)) return denied();
  await refreshJira(true);
  return Response.json(jiraStatus());
}

const completionInput = z.strictObject({ taskId: z.uuid(), updatedAt: z.int().nonnegative() });
export async function completeAssignment(req: Request) {
  const headers = { 'Cache-Control': 'private, no-store' };
  const fail = (status: number, error: string) => Response.json({ error }, { status, headers });
  if (!isLocal(req)) return fail(403, 'Forbidden.');
  if (req.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
    return fail(415, 'Expected JSON.');
  const input = completionInput.safeParse(await req.json().catch(() => null));
  if (!input.success) return fail(400, 'Invalid assignment ID or update time.');
  try {
    req.signal.throwIfAborted();
    const db = openTracker();
    try {
      const result = db.completeAssignment(input.data.taskId, input.data.updatedAt);
      if (result === 'missing') return fail(404, 'Assignment not found.');
      if (result === 'conflict')
        return fail(
          409,
          'This assignment changed. Cancel and review the latest details before trying again.',
        );
      return Response.json(db.snapshot(), { headers });
    } finally {
      db.close();
    }
  } catch {
    return fail(500, 'Could not mark the assignment complete. Try again.');
  }
}

const name = z.string().min(1).max(240);
const folder = z.string().min(1).max(4096);
const projectInput = z.strictObject({
  revision: z.int().nonnegative(),
  action: z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('create'), name }),
    z.strictObject({ type: z.literal('rename'), name, to: name }),
    z.strictObject({ type: z.literal('merge'), name, to: name }),
    z.strictObject({ type: z.literal('visibility'), name, hidden: z.boolean() }),
    z.strictObject({ type: z.literal('folderVisibility'), folder, hidden: z.boolean() }),
    z.strictObject({ type: z.literal('delete'), name }),
    z.strictObject({ type: z.literal('assign'), folder, project: name.nullable() }),
  ]),
});
export async function updateProjects(req: Request) {
  const headers = { 'Cache-Control': 'private, no-store' };
  const fail = (status: number, error: string) => Response.json({ error }, { status, headers });
  if (!isLocal(req)) return fail(403, 'Forbidden.');
  if (req.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
    return fail(415, 'Expected JSON.');
  const input = projectInput.safeParse(await req.json().catch(() => null));
  if (!input.success) return fail(400, 'Invalid project request.');
  try {
    req.signal.throwIfAborted();
    const db = openTracker();
    try {
      const { revision, action } = input.data;
      return Response.json({ projectSettings: db.updateProjects(revision, action) }, { headers });
    } finally {
      db.close();
    }
  } catch (error) {
    if (error instanceof ProjectError) return fail(error.status, error.message);
    return fail(500, 'Could not save your project changes. Try again.');
  }
}

const issueInput = z.strictObject({ issue: z.string().max(4096) });
export async function addJiraIssue(req: Request) {
  if (!isLocal(req)) return denied();
  if (req.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
    return Response.json({ error: 'Expected JSON.' }, { status: 415 });
  const input = issueInput.safeParse(await req.json().catch(() => null));
  if (!input.success)
    return Response.json({ error: 'Enter a Jira issue URL or key.' }, { status: 400 });
  try {
    const { issue, site, requestedKey } = await lookupJiraIssue(input.data.issue);
    req.signal.throwIfAborted();
    const db = openTracker();
    try {
      const result = db.importJiraIssue(site, issue, requestedKey);
      return Response.json(result, {
        status: result.created ? 201 : 200,
        headers: { 'Cache-Control': 'private, no-store' },
      });
    } finally {
      db.close();
    }
  } catch (error) {
    if (error instanceof SyncError)
      return Response.json({ error: error.message }, { status: error.httpStatus });
    return Response.json({ error: 'Could not add the issue to this workspace.' }, { status: 500 });
  }
}

// Every change is a full snapshot, so reconnecting clients can recover even after retention pruning.
export function stream(request: Request) {
  if (!isLocal(request)) return denied();
  const db = openTracker();
  let previous = '',
    ticks = 0,
    timer: ReturnType<typeof setInterval> | undefined;
  let closed = false,
    abort: () => void = () => {};
  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    db.close();
    request.signal.removeEventListener('abort', abort);
  };
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      function poll() {
        if (closed || controller.desiredSize === 0) return;
        try {
          if (ticks % 5 === 0) void refreshJira();
          // A failed remote check must not interrupt local workspace updates.
          if (ticks % 15 === 0) void pollRemotes(db).catch(() => {});
          const data = JSON.stringify(workspace(db));
          if (previous !== data) {
            const id = createHash('sha256').update(data).digest('hex').slice(0, 20);
            controller.enqueue(encoder.encode('id: ' + id + '\ndata: ' + data + '\n\n'));
            previous = data;
          } else if (ticks % 15 === 0) controller.enqueue(encoder.encode(': keep-alive\n\n'));
          ticks++;
        } catch {
          cleanup();
          controller.close();
        }
      }
      abort = () => {
        if (!closed) {
          cleanup();
          controller.close();
        }
      };
      if (request.signal.aborted) return abort();
      request.signal.addEventListener('abort', abort, { once: true });
      timer = setInterval(poll, 1000);
      poll();
    },
    cancel: cleanup,
  });
  return new Response(body, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}
