import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { openTracker } from '../packages/tracker';
import { displayRemote } from '../packages/tracker/remote';
import { GitHubAccountUnavailableError, withGitHubDefault } from '../src/domain/github';
import {
  editConnections,
  getConnections,
  remoteConfigPath,
  remoteService,
} from '../src/server/remote-connections';
import { refreshRemotes } from '../src/server/remote-sync';
import { readVersionEndpoint } from '../src/server/version-endpoint';

const security = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFile: security }));
vi.mock('../src/server/version-endpoint', () => ({ readVersionEndpoint: vi.fn() }));

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'acc-github-'));
  vi.stubEnv('ACC_DATA_DIR', dir);
  const db = openTracker(dir);
  onTestFinished(() => {
    db.close();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });
  const commit = 'a'.repeat(40);
  const release = 'b'.repeat(40);
  const ownerService = remoteService('github', 'acme');
  const fallbackService = remoteService('github');
  const teamService = remoteService('github', 'team');
  const tokens = new Map([
    [ownerService, 'scoped-secret'],
    [fallbackService, 'default-secret'],
    [teamService, 'team-secret'],
  ]);
  const fault: { mode?: 'keychain' | 'permissions' } = {};
  const taskId = db.callTool('register_task', { title: 'Release' }).task_id;
  const owners = ['AcMe', 'Other'];
  const endpoints = owners.map((owner) => 'https://version.example.com/' + owner);
  writeFileSync(
    remoteConfigPath(),
    JSON.stringify({
      github: true,
      githubOwners: ['acme', 'team'],
      azure: false,
      vercel: false,
      endpoints,
    }),
  );
  for (const [index, owner] of owners.entries()) {
    const path = '/local/' + owner;
    const link = db.linkRepository(taskId, {
      path,
      mainPath: path,
      repository: 'web',
      linked: false,
      branch: null,
      commit,
      changed: 0,
      upstream: null,
      ahead: null,
      behind: null,
    })!;
    db.configureRemote(link.id, {
      url: 'https://github.com/' + owner + '/web',
      branch: null,
      commit,
      deployment: { provider: 'custom', endpoint: endpoints[index] },
    });
  }
  security.mockImplementation((_command, args, _options, done) => {
    const service = args[2];
    if (fault.mode === 'keychain' && service === ownerService)
      return done(new Error('private Keychain diagnostic'));
    done(null, { stdout: tokens.get(service) + '\n' });
  });
  const github = vi.fn(async (url: URL, init: RequestInit) => {
    const path = url.pathname;
    if (fault.mode === 'permissions' && path.includes('/AcMe/'))
      return new Response(null, { status: 401 });
    if (path.endsWith('/actions/runs')) return Response.json({ workflow_runs: [] });
    if (path.includes('/compare/'))
      return Response.json({ status: 'ahead', merge_base_commit: { sha: commit } });
    return Response.json({ id: 123 });
  });
  vi.stubGlobal('fetch', github);
  vi.mocked(readVersionEndpoint).mockImplementation(async (endpoint) => ({
    repository: 'https://github.com/' + owners[endpoints.indexOf(endpoint)] + '/web',
    sha: release,
    environment: 'production',
    status: 'live',
  }));
  const refresh = async () => {
    await refreshRemotes(
      db,
      db.remoteMappings().map(({ remote }) => remote),
    );
    return db.snapshot().assignments[0].production;
  };
  const checkAccounts = async (defaultService: string, acmeService = ownerService) => {
    github.mockClear();
    security.mockClear();
    expect(await refresh()).toMatchObject({ status: 'live', live: 2, total: 2 });
    expect(security).toHaveBeenCalledTimes(2);
    const compared = new Set<string>();
    for (const [url, init] of github.mock.calls) {
      expect(url.origin).toBe('https://api.github.com');
      expect(init.method).toBe('GET');
      const owner = url.pathname.split('/')[2];
      if (url.pathname.includes('/compare/')) compared.add(owner);
      const service = owner === 'AcMe' ? acmeService : defaultService;
      expect(new Headers(init.headers).get('authorization')).toBe('Bearer ' + tokens.get(service));
    }
    expect(compared).toEqual(new Set(owners));
  };
  const acme = () =>
    db.remoteMappings().find((row) => row.remote.state.config.url.includes('AcMe'))!.remote;
  return { db, github, fault, tokens, refresh, checkAccounts, acme, fallbackService, teamService };
}

