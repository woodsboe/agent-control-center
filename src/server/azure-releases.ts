import { z } from 'zod';
import type {
  AzureEnvironment,
  AzureReleaseConfig,
  AzureReleaseOptions,
  AzureReleaseQuery,
  DeploymentEvidence,
} from '../domain/remote';
import { normalizeAzureOrganization, parseRemote } from '../domain/remote-origin';
import { RemoteGitError } from './remote-git';

const id = z.int().positive();
const name = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[^\x00-\x1f\x7f]+$/);
const named = z.object({ id, name });
const artifact = z.object({ type: z.string(), alias: name, definitionReference: z.unknown() });
const definition = named.extend({
  environments: z.array(named.extend({ rank: id.optional() })),
  artifacts: z.array(artifact),
});
const release = named.extend({
  releaseDefinition: z.object({ id }),
  artifacts: z.array(artifact),
});
const deployment = z.object({
  id,
  definitionEnvironmentId: id,
  releaseDefinition: z.object({ id }),
  release: z.object({ id }),
  deploymentStatus: z.string(),
  operationStatus: z.string().nullish(),
  completedOn: z.string().nullish(),
});
type Attempt = z.infer<typeof deployment>;
const sha = z
  .string()
  .regex(/^(?!0{40}$)[a-f0-9]{40}$/i)
  .toLowerCase();
const refId = z.object({
  id: z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number)
    .pipe(id),
});
const source = z.object({
  definition: refId,
  project: z.object({ id: z.guid().toLowerCase() }),
});
const version = source.extend({
  version: refId,
  sourceVersion: z.object({ id: sha }).optional(),
});
const build = z.object({
  id,
  definition: z.object({ id }),
  project: z.object({ id: z.guid().toLowerCase() }),
  buildNumber: name,
  sourceBranch: name,
  sourceVersion: sha,
  repository: z.object({ type: z.string(), id: z.string(), url: z.string().nullish() }),
});

function api({ organization, project }: AzureReleaseQuery, token: string, signal: AbortSignal) {
  if (!token || !normalizeAzureOrganization(organization) || !project || /^\.{1,2}$/.test(project))
    throw new Error('Invalid Azure DevOps connection.');
  const projectPath = '/' + organization + '/' + encodeURIComponent(project);
  const web = 'https://dev.azure.com';
  // Construct requests on fixed hosts. Release responses also carry arbitrary
  // URLs, variables and logs that must never be followed or persisted.
  async function get<T>(
    path: string,
    schema: z.ZodType<T>,
    params: Record<string, string> = {},
    buildProject?: string,
  ) {
    const root = buildProject
      ? web + '/' + organization + '/' + buildProject + '/_apis/build/'
      : 'https://vsrm.dev.azure.com' + projectPath + '/_apis/release/';
    const url = new URL(root + path);
    url.search = new URLSearchParams({ 'api-version': '7.1', ...params }).toString();
    const result = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      redirect: 'error',
      signal,
      headers: {
        Accept: 'application/json',
        Authorization: 'Basic ' + Buffer.from(':' + token).toString('base64'),
      },
    });
    if (!result.ok) throw new Error('Azure DevOps request failed.');
    return {
      data: schema.parse(await result.json()),
      next: result.headers.get('x-ms-continuationtoken'),
    };
  }
  async function pipeline(definitionId: number) {
    const { data } = await get('definitions/' + definitionId, definition);
    const environments = data.environments
      .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0))
      .map(({ id, name }) => ({ id, name }));
    if (
      data.id !== definitionId ||
      new Set(environments.map((e) => e.id)).size !== environments.length
    )
      throw new Error('Invalid Azure release definition.');
    return {
      name: data.name,
      environments,
      artifacts: data.artifacts.filter((a) => a.type === 'Build'),
    };
  }
  return {
    get,
    pipeline,
    releaseUrl: (id: number) =>
      web + projectPath + '/_releaseProgress?_a=release-pipeline&releaseId=' + id,
    buildUrl: (projectId: string, id: number) =>
      web + '/' + organization + '/' + projectId + '/_build/results?buildId=' + id,
  };
}

export async function azureReleaseOptions(
  query: AzureReleaseQuery,
  token: string,
  signal: AbortSignal,
): Promise<AzureReleaseOptions> {
  const client = api(query, token, signal);
  if (query.definitionId !== undefined) {
    const { environments, artifacts } = await client.pipeline(query.definitionId);
    return { environments, artifacts: artifacts.map((a) => a.alias) };
  }
  const pipelines = [];
  const params: Record<string, string> = { $top: '100' };
  for (;;) {
    const { data, next } = await client.get(
      'definitions',
      z.object({ value: z.array(named) }),
      params,
    );
    pipelines.push(...data.value);
    if (!next) return { pipelines };
    if (next === params.continuationToken) throw new Error('Invalid continuation token.');
    params.continuationToken = next;
  }
}

