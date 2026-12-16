import { z } from 'zod';
import type { DeploymentConfig, DeploymentEvidence } from '../domain/remote';

type Project = Extract<DeploymentConfig, { provider: 'vercel' }>;
type Result = Omit<DeploymentEvidence, 'targetSha' | 'checkedAt'>;
const alias = z.object({
  alias: z.string(),
  projectId: z.string(),
  deploymentId: z.string().nullish(),
  deployment: z.object({ id: z.string().optional(), uid: z.string().optional() }).nullish(),
  redirect: z.string().nullish(),
  deletedAt: z.number().nullish(),
  microfrontends: z.unknown().optional(),
});
const id = z.union([z.string(), z.number().int()]).transform(String);
const deployment = z.object({
  id: z.string().optional(),
  uid: z.string().optional(),
  projectId: z.string(),
  target: z.string().nullish(),
  state: z.string().optional(),
  readyState: z.string(),
  readySubstate: z.string().nullish(),
  alias: z.array(z.string()).optional(),
  aliasAssigned: z.union([z.boolean(), z.number()]).nullish(),
  aliasError: z.unknown().optional(),
  ready: z.number().nullish(),
  createdAt: z.number().optional(),
  inspectorUrl: z.string().optional(),
  gitSource: z
    .object({ type: z.string(), repoId: id.optional(), sha: z.string().optional() })
    .nullish(),
  meta: z
    .object({
      githubCommitSha: z.string().optional(),
      githubCommitOrg: z.string().optional(),
      githubCommitRepo: z.string().optional(),
      githubCommitRepoId: id.optional(),
      githubOrg: z.string().optional(),
      githubRepo: z.string().optional(),
      githubRepoId: id.optional(),
      gitCommitSha: z.string().optional(),
      cursorOriginCommitSha: z.string().optional(),
      accRepository: z.string().optional(),
      gitlabCommitSha: z.string().optional(),
      bitbucketCommitSha: z.string().optional(),
    })
    .nullish(),
});
type Deployment = z.infer<typeof deployment>;

// All supplied identities must agree. CLI releases can set accRepository and
// gitCommitSha when Vercel has no native integration with the source repository.
function releaseSha({ gitSource, meta }: Deployment, repository: string, repositoryId?: string) {
  const github = repository.startsWith('https://github.com/');
  if (gitSource && (!github || gitSource.type !== 'github')) return;
  if (meta?.gitlabCommitSha || meta?.bitbucketCommitSha || (!github && meta?.githubCommitSha))
    return;
  const ids = [gitSource?.repoId, meta?.githubRepoId, meta?.githubCommitRepoId].filter(
    (v) => v !== undefined,
  );
  if (ids.some((v) => !github || v !== repositoryId)) return;
  const urls = [];
  if (meta?.accRepository !== undefined) urls.push(meta.accRepository);
  for (const [org, repo] of [
    [meta?.githubCommitOrg, meta?.githubCommitRepo],
    [meta?.githubOrg, meta?.githubRepo],
  ]) {
    if (org === undefined && repo === undefined) continue;
    if (!org || !repo) return;
    urls.push('https://github.com/' + org + '/' + repo);
  }
  if (
    (!ids.length && !urls.length) ||
    urls.some((url) => url.toLowerCase() !== repository.toLowerCase())
  )
    return;
  const commits = [
    gitSource?.sha,
    meta?.githubCommitSha,
    meta?.gitCommitSha,
    meta?.cursorOriginCommitSha,
  ]
    .filter((v) => v !== undefined)
    .map((v) => v.toLowerCase());
  if (new Set(commits).size === 1 && /^[a-f0-9]{40}$/.test(commits[0])) return commits[0];
}

