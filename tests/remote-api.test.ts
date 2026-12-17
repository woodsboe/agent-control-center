import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openTracker, type Tracker } from '../packages/tracker';
import { POST } from '../src/app/api/remote/route';
import {
  remoteStaleMs,
  type AzureReleaseConfig,
  type DeploymentEvidence,
  type RemoteConfig,
  type RemoteDetails,
  type RemoteGit,
} from '../src/domain/remote';
import { azureReleaseOptions } from '../src/server/azure-releases';
import { verifyDeployment } from '../src/server/deployments';
import { getConnections, readRemoteToken } from '../src/server/remote-connections';
import {
  containsCommit,
  localRemote,
  readRemote,
  RemoteGitError,
  resolveBranch,
} from '../src/server/remote-git';
import { pollRemotes } from '../src/server/remote-sync';

vi.mock(import('../src/server/remote-git'), async (original) => ({
  ...(await original()),
  localRemote: vi.fn(),
  readRemote: vi.fn(),
  resolveBranch: vi.fn(),
  containsCommit: vi.fn(),
}));
vi.mock('../src/server/azure-releases', () => ({ azureReleaseOptions: vi.fn() }));
vi.mock(import('../src/server/deployments'), async (original) => ({
  ...(await original()),
  verifyDeployment: vi.fn(),
}));
vi.mock('../src/server/remote-connections', () => ({
  readRemoteToken: vi.fn(),
  getConnections: vi.fn(),
  isAllowedEndpoint: () => false,
}));

const host = '127.0.0.1:4120';
const connections = { github: true, vercel: true, azure: false, endpoints: [] };
const origin = 'http://' + host;
const url = 'https://github.com/acme/web';
const commit = 'a'.repeat(40);
const merge = 'b'.repeat(40);
const config: RemoteConfig = {
  url,
  commit,
  branch: 'feature',
  deployment: { provider: 'vercel', projectId: 'prj_web', domain: 'web.example.com' },
};
const release: AzureReleaseConfig = {
  provider: 'azure-releases',
  organization: 'studio',
  project: 'Shop.Web',
  definitionId: 17,
  artifactAlias: '_Backend',
  productionEnvironmentId: 55,
};
const checkout = {
  repository: 'web',
  path: '/local/web',
  mainPath: '/local/web',
  linked: false,
  branch: config.branch,
  commit,
  changed: 0,
  upstream: null,
  ahead: null,
  behind: null,
};
const pr: NonNullable<RemoteGit['pr']> = {
  number: 10,
  head: commit,
  branch: 'feature',
  state: 'merged',
  mergeCommit: merge,
  url: url + '/pull/10',
  review: 'approved',
};
const git = vi.mocked(readRemote);
const verify = vi.mocked(verifyDeployment);
let dir: string, db: Tracker, taskId: string, id: string;