it('isolates GitHub failures and keeps exact owner matches when the default account changes', async () => {
  const { db, github, fault, tokens, refresh, checkAccounts, acme, fallbackService, teamService } =
    setup();
  await checkAccounts(fallbackService);
  for (const mode of ['keychain', 'permissions'] as const) {
    fault.mode = mode;
    github.mockClear();
    security.mockClear();
    expect(await refresh()).toEqual({
      status: 'unknown',
      live: 1,
      deployed: 1,
      total: 2,
      checkedAt: expect.any(Number),
    });
    expect(displayRemote(acme().state, Date.now())).toMatchObject({
      stale: true,
      error: expect.any(String),
      deployment: { status: 'unknown' },
    });
    expect(security).toHaveBeenCalledTimes(2);
    expect(github.mock.calls.filter(([url]) => url.pathname.includes('/AcMe/'))).toHaveLength(
      mode === 'keychain' ? 0 : 1,
    );
    const saved = JSON.stringify([db.snapshot(), db.remoteMappings(), getConnections()]);
    expect(saved).not.toContain('private Keychain diagnostic');
    for (const token of tokens.values()) {
      expect(saved).not.toContain(token);
      expect(saved).not.toContain(createHash('sha256').update(token).digest('hex'));
    }
  }
  fault.mode = undefined;
  await checkAccounts(fallbackService);
  editConnections((settings) => withGitHubDefault(settings, 'team'));
  await checkAccounts(teamService);
  editConnections((settings) => withGitHubDefault(settings, null));
  await checkAccounts(fallbackService);
});

it('uses a folder account for Git and comparison reads until automatic selection is restored', async () => {
  const { db, acme, checkAccounts, fallbackService, teamService } = setup();
  const {
    id,
    state: { config },
  } = acme();
  db.configureRemote(id, config, { owner: 'team' });
  db.configureRemote(id, config);
  await checkAccounts(fallbackService, teamService);
  editConnections((settings) => withGitHubDefault(settings, 'team'));
  db.configureRemote(id, config, { owner: null });
  await checkAccounts(teamService, fallbackService);
  db.configureRemote(id, config, null);
  await checkAccounts(teamService);
});

it.each(['removed', 'unreadable'] as const)(
  'isolates a %s folder account without retrying another credential',
  async (mode) => {
    const { db, acme, github, fault, refresh, checkAccounts, fallbackService, teamService } =
      setup();
    const {
      id,
      state: { config },
    } = acme();
    const removed = mode === 'removed';
    db.configureRemote(id, config, { owner: removed ? 'team' : 'acme' });
    await checkAccounts(fallbackService, removed ? teamService : undefined);
    if (removed) editConnections((settings) => ({ ...settings, githubOwners: ['acme'] }));
    else fault.mode = 'keychain';
    github.mockClear();
    security.mockClear();
    expect(await refresh()).toMatchObject({ status: 'unknown', live: 1, total: 2 });
    expect(displayRemote(acme().state, Date.now())).toMatchObject({
      error: new GitHubAccountUnavailableError().message,
      stale: true,
      deployment: { status: 'unknown' },
    });
    expect(security).toHaveBeenCalledTimes(removed ? 1 : 2);
    expect(github.mock.calls.some(([url]) => url.pathname.includes('/AcMe/'))).toBe(false);
    fault.mode = undefined;
    db.configureRemote(id, config, null);
    await checkAccounts(fallbackService);
  },
);
