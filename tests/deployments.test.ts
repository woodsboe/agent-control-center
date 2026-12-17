import { EventEmitter } from 'node:events';
import type { LookupFunction } from 'node:net';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { summarizeProduction, validProductionEndpoint } from '../src/domain/production';
import {
  DeploymentError,
  deploymentConfigSchema,
  verifyDeployment,
} from '../src/server/deployments';

const mocks = vi.hoisted(() => ({ get: vi.fn(), lookup: vi.fn(), allowed: vi.fn() }));
vi.mock('node:https', () => ({ get: mocks.get }));
vi.mock('node:dns/promises', () => ({ lookup: mocks.lookup }));
vi.mock('../src/server/remote-connections', () => ({ isAllowedEndpoint: mocks.allowed }));

const targetSha = 'a'.repeat(40);
const otherSha = 'b'.repeat(40);
const repository = 'https://github.com/acme/store';
const projectId = 'prj_store';
const teamId = 'team_acme';
const domain = 'store.example.com';
const endpoint = 'https://' + domain + '/version.json';
const vercel = { provider: 'vercel', projectId, domain, teamId } as const;
const custom = { provider: 'custom', endpoint } as const;
const azureRelease = {
  provider: 'azure-releases',
  organization: 'Acme',
  project: 'Store App',
  definitionId: 7,
  productionEnvironmentId: 31,
  artifactAlias: '_Web',
} as const;
const transport = vi.fn<typeof fetch>();
const contains = vi.fn<(ancestor: string, head: string) => Promise<boolean | undefined>>();
const defaults = {
  repository,
  repositoryId: '51',
  config: vercel,
  targetSha,
  token: 'fixture',
  contains,
};
const route = { projectId, alias: domain, deploymentId: 'dpl_main' };
const gitSource = { type: 'github', repoId: 51, sha: targetSha };
const ready = {
  projectId,
  id: route.deploymentId,
  readyState: 'READY',
  readySubstate: 'PROMOTED',
  target: 'production',
  gitSource,
  ready: 1754000000000,
  aliasAssigned: true,
  inspectorUrl: 'https://vercel.com/acme/store/main',
};
const version = { repository, sha: targetSha, status: 'live', environment: 'production' };

function respond(...bodies: unknown[]) {
  for (const body of bodies) transport.mockResolvedValueOnce(Response.json(body));
}