function post(body: unknown, extra: Record<string, string> = {}) {
  return POST(
    new Request(origin + '/api/remote', {
      method: 'POST',
      headers: { host, origin, 'content-type': 'application/json', ...extra },
      body: JSON.stringify(body),
    }),
  );
}
async function request(
  action: string,
  extra: Record<string, unknown> = {},
): Promise<RemoteDetails> {
  const response = await post({ action, taskId, ...extra });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  return response.json();
}
function configure(changes: Partial<RemoteConfig> = {}, link = id) {
  return request('configure', { id: link, config: { ...config, ...changes } });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'acc-remote-'));
  vi.stubEnv('ACC_DATA_DIR', dir);
  db = openTracker(dir);
  taskId = db.callTool('register_task', { title: 'Release' }).task_id;
  id = db.linkRepository(taskId, checkout)!.id;
  vi.mocked(localRemote).mockResolvedValue({ provider: 'github', url });
  vi.mocked(getConnections).mockReturnValue(connections);
  vi.mocked(readRemoteToken).mockImplementation(async (provider) => provider + '-secret');
  git.mockResolvedValue({ repositoryId: '123', branchCommit: merge });
  verify.mockImplementation(async ({ config, targetSha }) => ({
    targetSha,
    releaseSha: targetSha,
    checkedAt: Date.now(),
    detail: 'Check',
    status:
      config.provider === 'none'
        ? 'excluded'
        : config.provider === 'unconfigured'
          ? 'unknown'
          : targetSha
            ? 'live'
            : 'pending',
  }));
});
afterEach(() => {
  db.close();
  vi.resetAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

it('limits setup and suggestions to local requests and linked paths, with no credential or provider reads', async () => {
  const body = { action: 'configure', taskId, id, config };
  expect((await post(body, { origin: 'https://other.example' })).status).toBe(403);
  expect((await post(body, { 'content-type': 'text/plain' })).status).toBe(415);
  expect(
    (await post({ ...body, taskId: db.callTool('register_task', { title: 'Other' }).task_id }))
      .status,
  ).toBe(404);
  expect((await post({ ...body, path: '/anywhere' })).status).toBe(400);
  for (const invalid of [
    { url: 'https://example.com/acme/web' },
    { url: 'https://user:token@github.com/acme/web' },
    { url: url + '?token=private' },
    { url: url + '#fragment' },
    { url: 'git@github.com:acme/web' },
    { pr: 0 },
    { branch: '../other' },
    { commit: '1234567' },
    { commit: null },
    { commit: '0'.repeat(40) },
    { token: 'secret' },
    { deployment: { provider: 'custom', endpoint: 'https://unlisted.example.com/version' } },
  ])
    expect((await post({ ...body, config: { ...config, ...invalid } })).status).toBe(400);
  expect(db.remoteMappings()).toHaveLength(0);
  expect(await request('details')).toEqual({
    remotes: {
      [id]: {
        suggestion: { provider: 'github', url },
        githubAccess: { source: 'default', owner: null },
      },
    },
  });
  expect(localRemote).toHaveBeenCalledExactlyOnceWith(checkout.path);
  expect(await (await post({ action: 'connections' })).json()).toEqual({
    connections: { github: true, vercel: true, azure: false, endpoints: [] },
  });
  expect(readRemoteToken).not.toHaveBeenCalled();
  expect(git).not.toHaveBeenCalled();
});

it('resolves current labels once per details request without credentials, network or evidence changes', async () => {
  await configure();
  const before = db.remoteMappings(taskId);
  const suggested = db.linkRepository(taskId, {
    ...checkout,
    path: '/worktrees/feature',
    linked: true,
  })!;
  const azure = db.linkRepository(taskId, {
    ...checkout,
    path: '/local/service',
    mainPath: '/local/service',
  })!;
  vi.mocked(localRemote).mockImplementation(async (path) =>
    path === '/local/service'
      ? { provider: 'azure' as const, url: 'https://dev.azure.com/acme/shop/_git/api' }
      : { provider: 'github' as const, url: 'https://github.com/other/web' },
  );
  vi.clearAllMocks();
  vi.mocked(getConnections).mockReturnValueOnce({
    ...connections,
    githubOwners: ['acme'],
    githubNames: [
      { owner: 'acme', name: 'Renamed' },
      { owner: null, name: 'Personal' },
    ],
  });
  const details = await request('details');
  expect(getConnections).toHaveBeenCalledTimes(1);
  expect(details.remotes[id].githubAccess).toEqual({
    source: 'owner',
    owner: 'acme',
    name: 'Renamed',
  });
  expect(details.remotes[suggested.id].githubAccess).toEqual({
    source: 'default',
    owner: null,
    name: 'Personal',
  });
  expect(details.remotes[azure.id]).not.toHaveProperty('githubAccess');
  expect(details.remotes[azure.id].azureAccess).toEqual({ source: 'none' });
  expect(details.remotes[id].vercelAccess).toEqual({ source: 'default', owner: null });
  expect(details.remotes[suggested.id]).not.toHaveProperty('vercelAccess');
  vi.mocked(getConnections).mockImplementationOnce(() => {
    throw new Error('private settings detail');
  });
  const unavailable = await request('details');
  expect(getConnections).toHaveBeenCalledTimes(2);
  expect(unavailable.remotes[id]).toMatchObject({
    githubAccess: { source: 'unknown' },
    deployment: details.remotes[id].deployment,
  });
  expect(unavailable.remotes[suggested.id].githubAccess).toEqual({ source: 'unknown' });
  expect(unavailable.remotes[azure.id]).toEqual({
    ...details.remotes[azure.id],
    azureAccess: { source: 'unknown' },
  });
  expect(unavailable.remotes[id].vercelAccess).toEqual({ source: 'unknown' });
  expect(JSON.stringify(unavailable)).not.toContain('private settings detail');
  expect(db.remoteMappings(taskId)).toEqual(before);
  expect(before[0].remote.state).not.toHaveProperty('githubAccess');
  expect(readRemoteToken).not.toHaveBeenCalled();
  expect(git).not.toHaveBeenCalled();
  expect(verify).not.toHaveBeenCalled();
});

it('shares the project account across linked worktrees and assignments, keeping separate clones independent', async () => {
  vi.mocked(getConnections).mockReturnValue({ ...connections, githubOwners: ['studio'] });
  const worktree = db.linkRepository(taskId, {
    ...checkout,
    path: '/worktrees/feature',
    linked: true,
  })!;
  const clone = db.linkRepository(taskId, {
    ...checkout,
    path: '/other/web',
    mainPath: '/other/web',
  })!;
  const second = db.callTool('register_task', { title: 'Second assignment' }).task_id;
  const sibling = db.linkRepository(second, checkout)!;
  const selected = await request('configure', { id, config, githubAccount: { owner: 'Studio' } });
  const account = { owner: 'studio' };
  expect(selected.remotes[id].githubAccount).toEqual(account);
  expect(selected.remotes[id].config).toEqual(config);
  expect(db.remoteMappings(taskId)[0].remote.state).not.toHaveProperty('githubAccount');
  expect(readRemoteToken).toHaveBeenCalledWith('github', 'acme', account);
  expect(selected.remotes[worktree.id]).toEqual({
    suggestion: { provider: 'github', url },
    githubAccount: account,
    githubAccess: { source: 'project', owner: 'studio' },
  });
  expect(selected.remotes[clone.id]).not.toHaveProperty('githubAccount');
  expect((await request('details', { taskId: second })).remotes[sibling.id].githubAccount).toEqual(
    account,
  );
  const kept = await configure({ branch: 'feature-two' });
  expect(kept.remotes[id].githubAccount).toEqual(account);
  const separate = await request('configure', {
    id: clone.id,
    config,
    githubAccount: { owner: null },
  });
  expect(separate.remotes[clone.id].githubAccount).toEqual({ owner: null });
  expect(separate.remotes[id].githubAccount).toEqual(account);
  expect(readRemoteToken).toHaveBeenCalledWith('github', 'acme', { owner: null });
  const cleared = await request('configure', { id: worktree.id, config, githubAccount: null });
  expect(cleared.remotes[id]).not.toHaveProperty('githubAccount');
  expect(cleared.remotes[worktree.id]).not.toHaveProperty('githubAccount');
  expect(cleared.remotes[clone.id].githubAccount).toEqual({ owner: null });
  expect((await request('details', { taskId: second })).remotes[sibling.id]).not.toHaveProperty(
    'githubAccount',
  );
});

it('rejects invalid and cross-provider project selections before any provider or mapping writes', async () => {
  const body = { action: 'configure', taskId, id, config };
  const azure = { ...config, url: 'https://dev.azure.com/acme/commercial/_git/web' };
  for (const githubAccount of [
    'studio',
    false,
    {},
    { owner: 'missing' },
    { owner: '@owner' },
    { owner: null, token: 'secret' },
    { owner: 12 },
  ])
    expect((await post({ ...body, githubAccount })).status).toBe(400);
  for (const githubAccount of [null, { owner: null }])
    expect((await post({ ...body, config: azure, githubAccount })).status).toBe(400);
  expect(
    (await post({ ...body, config: { ...config, githubAccount: { owner: null } } })).status,
  ).toBe(400);
  expect(
    (await post({ ...body, mainPath: '/other/project', githubAccount: { owner: null } })).status,
  ).toBe(400);
  const foreign = db.callTool('register_task', { title: 'Other' }).task_id;
  expect((await post({ ...body, taskId: foreign, githubAccount: { owner: null } })).status).toBe(
    404,
  );
  vi.mocked(getConnections).mockReturnValue({
    ...connections,
    github: false,
    githubOwners: ['studio'],
    githubDefaultOwner: 'studio',
  });
  expect((await post({ ...body, githubAccount: { owner: null } })).status).toBe(400);
  expect(db.githubAccount(id)).toBeUndefined();
  expect(db.remoteMappings(taskId)).toHaveLength(0);
  expect(readRemoteToken).not.toHaveBeenCalled();
  expect(git).not.toHaveBeenCalled();
});

it('shows removed project selections until the user clears or replaces them', async () => {
  vi.mocked(getConnections).mockReturnValue({ ...connections, githubOwners: ['studio'] });
  await request('configure', { id, config, githubAccount: { owner: 'studio' } });
  vi.mocked(getConnections).mockReturnValue(connections);
  vi.mocked(readRemoteToken).mockClear();
  expect((await request('details')).remotes[id]).toMatchObject({
    githubAccount: { owner: 'studio' },
    githubAccess: { source: 'project', owner: 'studio', unavailable: true },
  });
  const refused = await post({ action: 'configure', taskId, id, config });
  expect(refused.status).toBe(400);
  expect(await refused.json()).toEqual({
    error: 'Project GitHub account is unavailable. Edit tracking to choose another account.',
  });
  expect(readRemoteToken).not.toHaveBeenCalled();
  const restored = await request('configure', { id, config, githubAccount: null });
  expect(restored.remotes[id]).not.toHaveProperty('githubAccount');
  expect(readRemoteToken).toHaveBeenCalledWith('github', 'acme');
});

it('validates all applicable provider choices before saving either project preference', async () => {
  const azureConfig = { ...config, url: 'https://dev.azure.com/Acme/shop/_git/web' };
  const body = { action: 'configure', taskId, id, config: azureConfig };
  const azureAccount = { owner: 'work' };
  const vercelAccount = { owner: 'team_A' };
  const settings = { ...connections, azureOwners: ['work'], vercelOwners: ['team_A'] };
  vi.mocked(getConnections).mockReturnValue(settings);
  for (const change of [
    { config, azureAccount },
    { config, azureAccount: null },
    { config: { ...azureConfig, deployment: { provider: 'none' } }, vercelAccount },
    { config: { ...azureConfig, deployment: { provider: 'none' } }, vercelAccount: null },
    { azureAccount: { owner: null }, vercelAccount },
    { azureAccount: { owner: '../work' } },
    { azureAccount: { owner: 'work', token: 'private' } },
    { azureAccount, vercelAccount: { owner: 'team_a' } },
    { azureAccount, vercelAccount: { owner: 'missing' } },
    { azureAccount, vercelAccount: 'team_A' },
    { config: { ...azureConfig, vercelAccount } },
  ])
    expect((await post({ ...body, ...change })).status).toBe(400);
  expect(db.providerAccounts(id)).toEqual({});
  expect(db.remoteMappings(taskId)).toHaveLength(0);
  expect(readRemoteToken).not.toHaveBeenCalled();

  await request('configure', {
    id,
    config: azureConfig,
    azureAccount: { owner: 'Work' },
    vercelAccount,
  });
  vi.mocked(getConnections).mockReturnValue(connections);
  vi.mocked(readRemoteToken).mockClear();
  const removed = (await request('details')).remotes[id];
  expect(removed.azureAccess).toEqual({ source: 'project', owner: 'work', unavailable: true });
  expect(removed.vercelAccess).toEqual({ source: 'project', owner: 'team_A', unavailable: true });
  expect((await post(body)).status).toBe(400);
  expect((await post({ ...body, azureAccount: null })).status).toBe(400);
  expect(db.providerAccounts(id)).toEqual({ azure: azureAccount, vercel: vercelAccount });
  expect(readRemoteToken).not.toHaveBeenCalled();
  // Hidden preferences must not block or affect a different provider.
  const switched = (await configure({ deployment: { provider: 'none' } })).remotes[id];
  expect(switched).toMatchObject({ azureAccount, vercelAccount });
  expect(switched).not.toHaveProperty('azureAccess');
  expect(switched).not.toHaveProperty('vercelAccess');
  expect(readRemoteToken).toHaveBeenCalledExactlyOnceWith('github', 'acme');
  await request('configure', { id, config: azureConfig, azureAccount: null, vercelAccount: null });
  expect(db.providerAccounts(id)).toEqual({});
});

it('pins the assignment SHA independently of the current checkout and remote tips, and exposes only counts in snapshots', async () => {
  const first = await configure({ url: url + '.git' });
  expect(first.remotes[id].config).toEqual(config);
  expect(first.summary).toMatchObject({ status: 'live', live: 1, total: 1 });
  db.refreshRepository(id, { ...checkout, branch: 'main', commit: merge });
  await request('refresh');
  expect(git).toHaveBeenLastCalledWith(
    { provider: 'github', url },
    { branch: 'feature', commit, pr: undefined },
    'github-secret',
    expect.any(AbortSignal),
  );
  const evidence = verify.mock.calls.at(-1)![0];
  expect(evidence).toMatchObject({
    repository: url,
    repositoryId: '123',
    targetSha: commit,
    token: 'vercel-secret',
  });
  await evidence.contains(commit, merge);
  expect(containsCommit).toHaveBeenCalledWith(
    { provider: 'github', url },
    commit,
    merge,
    'github-secret',
    expect.any(AbortSignal),
  );
  const snapshot = db.snapshot();
  expect(snapshot.assignments[0].production).toMatchObject({ status: 'live', live: 1, total: 1 });
  expect(JSON.stringify(snapshot)).not.toMatch(/github|feature|local\/web|secret|example\.com/);
  expect(JSON.stringify([first, db.remoteMappings()])).not.toContain('secret');
  await request('remove', { id });
  expect(db.remoteMappings()).toHaveLength(0);
  expect(db.repository(id)).toBeDefined();
  expect(db.snapshot().assignments[0].production).toBeUndefined();
});

it('discovers Azure Release options read-only with the chosen account and sanitized failures', async () => {
  const azureAccount = { owner: 'work' };
  const query = {
    action: 'azureReleaseOptions',
    organization: 'Studio',
    project: release.project,
    azureAccount,
  };
  for (const invalid of [
    { organization: '../org' },
    { project: '..' },
    { project: 'a/b' },
    { project: ' %2F' },
    { definitionId: 0 },
    { azureAccount: { owner: '../work' } },
    { token: 'private' },
  ])
    expect((await post({ ...query, ...invalid })).status).toBe(400);
  expect((await post(query, { origin: 'https://remote.example' })).status).toBe(403);
  expect(readRemoteToken).not.toHaveBeenCalled();
  const options = vi.mocked(azureReleaseOptions);
  const pipelines = [{ id: 17, name: 'App' }];
  options
    .mockResolvedValueOnce({ pipelines })
    .mockResolvedValueOnce({ artifacts: ['_App'], environments: [] });
  const first = await post(query);
  expect(first.headers.get('cache-control')).toBe('private, no-store');
  expect(await first.json()).toEqual({ pipelines });
  expect(readRemoteToken).toHaveBeenCalledWith('azure', 'studio', azureAccount);
  expect(await (await post({ ...query, definitionId: 17 })).json()).toEqual({
    artifacts: ['_App'],
    environments: [],
  });
  expect(options).toHaveBeenLastCalledWith(
    {
      organization: 'studio',
      project: release.project,
      definitionId: 17,
      azureAccount,
    },
    'azure-secret',
    expect.any(AbortSignal),
  );
  options.mockRejectedValueOnce(new Error('private body'));
  const failed = await post(query);
  expect(failed.status).toBe(502);
  expect(await failed.text()).not.toContain('private');
  vi.mocked(readRemoteToken).mockResolvedValueOnce(undefined);
  expect((await post({ ...query, azureAccount: null })).status).toBe(400);
  expect(options).toHaveBeenCalledTimes(3);
  expect(db.remoteMappings()).toHaveLength(0);
  expect(db.providerAccounts(id)).toEqual({});
});

it('pins the authenticated branch tip on save and never auto-matches a PR or silently advances', async () => {
  const pin = vi.mocked(resolveBranch);
  const githubAccount = { owner: 'team' };
  vi.mocked(getConnections).mockReturnValue({ ...connections, githubOwners: ['team'] });
  const branch = {
    ...config,
    trackBranch: true,
    commit: null,
    branch: 'release/Web',
    deployment: release,
  };
  const body = { action: 'configure', taskId, id, config: branch, githubAccount };
  for (const invalid of [{ branch: null }, { pr: 2 }, { commit }, { branch: '../other' }])
    expect((await post({ ...body, config: { ...branch, ...invalid } })).status).toBe(400);
  expect(pin).not.toHaveBeenCalled();
  pin.mockRejectedValueOnce(new RemoteGitError('branch'));
  expect((await post(body)).status).toBe(400);
  expect(db.githubAccount(id)).toBeUndefined();
  expect(db.remoteMappings()).toHaveLength(0);
  pin.mockResolvedValueOnce(commit);
  const first = await request('configure', { id, config: branch, githubAccount });
  expect(readRemoteToken).toHaveBeenCalledWith('github', 'acme', githubAccount);
  expect(pin).toHaveBeenLastCalledWith(
    { provider: 'github', url },
    branch.branch,
    'github-secret',
    expect.any(AbortSignal),
  );
  const saved = first.remotes[id].config!;
  expect(saved).toEqual({ ...branch, commit });
  expect(git.mock.calls.at(-1)![1]).toEqual({ branch: null, commit });
  await request('refresh');
  expect(verify.mock.calls.at(-1)![0].targetSha).toBe(commit);
  await configure({ ...saved, deployment: { ...release, definitionId: 20 } });
  expect(pin).toHaveBeenCalledTimes(2);
  expect((await post({ ...body, config: { ...saved, branch: 'other' } })).status).toBe(400);
  pin.mockResolvedValueOnce(merge);
  expect((await configure(branch)).remotes[id].config?.commit).toBe(merge);
  expect(verify.mock.calls.at(-1)![0].targetSha).toBe(merge);
});

it('distinguishes a missing GitHub repository or PR from a pending Azure release', async () => {
  git.mockRejectedValueOnce(new RemoteGitError('missing'));
  const { remotes } = await configure({ deployment: release, pr: 10 });
  expect(remotes[id].error).toContain('GitHub account access');
  expect(remotes[id].deployment).toBeUndefined();
  expect(verify).not.toHaveBeenCalled();
  expect(readRemoteToken).toHaveBeenCalledTimes(1);
});

it('keeps Azure Releases credentials separate from GitHub merge and comparison credentials', async () => {
  const githubAccount = { owner: 'team' };
  const azureAccount = { owner: 'work' };
  vi.mocked(getConnections).mockReturnValue({
    ...connections,
    githubOwners: ['team'],
    azureOwners: ['work'],
  });
  const setup = {
    id,
    config: { ...config, deployment: release, pr: 10 },
    githubAccount,
    azureAccount,
  };
  git.mockResolvedValueOnce({ pr, repositoryId: '123' });
  const first = await request('configure', setup);
  expect(first.remotes[id]).toMatchObject({
    githubAccess: { source: 'project', owner: 'team' },
    azureReleaseAccess: { source: 'project', owner: 'work' },
  });
  expect(first.remotes[id]).not.toHaveProperty('azureAccess');
  expect(readRemoteToken).toHaveBeenCalledWith('azure', 'studio', azureAccount);
  expect(verify.mock.calls[0][0]).toMatchObject({
    config: release,
    repositoryId: '123',
    targetSha: merge,
    token: 'azure-secret',
  });
  await verify.mock.calls[0][0].contains(merge, commit);
  expect(containsCommit).toHaveBeenCalledWith(
    { provider: 'github', url },
    merge,
    commit,
    'github-secret',
    expect.any(AbortSignal),
  );
  expect(JSON.stringify([first, db.remoteMappings()])).not.toContain('secret');
  vi.mocked(readRemoteToken).mockClear();
  git.mockResolvedValueOnce({ pr: { ...pr, state: 'open' } });
  await request('refresh');
  expect(readRemoteToken).toHaveBeenCalledExactlyOnceWith('github', 'acme', githubAccount);
  expect(verify.mock.calls.at(-1)![0].targetSha).toBeUndefined();
});

it('uses organization matching independently for Azure Git and Azure Releases', async () => {
  const repo = 'https://dev.azure.com/Source/web/_git/app';
  vi.mocked(getConnections).mockReturnValue({ ...connections, azureOwners: ['source', 'studio'] });
  vi.mocked(readRemoteToken).mockImplementation(async (_provider, org) => org + '-fixture');
  const first = await configure({ url: repo, deployment: release });
  expect(git.mock.calls[0][2]).toBe('source-fixture');
  expect(verify.mock.calls[0][0].token).toBe('studio-fixture');
  expect(first.remotes[id]).toMatchObject({
    azureAccess: { source: 'owner', owner: 'source' },
    azureReleaseAccess: { source: 'owner', owner: 'studio' },
  });
  await configure({ url: repo, deployment: { ...release, organization: 'Source' } });
  expect(verify.mock.calls.at(-1)![0].token).toBe('source-fixture');
});

it('groups identical Azure Release destinations and masks expired or superseded environment evidence', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const worktree = db.linkRepository(taskId, {
    ...checkout,
    path: '/worktrees/feature',
    linked: true,
  })!;
  const proof: DeploymentEvidence = {
    status: 'deployed',
    checkedAt: Date.now(),
    targetSha: commit,
    detail: 'Production succeeded.',
    azureRelease: {
      pipeline: 'App',
      environments: [{ id: 55, name: 'Production', status: 'released' }],
    },
  };
  verify.mockResolvedValue(proof);
  vi.mocked(getConnections).mockReturnValue({ ...connections, azureOwners: ['work'] });
  await configure({ deployment: release });
  const same = await configure({ deployment: release }, worktree.id);
  expect(same.summary).toEqual({ status: 'deployed', live: 0, total: 1, checkedAt: Date.now() });
  for (const change of [
    { definitionId: 18 },
    { artifactAlias: '_App' },
    { productionEnvironmentId: 54 },
    { project: 'Site' },
    { organization: 'other' },
  ])
    expect(
      (await configure({ deployment: { ...release, ...change } }, worktree.id)).summary?.total,
    ).toBe(2);
  const changed = await request('configure', {
    id: worktree.id,
    config: { ...config, deployment: release },
    azureAccount: { owner: 'work' },
  });
  expect(changed.remotes[id].deployment).toBeUndefined();
  expect(changed.summary?.status).toBe('unknown');
  expect(verify.mock.calls.at(-1)![0].previous).toBeUndefined();
  expect(changed.remotes[worktree.id].deployment?.azureRelease).toEqual(proof.azureRelease);
  await request('refresh');
  expect(verify.mock.calls.slice(-2).map(([input]) => input.previous)).toEqual(
    expect.arrayContaining([undefined, proof]),
  );
  expect((await request('details')).summary?.status).toBe('deployed');
  vi.setSystemTime(Date.now() + remoteStaleMs);
  const stale = await request('details');
  expect(stale.summary?.status).toBe('unknown');
  expect(stale.remotes[id].deployment).not.toHaveProperty('azureRelease');
  expect(JSON.stringify(db.snapshot())).not.toContain('Production succeeded.');
});

it('requires a verified merge for a selected PR, including after a squash or new pushes', async () => {
  git.mockResolvedValueOnce({ pr });
  expect((await configure()).remotes[id].deployment?.targetSha).toBe(merge);
  git.mockResolvedValueOnce({ pr: { ...pr, head: merge } });
  const changed = await request('refresh');
  expect(git.mock.calls.at(-1)![1].pr).toBe(pr.number);
  expect(changed.remotes[id].git?.ambiguous).toBe(true);
  expect(changed.summary?.status).toBe('pending');
  for (const result of [
    { ambiguous: true },
    { pr: { ...pr, head: merge } },
    { pr: { ...pr, branch: 'other' } },
    { pr: { ...pr, state: 'open' as const } },
    { pr: { ...pr, mergeCommit: undefined } },
  ]) {
    git.mockResolvedValueOnce(result);
    expect((await request('refresh')).summary?.status).toBe('pending');
  }
  expect((await configure({ pr: 10 })).summary?.status).toBe('pending');
  git.mockResolvedValueOnce({ pr: { ...pr, head: 'd'.repeat(40) } });
  expect((await configure({ pr: 10, commit: null })).remotes[id].deployment?.targetSha).toBe(merge);
  expect(
    vi.mocked(readRemoteToken).mock.calls.filter(([provider]) => provider === 'vercel'),
  ).toHaveLength(2);
});

it('counts distinct services, requires every mapped revision, and honors explicit exclusions', async () => {
  const worktree = db.linkRepository(taskId, {
    ...checkout,
    path: '/worktrees/web',
    linked: true,
  })!;
  const api = db.linkRepository(taskId, { ...checkout, path: '/api', mainPath: '/api' })!;
  expect((await configure()).summary).toMatchObject({ status: 'unknown', live: 1, total: 2 });
  expect(
    (
      await configure(
        { url: 'https://github.com/acme/api', deployment: { provider: 'none' } },
        api.id,
      )
    ).summary,
  ).toMatchObject({ status: 'live', live: 1, total: 1 });
  git.mockResolvedValueOnce({ ambiguous: true });
  expect((await configure({ commit: 'c'.repeat(40) }, worktree.id)).summary).toMatchObject({
    status: 'pending',
    live: 0,
    total: 1,
  });
  expect((await request('refresh')).summary).toMatchObject({ status: 'live', live: 1, total: 1 });
  expect(
    (
      await configure(
        { deployment: { provider: 'vercel', projectId: 'prj_two', domain: 'two.example.com' } },
        worktree.id,
      )
    ).summary,
  ).toMatchObject({ status: 'live', live: 2, total: 2 });
  db.unlinkRepository(taskId, worktree.id);
  db.unlinkRepository(taskId, id);
  expect((await request('details')).summary).toEqual({ status: 'excluded', live: 0, total: 0 });
  expect(db.remoteMappings()).toHaveLength(1);
});

it('downgrades old or failed checks, retaining proof only for the same revision and deployment', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const first = await configure();
  expect(first.summary?.checkedAt).toBe(Date.now());
  vi.setSystemTime(Date.now() + remoteStaleMs);
  expect(db.snapshot().assignments[0].production).toEqual({ status: 'unknown', live: 0, total: 1 });
  expect((await request('details')).remotes[id]).toMatchObject({
    stale: true,
    deployment: { status: 'unknown' },
  });
  expect(git).toHaveBeenCalledTimes(1);
  await configure();
  expect(verify.mock.calls.at(-1)![0].previous?.status).toBe('live');
  git.mockRejectedValueOnce(new RemoteGitError('auth'));
  const failed = await request('refresh');
  expect(failed.remotes[id]).toMatchObject({
    error: expect.stringMatching(/permissions/),
    stale: true,
    deployment: { status: 'unknown' },
  });
  expect(failed.summary?.status).toBe('unknown');
  verify.mockRejectedValueOnce(new Error('private response body'));
  git.mockResolvedValueOnce({ branchCommit: 'd'.repeat(40) });
  const unavailable = await request('refresh');
  expect(JSON.stringify(unavailable)).not.toContain('private response body');
  expect(unavailable.remotes[id].git?.branchCommit).toBe('d'.repeat(40));
  expect(unavailable.remotes[id].deployment?.status).toBe('unknown');
  expect((await request('refresh')).summary?.status).toBe('live');
  expect(verify.mock.calls.at(-1)![0].previous?.status).toBe('live');
  git.mockResolvedValueOnce({ pr });
  await request('refresh');
  expect(verify.mock.calls.at(-1)![0].previous).toBeUndefined();
  git.mockResolvedValueOnce({ pr });
  await configure({
    deployment: { provider: 'vercel', domain: 'elsewhere.example.com', projectId: 'prj_other' },
  });
  expect(verify.mock.calls.at(-1)![0].previous).toBeUndefined();
});

