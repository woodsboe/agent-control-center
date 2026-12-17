import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { azureReleaseOptions, verifyAzureRelease } from '../src/server/azure-releases';
import { RemoteGitError } from '../src/server/remote-git';

const releaseProject = { organization: 'acme', project: 'Store Front' };
const releaseDefinition = { id: 17, name: 'Online store' };
const config = {
  ...releaseProject,
  provider: 'azure-releases',
  definitionId: releaseDefinition.id,
  productionEnvironmentId: 55,
  artifactAlias: '_web',
} as const;
const environments = [
  { id: 53, name: 'Integration' },
  { id: 54, name: 'UAT' },
  { id: 55, name: 'West Europe' },
];
const project = { id: '935a4e7e-96db-4429-8ed9-a60dd9b84cb7' };
const artifact = {
  type: 'Build',
  alias: config.artifactAlias,
  definitionReference: { definition: { id: '16' }, project },
};
const pipeline = {
  ...releaseDefinition,
  artifacts: [{ type: 'Git', alias: 'another', definitionReference: {} }, artifact],
  environments: environments.map((e, i) => ({ ...e, rank: i + 1 })).reverse(),
  variables: { private: 'do not expose' },
};
const repository = 'https://github.com/acme/store';
const targetSha = 'a'.repeat(40);
const otherSha = 'b'.repeat(40);
const token = 'fixture';
const signal = new AbortController().signal;
const contains = vi.fn<(base: string, head: string) => Promise<boolean | undefined>>();
const defaults = { config, token, signal, targetSha, repository, repositoryId: '41', contains };
const transport = vi.fn<typeof fetch>();
const completedOn = '2026-10-12T10:20:30Z';
const releaseUrl = 'https://vsrm.dev.azure.com/acme/Store%20Front/_apis/release/';
const buildUrl = 'https://dev.azure.com/acme/' + project.id + '/_apis/build/builds/';