function respondVersion(body: unknown, statusCode = 200, headers = {}) {
  mocks.get.mockImplementationOnce((_url, _options, send) => {
    send(
      Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
        statusCode,
        headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
      }),
    );
    return new EventEmitter();
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', transport);
  contains.mockResolvedValue(false);
  mocks.allowed.mockReturnValue(true);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it('counts all required services and keeps failures and uncertainty visible', () => {
  expect(summarizeProduction(['live', 'live', 'excluded'])).toEqual({
    status: 'live',
    live: 2,
    deployed: 2,
    total: 2,
  });
  expect(summarizeProduction(['staging', 'live'])).toEqual({
    status: 'partial',
    live: 1,
    deployed: 1,
    total: 2,
  });
  expect(summarizeProduction(['deployed', 'live', 'excluded'])).toEqual({
    status: 'partial',
    live: 1,
    deployed: 2,
    total: 2,
  });
  expect(summarizeProduction(['live', 'unknown']).status).toBe('unknown');
  expect(summarizeProduction(['live', 'unknown', 'failed']).status).toBe('failed');
  expect(summarizeProduction(['rolled_back', 'live']).status).toBe('rolled_back');
  expect(summarizeProduction(['excluded'])).toEqual({
    status: 'excluded',
    live: 0,
    deployed: 0,
    total: 0,
  });
  expect(summarizeProduction([]).status).toBe('unknown');
});

it('skips provider requests when unconfigured, excluded or waiting for the merge SHA', async () => {
  for (const [provider, status] of [
    ['unconfigured', 'unknown'],
    ['none', 'excluded'],
  ] as const)
    expect((await verifyDeployment({ ...defaults, config: { provider } })).status).toBe(status);
  for (const config of [custom, vercel, azureRelease])
    expect((await verifyDeployment({ ...defaults, config, targetSha: undefined })).status).toBe(
      'pending',
    );
  await expect(verifyDeployment({ ...defaults, token: undefined })).rejects.toThrow(
    DeploymentError,
  );
  expect(transport).not.toHaveBeenCalled();
  expect(mocks.get).not.toHaveBeenCalled();
});

describe('Azure DevOps Releases', () => {
  it('rejects invalid mappings and missing credentials before fetching', async () => {
    for (const invalid of [
      { organization: '../other' },
      { project: '..' },
      { project: 'Store/other' },
      { definitionId: 0 },
      { productionEnvironmentId: -1 },
      { artifactAlias: '' },
      { artifactAlias: 'bad\nname' },
      { token: 'private' },
    ])
      expect(deploymentConfigSchema.safeParse({ ...azureRelease, ...invalid }).success).toBe(false);
    await expect(
      verifyDeployment({ ...defaults, config: azureRelease, token: undefined }),
    ).rejects.toThrow(/Connect Azure DevOps/);
    expect(transport).not.toHaveBeenCalled();
  });

  it('checks each environment independently and sanitizes failed provider reads', async () => {
    const environments = [
      { id: 30, name: 'Test' },
      { id: 31, name: 'Production' },
    ];
    respond(
      {
        id: 7,
        name: 'Store',
        environments,
        artifacts: [
          {
            type: 'Build',
            alias: '_Web',
            definitionReference: {
              definition: { id: '10' },
              project: { id: 'd935ab6d-e5a7-42c9-948a-3bd114760f86' },
            },
          },
        ],
      },
      { value: [] },
      { value: [] },
    );
    const input = { ...defaults, config: azureRelease };
    expect(await verifyDeployment(input)).toMatchObject({
      targetSha,
      checkedAt: expect.any(Number),
      status: 'pending',
      azureRelease: {
        pipeline: 'Store',
        environments: environments.map((e) => ({ ...e, status: 'pending' })),
      },
    });
    expect(String(transport.mock.calls[0][0])).toContain(
      'vsrm.dev.azure.com/acme/Store%20App/_apis/release/definitions/7',
    );
    expect(contains).not.toHaveBeenCalled();
    transport.mockRejectedValueOnce(new Error('private response body'));
    await expect(verifyDeployment(input)).rejects.toThrow(
      /^Could not verify Azure DevOps Releases\.[^.]*\.$/,
    );
  });
});

describe('Vercel', () => {
  it('proves project, production domain, promoted deployment and repository at the tracked SHA', async () => {
    respond(route, { deployments: [ready] }, { rollingRelease: null });
    expect(await verifyDeployment(defaults)).toMatchObject({
      status: 'live',
      targetSha,
      releaseSha: targetSha,
      deployedAt: ready.ready,
      productionUrl: 'https://' + domain,
      deploymentUrl: ready.inspectorUrl,
    });
    expect(contains).not.toHaveBeenCalled();
    const calls = transport.mock.calls.map(([url, options]) => {
      expect(options).toMatchObject({
        method: 'GET',
        cache: 'no-store',
        redirect: 'error',
        headers: { Authorization: 'Bearer fixture' },
      });
      const request = new URL(String(url));
      expect(request.origin).toBe('https://api.vercel.com');
      expect(request.searchParams.get('teamId')).toBe(teamId);
      return request;
    });
    expect(calls.map((url) => url.pathname)).toEqual([
      '/v4/aliases/' + domain,
      '/v7/deployments',
      '/v1/projects/' + projectId + '/rolling-release',
    ]);
    expect(calls[1].searchParams.get('ids')).toBe(route.deploymentId);
    expect(calls[1].searchParams.get('projectId')).toBe(projectId);
  });

  it('accepts a proven descendant from an Azure CLI deployment and omits untrusted links', async () => {
    const url = 'https://dev.azure.com/acme/web/_git/store';
    const active = {
      ...ready,
      gitSource: undefined,
      meta: { accRepository: url, gitCommitSha: otherSha },
      inspectorUrl: 'https://malicious.test',
    };
    respond(route, { deployments: [active] }, { rollingRelease: null });
    contains.mockResolvedValue(true);
    const proof = await verifyDeployment({ ...defaults, repository: url });
    expect(proof).toMatchObject({ status: 'live', targetSha, releaseSha: otherSha });
    expect(proof.deploymentUrl).toBeUndefined();
    expect(contains).toHaveBeenCalledWith(targetSha, otherSha);
  });

  it.each([
    { projectId: 'prj_other' },
    { alias: 'other.example.com' },
    { redirect: 'elsewhere.example.com' },
    { deployment: { id: 'dpl_other' } },
    { microfrontends: { apps: [] } },
  ])('refuses ambiguous or conflicting alias evidence %o', async (replacement) => {
    respond({ ...route, ...replacement });
    expect((await verifyDeployment(defaults)).status).toBe('unknown');
  });

  it.each([
    { projectId: 'prj_other' },
    { id: 'dpl_other' },
    { alias: ['preview.example.com'] },
    { state: 'ERROR' },
    { gitSource: undefined },
    { gitSource: { ...gitSource, repoId: 999 } },
    { gitSource: { ...gitSource, sha: 'a'.repeat(7) } },
    { meta: { githubCommitSha: otherSha } },
    { meta: { githubCommitRepoId: 99 } },
    { meta: { githubCommitOrg: 'wrong', githubCommitRepo: 'repo' } },
  ])('refuses missing or conflicting deployment proof %o', async (replacement) => {
    respond(route, { deployments: [{ ...ready, ...replacement }] });
    expect((await verifyDeployment(defaults)).status).toBe('unknown');
  });

  it('holds back Live during a rolling release', async () => {
    respond(route, { deployments: [ready] }, { rollingRelease: { state: 'ACTIVE' } });
    expect((await verifyDeployment(defaults)).status).toBe('deploying');
  });

  it('can show a failed first build before the production alias exists', async () => {
    transport.mockResolvedValueOnce(new Response(null, { status: 404 }));
    respond({ deployments: [{ ...ready, readyState: 'ERROR' }] });
    const first = await verifyDeployment(defaults);
    expect(first.status).toBe('failed');
    expect(first.productionUrl).toBeUndefined();
  });

  it('requires ancestry proof for a later release before inferring production or rollback', async () => {
    const active = { ...ready, gitSource: { ...gitSource, sha: otherSha } };
    respond(route, { deployments: [active] });
    contains.mockResolvedValueOnce(undefined);
    expect((await verifyDeployment(defaults)).status).toBe('unknown');
    respond(route, { deployments: [active] }, { rollingRelease: null });
    contains.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const previous = {
      status: 'live',
      targetSha,
      checkedAt: Date.now(),
      detail: 'Verified',
    } as const;
    expect((await verifyDeployment({ ...defaults, previous })).status).toBe('rolled_back');
  });

  it.each([
    [{ target: null }, 'staging'],
    [{ readyState: 'ERROR' }, 'failed'],
    [{ readyState: 'BUILDING' }, 'deploying'],
    [{ readySubstate: 'STAGED' }, 'deployed'],
    [{ aliasAssigned: false }, 'deployed'],
  ] as const)(
    'distinguishes build or staging evidence %o from live',
    async (replacement, status) => {
      respond(route, { deployments: [{ ...ready, ...replacement }] });
      expect((await verifyDeployment(defaults)).status).toBe(status);
    },
  );

  it.each([
    ['ERROR', 'failed'],
    ['READY', 'deployed'],
  ])('finds %s attempts without treating history as serving', async (readyState, status) => {
    respond(
      route,
      { deployments: [{ ...ready, gitSource: { ...gitSource, sha: otherSha } }] },
      { deployments: [{ ...ready, id: 'dpl_attempt', readyState }] },
    );
    expect((await verifyDeployment(defaults)).status).toBe(status);
    expect(String(transport.mock.calls[2][0])).toContain('sha=' + targetSha);
  });

  it('sanitizes inaccessible or malformed responses so sync can preserve stale evidence', async () => {
    transport.mockResolvedValueOnce(new Response('fixture secret', { status: 403 }));
    await expect(verifyDeployment(defaults)).rejects.toThrow(/^Could not verify Vercel\./);
    respond({ unexpected: 'fixture secret' });
    await expect(verifyDeployment(defaults)).rejects.toThrow(DeploymentError);
  });
});

describe('Version endpoint', () => {
  const input = { ...defaults, config: custom };

  it.each([
    [{}, 'live'],
    [{ enabled: false }, 'deployed'],
    [{ status: 'deployed' }, 'deployed'],
    [{ environment: 'staging' }, 'staging'],
    [{ status: 'failed' }, 'failed'],
    [{ repository: repository + '2' }, 'unknown'],
    [{ status: 'failed', sha: otherSha }, 'pending'],
  ] as const)('interprets explicit production status %o', async (changes, status) => {
    respondVersion({ ...version, ...changes });
    expect((await verifyDeployment(input)).status).toBe(status);
    expect(mocks.allowed).toHaveBeenCalledWith(endpoint);
    expect(mocks.get.mock.calls[0][0]).toBe(endpoint);
    expect(mocks.get.mock.calls[0][1].headers).toEqual({
      Accept: 'application/json',
      'Cache-Control': 'no-cache',
    });
    expect(transport).not.toHaveBeenCalled();
  });

  it('infers rollback only to an ancestor of the same previously live revision', async () => {
    respondVersion(version);
    const previous = await verifyDeployment(input);
    const older = { ...version, sha: otherSha };
    respondVersion(older);
    expect((await verifyDeployment({ ...input, previous })).status).toBe('pending');
    contains.mockImplementation(async (base, head) => base === otherSha && head === targetSha);
    respondVersion(older);
    expect((await verifyDeployment({ ...input, previous })).status).toBe('rolled_back');
    respondVersion(older);
    expect(
      (await verifyDeployment({ ...input, previous: { ...previous, targetSha: otherSha } })).status,
    ).toBe('pending');
  });

  it('rejects missing evidence, redirects, stale, oversized and non-JSON responses', async () => {
    respondVersion({ ...version, status: undefined });
    respondVersion({ ...version, sha: 'a'.repeat(7) });
    respondVersion(version, 302, { location: 'https://not-allowed.test/' });
    respondVersion(version, 200, { age: '300' });
    respondVersion({ ...version, padding: '-'.repeat(65536) });
    respondVersion(version, 200, { 'content-type': 'text/html' });
    for (let i = 0; i < 6; i++)
      await expect(verifyDeployment(input)).rejects.toThrow(DeploymentError);
    expect(mocks.get).toHaveBeenCalledTimes(6);
  });

  it('requires an exact allowlist match and rejects credentials and non-public URLs', async () => {
    mocks.allowed.mockReturnValue(false);
    await expect(verifyDeployment(input)).rejects.toThrow(DeploymentError);
    expect(mocks.get).not.toHaveBeenCalled();
    expect(deploymentConfigSchema.safeParse({ ...vercel, token: 'secret' }).success).toBe(false);
    expect(deploymentConfigSchema.safeParse({ ...vercel, domain: endpoint }).success).toBe(false);
    expect(validProductionEndpoint(endpoint)).toBe(true);
    for (const bad of [
      'https://127.1',
      'https://[::1]',
      'https://localhost',
      'https://my.local',
      'https://private.internal',
      'https://user:pass@store.example.com',
      'https://store.example.com:444',
      'http://store.example.com',
      endpoint + '?secret',
      endpoint + '#secret',
    ])
      expect(validProductionEndpoint(bad), bad).toBe(false);
  });

  it('binds the socket to checked DNS results and rejects a single private or reserved answer', async () => {
    respondVersion(version);
    await verifyDeployment(input);
    const { lookup, agent } = mocks.get.mock.calls[0][1] as {
      lookup: LookupFunction;
      agent: boolean;
    };
    expect(agent).toBe(false);
    const resolve = () =>
      new Promise((ok, fail) =>
        lookup(domain, { all: true }, (error, addresses) => (error ? fail(error) : ok(addresses))),
      );
    const addresses = [
      { address: '8.8.8.8', family: 4 },
      { address: '2606:4700:4700::1111', family: 6 },
    ];
    mocks.lookup.mockResolvedValueOnce(addresses);
    expect(await resolve()).toEqual(addresses);
    for (const address of [
      '127.0.0.1',
      '10.0.0.1',
      '169.254.169.254',
      '192.0.2.1',
      '::1',
      '::ffff:127.0.0.1',
      'fd00::10',
      '2001:db8::1',
    ]) {
      mocks.lookup.mockResolvedValueOnce([
        ...addresses,
        { address, family: address.includes(':') ? 6 : 4 },
      ]);
      await expect(resolve()).rejects.toThrow('Invalid public address.');
    }
  });
});