it('shares simultaneous work, keeps polling completed assignments and discards results superseded by edits', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  await configure();
  const assignment = db.snapshot().assignments[0];
  db.completeAssignment(taskId, assignment.updatedAt);
  const completed = db.snapshot().assignments[0];
  await pollRemotes(db);
  expect(git).toHaveBeenCalledTimes(1);
  vi.setSystemTime(Date.now() + 5 * 60_000);
  const pending = Promise.withResolvers<RemoteGit>();
  git.mockReturnValueOnce(pending.promise);
  const polling = Promise.all([pollRemotes(db), pollRemotes(db)]);
  await Promise.resolve();
  expect(git).toHaveBeenCalledTimes(2);
  await configure({ deployment: { provider: 'none' } });
  pending.resolve({ pr });
  await polling;
  expect((await request('details')).summary?.status).toBe('excluded');
  expect(db.snapshot().assignments[0]).toMatchObject({
    completedAt: completed.completedAt,
    updatedAt: completed.updatedAt,
  });
  expect(db.snapshot().runs[0].stage).toBe('completed');
  const old = db.remoteMappings()[0].remote;
  db.unlinkRepository(taskId, id);
  expect(db.saveRemote(old, old.state)).toBe(false);
  expect(db.remoteMappings()).toHaveLength(0);
});