function attempt(
  definitionEnvironmentId: number,
  releaseId = 73,
  deploymentStatus = 'succeeded',
  operationStatus = 'Approved',
) {
  return {
    definitionEnvironmentId,
    releaseDefinition,
    id: releaseId * 100 + definitionEnvironmentId,
    release: { id: releaseId },
    deploymentStatus,
    operationStatus,
    completedOn,
  };
}
function release(id = 73, sha = targetSha) {
  const definitionReference = {
    ...artifact.definitionReference,
    version: { id: String(id + 100) },
    sourceVersion: { id: sha },
  };
  return {
    id,
    name: 'Release-' + id,
    releaseDefinition,
    artifacts: [{ ...artifact, definitionReference }],
    webAccessUri: 'https://example.invalid/do-not-use',
  };
}
function build(id = 173, sourceVersion = targetSha) {
  return {
    id,
    sourceVersion,
    buildNumber: '20261012.' + id,
    project,
    definition: { id: 16 },
    repository: { type: 'GitHub', id: 'ACME/Store', url: repository },
    sourceBranch: 'refs/heads/release/Spring',
  };
}
function respond({
  history = (id: number) => [attempt(id)],
  releases = (id: number): unknown => release(id),
  builds = (id: number): unknown => build(id),
  definition = pipeline,
}: {
  history?: (id: number, query: URLSearchParams) => unknown[];
  releases?: (id: number) => unknown;
  builds?: (id: number) => unknown;
  definition?: unknown;
} = {}) {
  transport.mockImplementation(async (request) => {
    const url = new URL(String(request));
    const path = url.origin + url.pathname;
    const id = Number(url.pathname.split('/').pop());
    if (path === releaseUrl + 'definitions/17') return Response.json(definition);
    if (path === releaseUrl + 'deployments') {
      return Response.json({
        value: history(Number(url.searchParams.get('definitionEnvironmentId')), url.searchParams),
      });
    }
    if (path === releaseUrl + 'releases/' + id) return Response.json(releases(id));
    if (path === buildUrl + id) return Response.json(builds(id));
    throw new Error('Unexpected request');
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', transport);
  contains.mockResolvedValue(false);
  respond();
});
afterEach(() => vi.unstubAllGlobals());

it('discovers paginated pipelines, ordered stages and only build artifacts without exposing variables', async () => {
  transport
    .mockResolvedValueOnce(
      Response.json({ value: [pipeline] }, { headers: { 'x-ms-continuationtoken': 'next' } }),
    )
    .mockResolvedValueOnce(Response.json({ value: [{ id: 18, name: 'Mobile' }] }));
  expect(await azureReleaseOptions(releaseProject, token, signal)).toEqual({
    pipelines: [releaseDefinition, { id: 18, name: 'Mobile' }],
  });
  expect(new URL(String(transport.mock.calls[1][0])).searchParams.get('continuationToken')).toBe(
    'next',
  );
  expect(await azureReleaseOptions(config, token, signal)).toEqual({
    artifacts: ['_web'],
    environments,
  });
});

it('proves each environment independently and reuses a release and build for the same check', async () => {
  const proof = await verifyAzureRelease(defaults);
  expect(proof).toMatchObject({
    status: 'deployed',
    deploymentUrl:
      'https://dev.azure.com/acme/Store%20Front/_releaseProgress?_a=release-pipeline&releaseId=73',
    releaseSha: targetSha,
    deployedAt: Date.parse(completedOn),
    azureRelease: {
      pipeline: releaseDefinition.name,
      environments: environments.map((env) => ({
        ...env,
        status: 'released',
        releaseName: 'Release-73',
        branch: 'release/Spring',
        sha: targetSha,
        buildNumber: '20261012.173',
        buildUrl: 'https://dev.azure.com/acme/' + project.id + '/_build/results?buildId=173',
      })),
    },
  });
  expect(contains).not.toHaveBeenCalled();
  expect(transport).toHaveBeenCalledTimes(6);
  for (const [request, options] of transport.mock.calls) {
    const url = new URL(String(request));
    expect(url.searchParams.get('api-version')).toBe('7.1');
    expect(options).toMatchObject({
      method: 'GET',
      cache: 'no-store',
      redirect: 'error',
      signal,
      headers: { Authorization: 'Basic ' + Buffer.from(':' + token).toString('base64') },
    });
    if (url.pathname.endsWith('/deployments')) {
      expect(url.searchParams.get('definitionId')).toBe('17');
      expect(url.searchParams.get('latestAttemptsOnly')).toBe('false');
      expect(url.searchParams.get('queryOrder')).toBe('descending');
    }
  }
});

it('recognizes descendants via Git and keeps a successful deployment when a newer attempt fails', async () => {
  respond({
    history: (id) => [attempt(id, 75, 'notDeployed', 'PhaseFailed'), attempt(id, 74)],
    releases: (id) => release(id, otherSha),
    builds: (id) => build(id, otherSha),
  });
  contains.mockResolvedValue(true);
  const proof = await verifyAzureRelease(defaults);
  expect(proof).toMatchObject({ status: 'deployed', releaseSha: otherSha });
  expect(proof.azureRelease?.environments[2]).toMatchObject({
    status: 'released',
    releaseName: 'Release-74',
    detail: expect.stringMatching(/failed/),
  });
  expect(contains).toHaveBeenCalledTimes(1);
  expect(contains).toHaveBeenCalledWith(targetSha, otherSha);
});

it('checks older successes when a page contains only failed attempts', async () => {
  respond({
    history: (id, q) =>
      q.get('deploymentStatus') === 'succeeded'
        ? [attempt(id)]
        : Array.from({ length: 10 }, (_, i) => attempt(id, 100 - i, 'failed')),
  });
  expect((await verifyAzureRelease(defaults)).status).toBe('deployed');
});

it.each([
  ['inProgress', 'PhaseInProgress', 'deploying', 'deploying'],
  ['inProgress', 'Pending', 'pending', 'staging'],
  ['notDeployed', 'Rejected', 'failed', 'failed'],
  ['notDeployed', 'PhaseFailed', 'failed', 'failed'],
  ['partiallySucceeded', 'PhasePartiallySucceeded', 'failed', 'failed'],
  ['failed', 'PhaseFailed', 'failed', 'failed'],
  ['undefined', 'undefined', 'unknown', 'unknown'],
])(
  'uses the selected production stage for %s / %s',
  async (deploymentStatus, operationStatus, status, summary) => {
    respond({
      history: (id) =>
        id === 53
          ? [attempt(id)]
          : id === 54
            ? []
            : [attempt(id, 73, deploymentStatus, operationStatus)],
    });
    const proof = await verifyAzureRelease(defaults);
    expect(proof.status).toBe(summary);
    expect(proof.azureRelease?.environments.map((e) => e.status)).toEqual([
      'released',
      'pending',
      status,
    ]);
    expect(proof.deployedAt).toBeUndefined();
  },
);

it('identifies a successful release that does not contain the tracked revision', async () => {
  respond({ releases: (id) => release(id, otherSha), builds: (id) => build(id, otherSha) });
  const proof = await verifyAzureRelease(defaults);
  expect(proof.azureRelease?.environments[2]).toMatchObject({
    status: 'pending',
    detail: 'Release-73 does not include this revision.',
  });
  expect(proof.releaseSha).toBeUndefined();
});

it('uses Azure Repos identity and refuses a different Azure repository at the same SHA', async () => {
  const repositoryId = '4167e85a-53a1-418a-a778-a96dfd423940';
  const input = {
    ...defaults,
    repository: 'https://dev.azure.com/acme/store/_git/web',
    repositoryId,
  };
  respond({ builds: (id) => ({ ...build(id), repository: { type: 'TfsGit', id: repositoryId } }) });
  expect((await verifyAzureRelease(input)).status).toBe('deployed');
  expect((await verifyAzureRelease({ ...input, repositoryId: project.id })).status).toBe('unknown');
});

it.each([
  { repository: { id: 'another/store', type: 'GitHub', url: repository } },
  { repository: { id: 'acme/store', type: 'GitHub', url: 'https://github.com/other/store' } },
  { repository: { id: 'acme/store', type: 'Bitbucket' } },
  { id: 777 },
  { definition: { id: 999 } },
  { project: { id: 'bbf40bb8-3f0b-49dd-a095-9785fc4ab73b' } },
  { sourceVersion: otherSha },
  { sourceVersion: 'a'.repeat(7) },
])('rejects conflicting build evidence %o', async (override) => {
  respond({ builds: (id) => ({ ...build(id), ...override }) });
  const proof = await verifyAzureRelease(defaults);
  expect(proof.status).toBe('unknown');
  expect(proof.releaseSha).toBeUndefined();
  expect(contains).not.toHaveBeenCalled();
});

it('isolates missing build artifacts and unrelated release definitions to their own stages', async () => {
  respond({
    history: (id) => [attempt(id, id)],
    releases: (id) =>
      id === 53
        ? { ...release(id), artifacts: [artifact, artifact] }
        : id === 54
          ? { ...release(id), releaseDefinition: { id: 99 } }
          : release(id),
  });
  const proof = await verifyAzureRelease(defaults);
  expect(proof.status).toBe('deployed');
  expect(proof.azureRelease?.environments.map((e) => e.status)).toEqual([
    'unknown',
    'unknown',
    'released',
  ]);
});

it('never accepts a branch name alone, never infers rollback from a divergent history and signals unavailable ancestry', async () => {
  respond({ releases: (id) => release(id, otherSha), builds: (id) => build(id, otherSha) });
  expect((await verifyAzureRelease(defaults)).status).toBe('pending');
  contains.mockResolvedValue(undefined);
  expect((await verifyAzureRelease(defaults)).status).toBe('unknown');
  const cooldown = new RemoteGitError('rate_limit');
  contains.mockRejectedValue(cooldown);
  await expect(verifyAzureRelease(defaults)).rejects.toBe(cooldown);
});

it('requires prior successful proof and a move back to an ancestor to show a rollback', async () => {
  const previous = { ...(await verifyAzureRelease(defaults)), targetSha, checkedAt: 1 };
  respond({ releases: (id) => release(id, otherSha), builds: (id) => build(id, otherSha) });
  expect((await verifyAzureRelease({ ...defaults, previous })).status).toBe('pending');
  contains.mockImplementation(async (base) => base === otherSha);
  expect((await verifyAzureRelease(defaults)).status).toBe('pending');
  expect((await verifyAzureRelease({ ...defaults, previous })).status).toBe('rolled_back');
  respond({
    history: (id) => [attempt(id, 74), attempt(id, 73)],
    releases: (id) => (id === 74 ? release(id, otherSha) : release(id)),
    builds: (id) => (id === 174 ? build(id, otherSha) : build(id)),
  });
  expect((await verifyAzureRelease(defaults)).status).toBe('rolled_back');
});

it('preserves earlier proof on a divergent deployment without marking it as the current release', async () => {
  respond({
    history: (id) => [attempt(id, 74), attempt(id, 73), attempt(id, 72)],
    releases: (id) => (id === 74 ? release(id, otherSha) : release(id)),
    builds: (id) => (id === 174 ? build(id, otherSha) : build(id)),
  });
  const first = await verifyAzureRelease(defaults);
  expect(first.status).toBe('pending');
  expect(first.releaseSha).toBeUndefined();
  expect(first.azureRelease?.environments[0]).toMatchObject({
    lastReleased: 'Release-73',
    detail: expect.stringContaining('Previously released in Release-73.'),
  });
  expect(transport).toHaveBeenCalledTimes(8);
  respond({ releases: (id) => release(id, otherSha), builds: (id) => build(id, otherSha) });
  const repeated = await verifyAzureRelease({
    ...defaults,
    previous: { ...first, targetSha, checkedAt: 1 },
  });
  expect(repeated.azureRelease?.environments[0]?.lastReleased).toBe('Release-73');
  const other = await verifyAzureRelease({
    ...defaults,
    previous: { ...first, targetSha: otherSha, checkedAt: 1 },
  });
  expect(other.azureRelease?.environments[0]?.lastReleased).toBeUndefined();
});

it('uses completion order when releases overlap and tolerates expired historical builds', async () => {
  respond({
    history: (id) => [attempt(id, 74), { ...attempt(id, 73), completedOn: '2026-10-12T11:00:00Z' }],
    builds: (id) => (id === 174 ? null : build(id, otherSha)),
    releases: (id) => release(id, otherSha),
  });
  const result = await verifyAzureRelease(defaults);
  expect(result.status).toBe('pending');
  expect(result.azureRelease?.environments[0]?.lastReleased).toBeUndefined();
});

it('fails closed on missing production stages, changed artifacts and invalid discovery settings', async () => {
  await expect(
    azureReleaseOptions({ ...releaseProject, organization: '//evil.test' }, token, signal),
  ).rejects.toThrow();
  expect(transport).not.toHaveBeenCalled();
  await expect(
    verifyAzureRelease({ ...defaults, config: { ...config, productionEnvironmentId: 99 } }),
  ).rejects.toThrow();
  await expect(
    verifyAzureRelease({ ...defaults, config: { ...config, artifactAlias: 'another' } }),
  ).rejects.toThrow();
  transport.mockResolvedValueOnce(new Response('secret details', { status: 403 }));
  await expect(azureReleaseOptions(releaseProject, token, signal)).rejects.toThrow(
    'Azure DevOps request failed.',
  );
});
