import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openTracker } from '../packages/tracker';
import { POST } from '../src/app/api/remote/route';
import type { RemoteDetails } from '../src/domain/remote';
import {
  editConnections,
  getConnections,
  remoteConfigPath,
  remoteService,
} from '../src/server/remote-connections';

const security = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFile: security }));
const fetchProvider = vi.fn<(url: URL, init: RequestInit) => Promise<Response>>();
const settings = {
  github: false,
  azure: true,
  vercel: true,
  endpoints: [],
  azureOwners: ['acme', 'studio'],
  vercelOwners: ['personal', 'team_Shop'],
};
const host = '127.0.0.1:4120';
const origin = 'http://' + host;
let dir: string;

function post(body: unknown) {
  return POST(
    new Request(origin + '/api/remote', {
      method: 'POST',
      headers: { origin, host, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'acc-provider-'));
  vi.stubEnv('ACC_DATA_DIR', dir);
  vi.stubGlobal('fetch', fetchProvider);
  writeFileSync(remoteConfigPath(), JSON.stringify(settings));
});

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

it.each([
  ['azure', 'Studio', 'studio'],
  ['vercel', 'team_Shop', 'team_Shop'],
] as const)(
  'edits %s names and defaults without touching credentials or other providers',
  async (provider, owner, key) => {
    const rename = { action: 'renameProvider', provider, owner, name: '  Commerce  ' };
    const select = { action: 'setProviderDefault', provider, owner };
    for (const body of [
      { ...select, provider: 'github' },
      { ...select, owner: 'a/b' },
      { ...rename, token: 'private' },
      { ...rename, name: 'hidden\n' },
      { ...rename, name: 'x'.repeat(65) },
    ])
      expect((await post(body)).status).toBe(400);
    expect((await post({ ...select, owner: 'missing' })).status).toBe(404);
    expect((await post({ ...rename, owner: 'missing' })).status).toBe(404);
    expect(getConnections()).toEqual(settings);
    await post(rename);
    await post({ ...rename, owner: null, name: 'Original' });
    const response = await post(select);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const expected = {
      ...settings,
      [provider + 'DefaultOwner']: key,
      [provider + 'Names']: [
        { owner: key, name: 'Commerce' },
        { owner: null, name: 'Original' },
      ],
    };
    expect(await response.json()).toEqual({ connections: expected });
    expect(getConnections()).toEqual(expected);
    await post({ ...select, owner: null });
    await post({ ...rename, name: null });
    await post({ ...rename, owner: null, name: null });
    expect(getConnections()).toEqual(settings);
    expect(security).not.toHaveBeenCalled();
    expect(fetchProvider).not.toHaveBeenCalled();
  },
);

it('keeps Azure and Vercel credentials separate through release, ancestry and failed project checks', async () => {
  const url = 'https://dev.azure.com/Acme/shop/_git/web';
  const commit = 'a'.repeat(40);
  const teamId = 'team_Shop';
  const domain = 'shop.example.com';
  const projectId = 'prj_shop';
  const deployment = { provider: 'vercel', teamId, projectId, domain };
  const db = openTracker(dir);
  const taskId = db.callTool('register_task', { title: 'Release' }).task_id;
  const { id } = db.linkRepository(taskId, {
    repository: 'web',
    path: '/local/web',
    mainPath: '/local/web',
    linked: false,
    branch: null,
    commit,
    changed: 0,
    upstream: null,
    ahead: null,
    behind: null,
  })!;
  const request = async (action: string, extra = {}): Promise<RemoteDetails> => {
    const response = await post({ taskId, action, ...extra });
    expect(response.status).toBe(200);
    return response.json();
  };
  const configure = (choices = {}) =>
    request('configure', {
      id,
      config: { url, branch: null, commit, deployment },
      ...choices,
    });
  const secrets = new Map([
    [remoteService('azure', 'acme'), 'azure-org-secret'],
    [remoteService('azure', 'studio'), 'azure-project-secret'],
    [remoteService('vercel', teamId), 'team-secret'],
    [remoteService('vercel', 'personal'), 'personal-secret'],
  ]);
  security.mockImplementation((_cmd, args, _opts, done) => {
    const secret = secrets.get(args[2]);
    if (!secret) return done(new Error('private Keychain diagnostic'));
    done(null, { stdout: secret });
  });
  fetchProvider.mockImplementation(async ({ pathname }) => {
    if (pathname.endsWith('/build/builds')) return Response.json({ value: [] });
    if (pathname.endsWith('/diffs/commits')) return Response.json({ commonCommit: commit });
    if (pathname.endsWith('/repositories/web'))
      return Response.json({ id: '00000000-0000-0000-0000-000000000001' });
    if (pathname.startsWith('/v4/aliases/'))
      return Response.json({ alias: domain, projectId, deploymentId: 'dpl_main' });
    if (pathname.endsWith('/deployments'))
      return Response.json({
        deployments: [
          {
            id: 'dpl_main',
            projectId,
            target: 'production',
            readyState: 'READY',
            readySubstate: 'PROMOTED',
            meta: { accRepository: url, gitCommitSha: 'b'.repeat(40) },
          },
        ],
      });
    if (pathname.endsWith('/rolling-release')) return Response.json({ rollingRelease: null });
    return new Response(null, { status: 404 });
  });
  const assertRequests = (azure: string, vercel: string) => {
    expect(security.mock.calls.map((call) => call[1][2])).toEqual([azure, vercel]);
    expect(fetchProvider).toHaveBeenCalledTimes(6);
    for (const [request, init] of fetchProvider.mock.calls) {
      const auth = new Headers(init.headers).get('authorization');
      if (request.hostname === 'dev.azure.com') {
        expect(auth).toBe('Basic ' + Buffer.from(':' + secrets.get(azure)).toString('base64'));
      } else {
        expect(request.hostname).toBe('api.vercel.com');
        expect(request.searchParams.get('teamId')).toBe(teamId);
        expect(auth).toBe('Bearer ' + secrets.get(vercel));
      }
    }
    vi.clearAllMocks();
  };
  try {
    const automatic = await configure();
    expect(automatic.summary?.status).toBe('live');
    expect(automatic.remotes[id]).toMatchObject({
      azureAccess: { source: 'owner', owner: 'acme' },
      vercelAccess: { source: 'owner', owner: teamId },
    });
    assertRequests(remoteService('azure', 'acme'), remoteService('vercel', teamId));
    const selected = await configure({
      azureAccount: { owner: 'Studio' },
      vercelAccount: { owner: 'personal' },
    });
    expect(selected.summary?.status).toBe('live');
    expect(selected.remotes[id]).toMatchObject({
      azureAccess: { source: 'project', owner: 'studio' },
      vercelAccess: { source: 'project', owner: 'personal' },
    });
    assertRequests(remoteService('azure', 'studio'), remoteService('vercel', 'personal'));
    // Neither a removed account nor a missing Keychain entry can silently use another token.
    editConnections((current) => ({ ...current, vercelOwners: [teamId] }));
    const removed = await request('refresh');
    expect(removed.summary?.status).toBe('unknown');
    expect(removed.remotes[id].error).toMatch(/Vercel account is unavailable/);
    expect(security).toHaveBeenCalledTimes(1);
    expect(
      fetchProvider.mock.calls.every(([request]) => request.hostname === 'dev.azure.com'),
    ).toBe(true);
    vi.clearAllMocks();
    secrets.delete(remoteService('azure', 'studio'));
    const unreadable = await request('refresh');
    expect(unreadable.remotes[id].error).toMatch(/Azure DevOps account is unavailable/);
    expect(security).toHaveBeenCalledTimes(1);
    expect(fetchProvider).not.toHaveBeenCalled();
    expect(
      JSON.stringify([selected, removed, unreadable, db.remoteMappings(), db.snapshot()]),
    ).not.toMatch(/-secret|private Keychain/);
    expect(db.remoteMappings()[0].remote.state).not.toHaveProperty('azureAccess');
    expect(db.remoteMappings()[0].remote.state).not.toHaveProperty('vercelAccount');
    vi.clearAllMocks();
    const restored = await configure({ azureAccount: null, vercelAccount: null });
    expect(restored.summary?.status).toBe('live');
    assertRequests(remoteService('azure', 'acme'), remoteService('vercel', teamId));
  } finally {
    db.close();
  }
});