it.each(['github', 'azure'] as const)(
  'respects %s backoff without blocking the other provider',
  async (provider) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const azure = 'https://dev.azure.com/acme/commercial/_git/web';
    const blocked = provider === 'github' ? url : azure;
    const retryAt = Date.now() + 60_000;
    git.mockRejectedValueOnce(new RemoteGitError('rate_limit', retryAt));
    expect((await configure({ url: blocked })).remotes[id].error).toMatch(/rate limiting/);
    expect((await request('refresh')).summary?.status).toBe('unknown');
    expect(git).toHaveBeenCalledTimes(1);
    const other = await configure({ url: provider === 'github' ? azure : url });
    expect(other.summary?.status).toBe('live');
    expect(readRemoteToken).toHaveBeenCalledWith('azure', 'acme');
    expect(readRemoteToken).toHaveBeenCalledWith('vercel', undefined, undefined);
    expect(git).toHaveBeenCalledTimes(2);
    vi.setSystemTime(retryAt + 1);
    expect((await configure({ url: blocked })).summary?.status).toBe('live');
    expect(git).toHaveBeenCalledTimes(3);
  },
);

it('keeps Azure DevOps rate limits isolated across tokens and shared across organizations using the same token', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const reset = Date.now() + 60_000;
  const azure = (org: string) => 'https://dev.azure.com/' + org + '/shop/_git/web';
  vi.mocked(readRemoteToken).mockImplementation(async (provider, owner) =>
    provider === 'azure' && owner !== 'independent' ? 'shared' : provider + '-separate',
  );
  git.mockRejectedValueOnce(new RemoteGitError('rate_limit', reset));
  expect((await configure({ url: azure('acme') })).remotes[id].error).toMatch(/rate limiting/);
  expect((await configure({ url: azure('other') })).summary?.status).toBe('unknown');
  expect(git).toHaveBeenCalledTimes(1);
  expect((await configure({ url: azure('Independent') })).summary?.status).toBe('live');
  vi.setSystemTime(reset + 1);
  expect((await configure({ url: azure('acme') })).summary?.status).toBe('live');
  expect(git.mock.calls.map((call) => call[2])).toEqual(['shared', 'azure-separate', 'shared']);
});