function describe(item: Deployment, sha: string, active: boolean): Result {
  const info = {
    releaseSha: sha,
    deploymentUrl:
      item.inspectorUrl && /^https:\/\/vercel\.com\/[a-zA-Z0-9_/-]+$/.test(item.inspectorUrl)
        ? item.inspectorUrl
        : undefined,
  };
  if (['ERROR', 'CANCELED', 'BLOCKED'].includes(item.readyState) || item.aliasError)
    return { ...info, status: 'failed', detail: 'Vercel failed to deploy this revision.' };
  if (['QUEUED', 'INITIALIZING', 'BUILDING'].includes(item.readyState))
    return { ...info, status: 'deploying', detail: 'Vercel is building this revision.' };
  if (item.readyState !== 'READY')
    return { ...info, status: 'unknown', detail: 'Vercel did not confirm a ready deployment.' };
  const ready = { ...info, deployedAt: item.ready ?? undefined };
  if (item.target !== 'production')
    return {
      ...ready,
      status: 'staging',
      detail: 'This revision has a non-production deployment.',
    };
  if (
    active &&
    item.readySubstate === 'PROMOTED' &&
    (item.aliasAssigned === undefined || item.aliasAssigned)
  )
    return { ...ready, status: 'live', detail: 'The production domain serves this revision.' };
  return {
    ...ready,
    status: 'deployed',
    detail: 'Production build ready. Domain promotion unverified.',
  };
}

export function vercelDeployments(
  { projectId, domain, teamId }: Project,
  token: string,
  signal: AbortSignal,
  repository: string,
  repositoryId?: string,
) {
  async function get(path: string, query: Record<string, string>) {
    const url = new URL('https://api.vercel.com' + path);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    if (teamId) url.searchParams.set('teamId', teamId);
    const result = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      redirect: 'error',
      signal,
      headers: { Accept: 'application/json', Authorization: 'Bearer ' + token },
    });
    if (result.status === 404 && path.startsWith('/v4/aliases/')) return null;
    if (!result.ok) throw new Error('Vercel request failed.');
    return result.json() as Promise<unknown>;
  }

  async function list(query: Record<string, string>) {
    const body = await get('/v7/deployments', { projectId, ...query });
    return z.object({ deployments: z.array(deployment) }).parse(body).deployments;
  }

  async function current(targetSha: string): Promise<Result> {
    const response = await get('/v4/aliases/' + domain, { projectId });
    // The first production build can fail before the domain has an alias.
    // History may establish an attempt, but cannot prove serving traffic.
    if (response === null) {
      const attempt = await history(targetSha);
      if (attempt) return attempt;
      throw new Error('Production domain unavailable.');
    }
    const route = alias.parse(response);
    const key = route.deploymentId;
    if (
      route.alias !== domain ||
      route.projectId !== projectId ||
      !key ||
      route.deletedAt ||
      route.redirect ||
      route.microfrontends ||
      [route.deployment?.id, route.deployment?.uid].some((v) => v && v !== key)
    )
      return { status: 'unknown', detail: 'Check the production domain and Vercel project ID.' };
    const items = await list({ ids: key, limit: '1' });
    const item = items[0];
    if (
      items.length !== 1 ||
      item.projectId !== projectId ||
      (item.id ?? item.uid) !== key ||
      (item.uid && item.uid !== key) ||
      (item.alias && !item.alias.includes(domain)) ||
      (item.state && item.state !== item.readyState)
    )
      return { status: 'unknown', detail: 'Vercel could not confirm the active deployment.' };
    const sha = releaseSha(item, repository, repositoryId);
    if (!sha)
      return { status: 'unknown', detail: 'Check the release repository and full commit SHA.' };
    return { ...describe(item, sha, true), productionUrl: 'https://' + domain };
  }

  async function history(targetSha: string) {
    const items = await list({ sha: targetSha, limit: '10' });
    const matching = items
      .filter(
        (item) =>
          item.projectId === projectId && releaseSha(item, repository, repositoryId) === targetSha,
      )
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
    const attempt = matching.find((item) => item.target === 'production') ?? matching[0];
    if (attempt) return describe(attempt, targetSha, false);
  }

  async function rolling() {
    const body = await get('/v1/projects/' + projectId + '/rolling-release', { state: 'ACTIVE' });
    return (
      z.object({ rollingRelease: z.object({ state: z.literal('ACTIVE') }).nullable() }).parse(body)
        .rollingRelease !== null
    );
  }
  return { current, history, rolling };
}
