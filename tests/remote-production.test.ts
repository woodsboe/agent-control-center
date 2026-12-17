import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, it, vi } from 'vitest';
import { openTracker } from '../packages/tracker';
import { POST } from '../src/app/api/remote/route';
import type { RemoteDetails } from '../src/domain/remote';
import { readVersionEndpoint } from '../src/server/version-endpoint';

vi.mock('../src/server/version-endpoint', () => ({ readVersionEndpoint: vi.fn() }));

it('upgrades a linked checkout and follows a merged PR through release and rollback using read-only provider data', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'acc-release-'));
  vi.stubEnv('ACC_DATA_DIR', dir);
  const endpoint = 'https://web.example.com/version';
  const url = 'https://github.com/acme/web';
  const commit = 'a'.repeat(40);
  const merged = 'b'.repeat(40);
  let db = openTracker(dir);
  try {
    const taskId = db.callTool('register_task', { title: 'Release' }).task_id;
    const { id } = db.linkRepository(taskId, {
      repository: 'web',
      path: '/local/web',
      mainPath: '/local/web',
      linked: false,
      branch: 'feature',
      commit,
      changed: 0,
      upstream: null,
      ahead: null,
      behind: null,
    })!;
    db.close();
    const old = new Database(join(dir, 'tracker.sqlite3'));
    old.exec(
      'ALTER TABLE agent_sessions DROP COLUMN cwd; DROP TABLE provider_project_accounts; DROP TABLE github_project_accounts; DROP TABLE assignment_remotes; PRAGMA user_version=4;',
    );
    old.close();
    db = openTracker(dir);
    writeFileSync(
      join(dir, 'remote.json'),
      JSON.stringify({
        github: false,
        azure: false,
        vercel: false,
        endpoints: [endpoint],
      }),
    );

    // Exercise both adapters and the cache, replacing only the network transports.
    const github = vi.fn(async (request: URL, init: RequestInit) => {
      const path = request.pathname;
      if (path.endsWith('/pulls/42'))
        return Response.json({
          number: 42,
          state: 'closed',
          head: { ref: 'feature', sha: commit },
          base: { repo: { id: 123 } },
          merged_at: '2026-01-01T12:00:00Z',
          merge_commit_sha: merged,
        });
      if (path.endsWith('/reviews')) return Response.json([{ user: { id: 1 }, state: 'APPROVED' }]);
      if (path.endsWith('/actions/runs'))
        return Response.json({
          workflow_runs: [
            {
              id: 101,
              head_sha: merged,
              status: 'completed',
              conclusion: 'success',
            },
          ],
        });
      if (path.includes('/compare/'))
        return Response.json({
          status: path.endsWith(merged) ? 'ahead' : 'behind',
          merge_base_commit: { sha: commit },
        });
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal('fetch', github);
    const production = { repository: url, environment: 'production', status: 'live' };
    vi.mocked(readVersionEndpoint)
      .mockResolvedValueOnce({ ...production, sha: merged })
      .mockRejectedValueOnce(new Error('private diagnostics'))
      .mockResolvedValueOnce({ ...production, sha: commit });
    async function request(change: unknown): Promise<RemoteDetails> {
      const host = '127.0.0.1:4120';
      const origin = 'http://' + host;
      const response = await POST(
        new Request(origin + '/api/remote', {
          method: 'POST',
          headers: { host, origin, 'content-type': 'application/json' },
          body: JSON.stringify(change),
        }),
      );
      expect(response.status).toBe(200);
      return response.json();
    }
    const first = await request({
      taskId,
      action: 'configure',
      id,
      config: {
        url,
        branch: null,
        commit: null,
        pr: 42,
        deployment: { provider: 'custom', endpoint },
      },
    });
    expect(first.remotes[id]).toMatchObject({
      git: { pr: { state: 'merged', review: 'approved' }, ci: { state: 'passed' } },
      deployment: { status: 'live', targetSha: merged, releaseSha: merged },
    });
    expect(db.snapshot().assignments[0].production?.status).toBe('live');
    const outage = await request({ taskId, action: 'refresh' });
    expect(outage.summary?.status).toBe('unknown');
    expect(JSON.stringify(outage)).not.toContain('private diagnostics');
    const rollback = await request({ taskId, action: 'refresh' });
    expect(rollback.summary?.status).toBe('rolled_back');
    expect(db.snapshot().assignments[0].production?.status).toBe('rolled_back');
    for (const [request, init] of github.mock.calls) {
      expect(request.origin).toBe('https://api.github.com');
      expect(init.method).toBe('GET');
      expect(new Headers(init.headers).has('authorization')).toBe(false);
    }
  } finally {
    db.close();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    rmSync(dir, { recursive: true, force: true });
  }
});