it('isolates GitHub compare rate limits by credential across owners, rotation and anonymous access', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const reset = Date.now() + 60_000;
  const tokens = new Map([
    ['acme', 'shared'],
    ['other', 'shared'],
    ['independent', 'separate'],
  ]);
  vi.mocked(readRemoteToken).mockImplementation(async (provider, owner) =>
    provider === 'github' ? tokens.get(owner!) : provider + '-secret',
  );
  vi.mocked(containsCommit).mockRejectedValueOnce(new RemoteGitError('rate_limit', reset));
  verify.mockImplementationOnce(async ({ contains }) => {
    await contains(commit, merge);
    throw new Error('Expected the comparison to fail.');
  });
  expect((await configure({ url: 'https://github.com/AcMe/web' })).remotes[id].error).toMatch(
    /rate limiting/,
  );
  expect(readRemoteToken).toHaveBeenCalledWith('github', 'acme');
  expect(containsCommit).toHaveBeenCalledWith(
    { provider: 'github', url: 'https://github.com/AcMe/web' },
    commit,
    merge,
    'shared',
    expect.any(AbortSignal),
  );
  expect((await configure({ url: 'https://github.com/other/api' })).summary?.status).toBe(
    'unknown',
  );
  expect((await request('refresh')).summary?.status).toBe('unknown');
  expect(git).toHaveBeenCalledTimes(1);
  expect((await configure({ url: 'https://github.com/independent/api' })).summary?.status).toBe(
    'live',
  );
  expect((await configure({ url: 'https://github.com/public/api' })).summary?.status).toBe('live');
  tokens.set('acme', 'rotated');
  expect((await configure()).summary?.status).toBe('live');
  expect(git.mock.calls.map((call) => call[2])).toEqual([
    'shared',
    'separate',
    undefined,
    'rotated',
  ]);
  vi.setSystemTime(reset + 1);
  expect((await configure({ url: 'https://github.com/other/api' })).summary?.status).toBe('live');
});