type Verification = {
  config: AzureReleaseConfig;
  repository: string;
  repositoryId?: string;
  targetSha: string;
  token: string;
  previous?: DeploymentEvidence;
  contains: (base: string, head: string) => Promise<boolean | undefined>;
  signal: AbortSignal;
};

function sameRepo(
  repo: z.infer<typeof build>['repository'],
  { repository, repositoryId }: Verification,
) {
  const remote = parseRemote(repository);
  if (!remote) return false;
  const repoId = repo.id.toLowerCase();
  if (remote.provider === 'azure')
    return repo.type === 'TfsGit' && repoId === repositoryId?.toLowerCase();
  const url = remote.url.toLowerCase();
  return (
    repo.type === 'GitHub' &&
    (repoId === url.slice('https://github.com/'.length) || repoId === repositoryId) &&
    (!repo.url || parseRemote(repo.url)?.url.toLowerCase() === url)
  );
}

function selectedArtifact(artifacts: z.infer<typeof artifact>[], alias: string) {
  const items = artifacts.filter((a) => a.alias === alias);
  if (items.length !== 1 || items[0].type !== 'Build') throw new Error('Unknown build artifact.');
  return items[0].definitionReference;
}

// Several stages typically deploy the same release. Keep both the requests
// and the Git comparisons scoped to this check and this credential.
function cached<K, V>(load: (key: K) => Promise<V>) {
  const items = new Map<K, Promise<V>>();
  return (key: K) => {
    const request = items.get(key) ?? load(key);
    items.set(key, request);
    return request;
  };
}

function attemptStatus(attempt: Attempt): AzureEnvironment['status'] {
  const operation = attempt.operationStatus?.toLowerCase();
  if (operation && /failed|rejected|canceled|partial/.test(operation)) return 'failed';
  switch (attempt.deploymentStatus) {
    case 'succeeded':
      return 'released';
    case 'failed':
    case 'partiallySucceeded':
      return 'failed';
    case 'inProgress':
      return operation === 'pending' || operation === 'manualinterventionpending'
        ? 'pending'
        : 'deploying';
    case 'notDeployed':
      return 'pending';
    default:
      return 'unknown';
  }
}

