import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { openTracker } from '../packages/tracker';
import { GET } from '../src/app/api/history/route';

function readHistory(taskId?: string) {
  const url = new URL('http://127.0.0.1:4120/api/history');
  if (taskId !== undefined) url.searchParams.set('taskId', taskId);
  return GET(new Request(url, { headers: { host: url.host } }));
}

it('retains the selected assignment timeline when unrelated activity fills the live feed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'acc-history-'));
  vi.stubEnv('ACC_DATA_DIR', dir);
  vi.stubEnv('CODEX_HOME', join(dir, 'codex'));
  const tracker = openTracker(dir);
  try {
    const { task_id, run_id } = tracker.callTool('register_task', { title: 'Quiet assignment' });
    tracker.callTool('update_progress', { run_id, summary: 'Initial checks' });
    const busy = tracker.callTool('register_task', { title: 'Busy assignment' });
    for (let i = 0; i < 201; i++) {
      tracker.callTool('update_progress', { run_id: busy.run_id, summary: 'Check ' + i });
    }

    const feed = tracker.snapshot().events;
    expect(feed).toHaveLength(200);
    expect(feed.every((event) => event.taskId === busy.task_id)).toBe(true);
    expect(await readHistory().json()).toEqual(feed);
    const response = readHistory(task_id);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.json()).toMatchObject([
      { taskId: task_id, message: 'Initial checks' },
      { taskId: task_id, message: 'Registered assignment' },
    ]);

    tracker.callTool('update_progress', { run_id, summary: 'New milestone' });
    expect(tracker.snapshot().events[0].taskId).toBe(task_id);
    expect(await readHistory(task_id).json()).toMatchObject([
      { taskId: task_id, message: 'New milestone' },
      { taskId: task_id, message: 'Initial checks' },
      { taskId: task_id, message: 'Registered assignment' },
    ]);
    expect(readHistory('').status).toBe(400);
    expect(readHistory('bad-id').status).toBe(400);
  } finally {
    tracker.close();
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  }
});