export async function verifyAzureRelease(
  input: Verification,
): Promise<Omit<DeploymentEvidence, 'targetSha' | 'checkedAt'>> {
  const { config, token, signal, targetSha, contains, previous } = input;
  const { definitionId, artifactAlias, productionEnvironmentId } = config;
  const client = api(config, token, signal);
  const pipeline = await client.pipeline(definitionId);
  if (!pipeline.environments.some((e) => e.id === productionEnvironmentId))
    throw new Error('Unknown production environment.');
  const expected = source.parse(selectedArtifact(pipeline.artifacts, artifactAlias));
  const readBuild = cached(async (id: number) => {
    const { data } = await client.get('builds/' + id, build, {}, expected.project.id);
    if (
      data.id !== id ||
      data.project.id !== expected.project.id ||
      data.definition.id !== expected.definition.id ||
      !sameRepo(data.repository, input)
    )
      throw new Error('Build source mismatch.');
    return data;
  });
  const readRelease = cached(async (id: number) => {
    const { data } = await client.get('releases/' + id, release);
    const ref = version.parse(selectedArtifact(data.artifacts, artifactAlias));
    if (
      data.id !== id ||
      data.releaseDefinition.id !== definitionId ||
      ref.definition.id !== expected.definition.id ||
      ref.project.id !== expected.project.id
    )
      throw new Error('Release source mismatch.');
    const b = await readBuild(ref.version.id);
    if (ref.sourceVersion && ref.sourceVersion.id !== b.sourceVersion)
      throw new Error('Release revision mismatch.');
    return {
      releaseName: data.name,
      releaseUrl: client.releaseUrl(id),
      buildNumber: b.buildNumber,
      buildUrl: client.buildUrl(b.project.id, b.id),
      branch: b.sourceBranch.replace(/^refs\/heads\//, ''),
      sha: b.sourceVersion,
    };
  });
  const includes = cached(async (head: string) => head === targetSha || contains(targetSha, head));
  const before = cached(async (head: string) => contains(head, targetSha));
  async function attempts(id: number, successfulOnly = false) {
    const { data } = await client.get('deployments', z.object({ value: z.array(deployment) }), {
      definitionId: String(definitionId),
      definitionEnvironmentId: String(id),
      latestAttemptsOnly: 'false',
      queryOrder: 'descending',
      ...(successfulOnly ? { deploymentStatus: 'succeeded', $top: '1' } : { $top: '10' }),
    });
    if (
      data.value.some(
        (d) => d.definitionEnvironmentId !== id || d.releaseDefinition.id !== definitionId,
      )
    )
      throw new Error('Deployment scope mismatch.');
    return data.value;
  }

  function propagate(error: unknown) {
    if (signal.aborted || (error instanceof RemoteGitError && error.code === 'rate_limit'))
      throw error;
  }

  // Look back at most one more successful deployment. Its build can already
  // have expired, which must not invalidate proof about a newer release.
  async function previousMatch(attempt: Attempt) {
    try {
      const info = await readRelease(attempt.release.id);
      if (await includes(info.sha)) return info.releaseName;
    } catch (error) {
      propagate(error);
    }
  }

  async function check(env: {
    id: number;
    name: string;
    lastReleased?: string;
  }): Promise<AzureEnvironment> {
    const pending: AzureEnvironment = {
      ...env,
      status: 'pending',
      detail: env.lastReleased ? 'Previously released in ' + env.lastReleased + '.' : undefined,
    };
    const history = await attempts(env.id);
    const latest = history[0];
    if (!latest) return pending;
    const successes = history
      .filter((d) => attemptStatus(d) === 'released')
      .sort((a, b) => Date.parse(b.completedOn ?? '') - Date.parse(a.completedOn ?? ''));
    if (!successes.length && history.length === 10)
      successes.push(
        ...(await attempts(env.id, true)).filter((d) => attemptStatus(d) === 'released'),
      );
    const current = successes[0];
    if (current) {
      const info = await readRelease(current.release.id);
      const matches = await includes(info.sha);
      if (matches === undefined)
        return { ...env, status: 'unknown', detail: 'Could not verify commit history.' };
      if (matches) {
        const time = Date.parse(current.completedOn ?? '');
        return {
          id: env.id,
          name: env.name,
          ...info,
          status: 'released',
          deployedAt: Number.isFinite(time) ? time : undefined,
          detail:
            attemptStatus(latest) === 'failed' ? 'A newer deployment attempt failed.' : undefined,
        };
      }
      // Only a move back to an ancestor after a verified release constitutes
      // a rollback. A different branch or a newer failed build is insufficient.
      if (!pending.lastReleased && successes[1])
        pending.lastReleased = await previousMatch(successes[1]);
      if (pending.lastReleased) {
        const prior = 'Previously released in ' + pending.lastReleased + '. ';
        if (await before(info.sha))
          return {
            ...pending,
            ...info,
            status: 'rolled_back',
            detail: prior + 'Reverted to an earlier revision.',
          };
        pending.detail = prior + info.releaseName + ' does not include this revision.';
      } else {
        pending.detail = info.releaseName + ' does not include this revision.';
      }
    }
    if (attemptStatus(latest) !== 'released') {
      const info = await readRelease(latest.release.id);
      const matches = await includes(info.sha);
      if (matches === undefined)
        return { ...env, status: 'unknown', detail: 'Could not verify commit history.' };
      if (matches) return { ...pending, ...info, status: attemptStatus(latest) };
    }
    return pending;
  }

  const environments = await Promise.all(
    pipeline.environments.map(async (stage): Promise<AzureEnvironment> => {
      const prior =
        previous?.targetSha === targetSha
          ? previous.azureRelease?.environments.find((e) => e.id === stage.id)
          : undefined;
      const env = {
        ...stage,
        lastReleased: prior?.status === 'released' ? prior.releaseName : prior?.lastReleased,
      };
      try {
        return await check(env);
      } catch (error) {
        propagate(error);
        return {
          ...env,
          status: 'unknown',
          detail: 'Check release and build access, artifact and repository.',
        };
      }
    }),
  );
  const prod = environments.find((e) => e.id === productionEnvironmentId)!;
  const status =
    prod.status === 'released'
      ? 'deployed'
      : prod.status === 'pending' && environments.some((e) => e.status === 'released')
        ? 'staging'
        : prod.status;
  const messages = {
    deployed: 'Released to production. Serving status unconfirmed.',
    staging: 'Released to a non-production environment.',
    pending: 'Waiting for a release that includes this revision.',
    deploying: 'Production deployment in progress.',
    failed: 'The production deployment failed.',
    rolled_back: 'Production returned to an earlier revision.',
    unknown: 'Could not verify the production release.',
  };
  return {
    status,
    detail: messages[status],
    deployedAt: prod.deployedAt,
    releaseSha: prod.sha,
    deploymentUrl: prod.releaseUrl,
    azureRelease: { pipeline: pipeline.name, environments },
  };
}
