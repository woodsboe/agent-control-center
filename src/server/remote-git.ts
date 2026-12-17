import { z } from 'zod';
import type { GitRemote, RemoteGit } from '../domain/remote';
import { parseRemote } from './remote-origin';

export { parseRemote, localRemote } from './remote-origin';

const messages = {
  auth: 'Check the Git connection and repository permissions.',
  missing: 'Repository or pull request not found. Check the URL, PR number and access.',
  branch: 'Remote branch not found. Check the branch name, repository URL and access.',
  rate_limit: 'The Git provider is rate limiting requests. Try again later.',
  unavailable: 'Could not verify the remote Git details. Try again.',
};
export class RemoteGitError extends Error {
  constructor(
    readonly code: keyof typeof messages,
    readonly retryAt?: number,
  ) {
    super(messages[code]);
  }
}

const sha = z
  .string()
  .regex(/^(?!0{40}$)[\da-f]{40}$/i)
  .toLowerCase();
const positiveId = z.number().int().positive();
const branch = z
  .string()
  .min(1)
  .max(1024)
  .regex(/^[^\x00-\x20\x7f~^:?*\[\\]+$/)
  .refine(
    (ref) =>
      !ref.startsWith('-') &&
      !ref.endsWith('.') &&
      !ref.includes('@{') &&
      ref
        .split('/')
        .every(
          (part) =>
            !!part && !part.startsWith('.') && !part.includes('..') && !part.endsWith('.lock'),
        ),
  );
export { branch as branchSchema, sha as shaSchema };
type Target = { branch: string | null; commit: string | null; pr?: number };
type Pr = NonNullable<RemoteGit['pr']>;

function retryAt(headers: Headers) {
  const after = headers.get('retry-after');
  const reset = Number(headers.get('x-ratelimit-reset')) * 1000;
  const time = after
    ? /^\d+$/.test(after)
      ? Date.now() + Number(after) * 1000
      : Date.parse(after)
    : reset;
  return Number.isFinite(time) && time > Date.now() ? time : undefined;
}

// GitHub REST 2026-03-10 removed merge_commit_sha. Ask for the actual
// merge commit, never the temporary potentialMergeCommit used for checks.
const mergeQuery = `query MergeCommit($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    nameWithOwner
    pullRequest(number: $number) { number state mergeCommit { oid } }
  }
}`;
const mergeResult = z.object({
  data: z.object({
    repository: z.object({
      nameWithOwner: z.string(),
      pullRequest: z.object({
        number: positiveId,
        state: z.literal('MERGED'),
        mergeCommit: z.object({ oid: sha }),
      }),
    }),
  }),
});

const graphErrors = z.array(
  z.object({ type: z.string().optional(), message: z.string().optional() }),
);

function rateLimited(headers: Headers) {
  return headers.get('x-ratelimit-remaining') === '0' || headers.has('retry-after');
}

// Even HTTP 200 can contain partial data alongside GraphQL errors.
function checkGraphErrors(value: unknown, headers: Headers) {
  const errors = graphErrors.parse(value);
  if (!errors.length) return;
  if (
    rateLimited(headers) ||
    errors.some((error) => error.type === 'RATE_LIMITED' || /rate limit/i.test(error.message ?? ''))
  )
    throw new RemoteGitError('rate_limit', retryAt(headers));
  throw new RemoteGitError('unavailable');
}

// Only the API host corresponding to the credential can receive it. URL paths
// come from normalized repository names, never provider-supplied response links.
function api(remote: GitRemote, token: string | undefined, signal: AbortSignal) {
  const normalized = parseRemote(remote.url);
  if (!normalized || normalized.provider !== remote.provider || normalized.url !== remote.url)
    throw new RemoteGitError('unavailable');
  const github = remote.provider === 'github';
  if (!github && !token) throw new RemoteGitError('auth');
  const [owner, project, , repository] = new URL(remote.url).pathname.slice(1).split('/');
  const azureProject = 'https://dev.azure.com/' + owner + '/' + project;
  const root = github
    ? 'https://api.github.com/repos/' + owner + '/' + project
    : azureProject + '/_apis';
  const azureRepo = '/git/repositories/' + repository;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (github) headers['X-GitHub-Api-Version'] = '2026-03-10';
  if (token)
    headers.Authorization = github
      ? 'Bearer ' + token
      : 'Basic ' + Buffer.from(':' + token).toString('base64');

  async function request<T>(url: URL, schema: z.ZodType<T>, body?: string) {
    try {
      const result = await fetch(url, {
        method: body ? 'POST' : 'GET',
        headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers,
        body,
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
      });
      if (result.status === 429 || (result.status === 403 && rateLimited(result.headers)))
        throw new RemoteGitError('rate_limit', retryAt(result.headers));
      if (result.status === 401 || result.status === 403) throw new RemoteGitError('auth');
      if (result.status === 404) throw new RemoteGitError('missing');
      if (!result.ok) throw new RemoteGitError('unavailable');
      const payload = await result.json();
      if (body && payload?.errors !== undefined) checkGraphErrors(payload.errors, result.headers);
      return schema.parse(payload);
    } catch (error) {
      if (error instanceof RemoteGitError) throw error;
      throw new RemoteGitError('unavailable');
    }
  }

  function get<T>(path: string, schema: z.ZodType<T>, params: Record<string, string> = {}) {
    const url = new URL(root + path);
    if (!github) url.searchParams.set('api-version', '7.1');
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
    return request(url, schema);
  }

  async function githubMergeCommit(number: number) {
    if (!github || !token) return;
    const { data } = await request(
      new URL('https://api.github.com/graphql'),
      mergeResult,
      JSON.stringify({ query: mergeQuery, variables: { owner, name: project, number } }),
    );
    const { nameWithOwner, pullRequest } = data.repository;
    if (
      nameWithOwner.toLowerCase() !== (owner + '/' + project).toLowerCase() ||
      pullRequest.number !== number
    )
      return;
    return pullRequest.mergeCommit.oid;
  }

  return { get, githubMergeCommit, owner, azureProject, azureRepo, url: remote.url };
}
type Api = ReturnType<typeof api>;

async function githubTip({ get }: Api, ref: string) {
  const tip = await get(
    '/git/ref/heads/' + ref.split('/').map(encodeURIComponent).join('/'),
    z.object({ ref: z.string(), object: z.object({ sha }) }),
  );
  return tip.ref === 'refs/heads/' + ref ? tip.object.sha : undefined;
}

async function azureTip({ get, azureRepo }: Api, ref: string) {
  const refs = await get(
    azureRepo + '/refs',
    z.object({ value: z.array(z.object({ name: z.string(), objectId: sha })) }),
    { filter: 'heads/' + ref, $top: '100' },
  );
  // The Azure filter matches prefixes, including other branches.
  return refs.value.find((r) => r.name === 'refs/heads/' + ref)?.objectId;
}

// Explicit branch tracking captures one exact remote tip before saving. Later
// checks can still verify it if the branch moves, is deleted or is reused.
export async function resolveBranch(
  remote: GitRemote,
  ref: string,
  token: string | undefined,
  signal: AbortSignal,
) {
  if (!branch.safeParse(ref).success) throw new RemoteGitError('branch');
  const client = api(remote, token, signal);
  try {
    const tip = await (remote.provider === 'github'
      ? githubTip(client, ref)
      : azureTip(client, ref));
    if (tip) return tip;
  } catch (error) {
    if (!(error instanceof RemoteGitError) || error.code !== 'missing') throw error;
  }
  throw new RemoteGitError('branch');
}

// Preserve the REST PR if extra details aren't available. Without a verified
// merge commit the release check stays pending, even when CI passed.
async function optional<T>(request: Promise<T>) {
  try {
    return await request;
  } catch (error) {
    if (!(error instanceof RemoteGitError) || error.code === 'rate_limit') throw error;
  }
}

function choose<T extends { number: number; branch: string; head: string }>(
  results: T[],
  target: Target,
) {
  if (target.pr) {
    if (results.length !== 1 || results[0].number !== target.pr)
      throw new RemoteGitError('missing');
    return { selected: results[0] };
  }
  // Reused branch names are not enough to identify an assignment. A full
  // result page may hide another match, so require a manual PR number there.
  const matches = results.filter((pr) => pr.branch === target.branch && pr.head === target.commit);
  if (matches.length === 1 && results.length < 100) return { selected: matches[0] };
  return { ambiguous: results.length > 0 };
}

const githubPull = z
  .object({
    number: positiveId,
    state: z.enum(['open', 'closed']),
    draft: z.boolean().optional(),
    head: z.object({ ref: branch, sha }),
    base: z.object({ repo: z.object({ id: positiveId }) }),
    merged_at: z.iso.datetime({ offset: true }).nullable(),
    merge_commit_sha: sha.nullish(),
  })
  .transform((p) => ({
    number: p.number,
    branch: p.head.ref,
    head: p.head.sha,
    repositoryId: String(p.base.repo.id),
    state:
      p.merged_at && p.state === 'closed'
        ? ('merged' as const)
        : p.state === 'closed'
          ? ('closed' as const)
          : p.draft
            ? ('draft' as const)
            : ('open' as const),
    mergeCommit:
      p.merged_at && p.state === 'closed' ? (p.merge_commit_sha ?? undefined) : undefined,
  }));

async function githubReview({ get }: Api, number: number): Promise<Pr['review']> {
  const reviews = await get(
    '/pulls/' + number + '/reviews',
    z.array(
      z.object({
        user: z.object({ id: positiveId }).nullable(),
        state: z.string(),
      }),
    ),
    { per_page: '100' },
  );
  if (reviews.length >= 100) return 'unknown';
  const votes = new Map<number, string>();
  for (const { user, state } of reviews) {
    if (!user || !['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(state)) continue;
    votes.set(user.id, state);
  }
  const states = [...votes.values()];
  if (states.includes('CHANGES_REQUESTED')) return 'changes';
  return states.includes('APPROVED') ? 'approved' : 'pending';
}

async function githubCi({ get, url }: Api, commit: string): Promise<RemoteGit['ci']> {
  const { workflow_runs: runs } = await get(
    '/actions/runs',
    z.object({
      workflow_runs: z.array(
        z.object({
          id: positiveId,
          head_sha: sha,
          status: z.enum(['completed', 'queued', 'in_progress', 'requested', 'waiting', 'pending']),
          conclusion: z.string().nullable(),
        }),
      ),
    }),
    { head_sha: commit, per_page: '1' },
  );
  const run = runs[0];
  if (!run || run.head_sha !== commit) return;
  return {
    url: url + '/actions/runs/' + run.id,
    state:
      run.status !== 'completed'
        ? 'running'
        : run.conclusion === 'success'
          ? 'passed'
          : ['failure', 'timed_out', 'startup_failure'].includes(run.conclusion ?? '')
            ? 'failed'
            : 'unknown',
  };
}

async function githubInfo(client: Api, target: Target): Promise<RemoteGit> {
  const { get, owner, url } = client;
  const results = target.pr
    ? [await get('/pulls/' + target.pr, githubPull)]
    : target.branch
      ? await get('/pulls', z.array(githubPull), {
          head: owner + ':' + target.branch,
          state: 'all',
          per_page: '100',
        })
      : [];
  const { selected, ambiguous } = choose(results, target);
  const repositoryId =
    results[0]?.repositoryId ?? String((await get('', z.object({ id: positiveId }))).id);
  const ref = selected?.branch ?? target.branch;
  const mergeCommit =
    selected?.state === 'merged' && !selected.mergeCommit
      ? await optional(client.githubMergeCommit(selected.number))
      : selected?.mergeCommit;
  const commit = mergeCommit ?? selected?.head ?? target.commit;
  const [tip, review, ci] = await Promise.all([
    ref ? optional(githubTip(client, ref)) : undefined,
    selected && optional(githubReview(client, selected.number)),
    commit ? optional(githubCi(client, commit)) : undefined,
  ]);
  let pr: Pr | undefined;
  if (selected) {
    const { number, branch, head, state } = selected;
    pr = {
      number,
      branch,
      head,
      state,
      mergeCommit,
      url: url + '/pull/' + number,
      review: review ?? 'unknown',
    };
  }
  return {
    repositoryId,
    pr,
    ambiguous,
    ci,
    branchCommit: tip,
  };
}

const azureCommit = z.object({ commitId: sha });
const azurePull = z
  .object({
    pullRequestId: positiveId,
    sourceRefName: z
      .string()
      .startsWith('refs/heads/')
      .transform((ref) => ref.slice(11))
      .pipe(branch),
    status: z.enum(['active', 'completed', 'abandoned']),
    isDraft: z.boolean().optional(),
    repository: z.object({ id: z.guid() }),
    lastMergeSourceCommit: azureCommit,
    lastMergeCommit: azureCommit.nullish(),
    reviewers: z
      .array(z.object({ vote: z.number(), isRequired: z.boolean().optional() }))
      .optional(),
  })
  .transform((p) => ({
    number: p.pullRequestId,
    branch: p.sourceRefName,
    head: p.lastMergeSourceCommit.commitId,
    repositoryId: p.repository.id,
    state:
      p.status === 'completed'
        ? ('merged' as const)
        : p.status === 'abandoned'
          ? ('closed' as const)
          : p.isDraft
            ? ('draft' as const)
            : ('open' as const),
    merge: p.lastMergeCommit?.commitId,
    reviewers: p.reviewers,
  }));
type AzurePr = z.infer<typeof azurePull>;

function azureReview(reviewers: AzurePr['reviewers']): Pr['review'] {
  if (!reviewers) return 'unknown';
  if (reviewers.some((r) => r.vote < 0)) return 'changes';
  if (reviewers.some((r) => r.isRequired && !r.vote)) return 'pending';
  return reviewers.some((r) => r.vote > 0) ? 'approved' : 'pending';
}

async function azureCi(
  { get, azureProject }: Api,
  repositoryId: string,
  commit: string,
  pull?: AzurePr,
): Promise<RemoteGit['ci']> {
  const { value } = await get(
    '/build/builds',
    z.object({
      value: z.array(
        z.object({
          id: positiveId,
          sourceVersion: z.string(),
          sourceBranch: z.string(),
          repository: z.object({ id: z.string() }),
          status: z.enum(['completed', 'inProgress', 'notStarted', 'postponed', 'cancelling']),
          result: z.string().nullish(),
        }),
      ),
    }),
    { repositoryId, repositoryType: 'TfsGit', $top: '100', queryOrder: 'queueTimeDescending' },
  );
  const build = value.find(
    (b) =>
      b.repository.id.toLowerCase() === repositoryId.toLowerCase() &&
      (b.sourceVersion.toLowerCase() === commit ||
        (pull &&
          b.sourceBranch === 'refs/pull/' + pull.number + '/merge' &&
          b.sourceVersion.toLowerCase() === pull.merge)),
  );
  if (!build) return;
  return {
    url: azureProject + '/_build/results?buildId=' + build.id,
    state:
      build.status !== 'completed'
        ? 'running'
        : build.result === 'succeeded'
          ? 'passed'
          : build.result === 'failed'
            ? 'failed'
            : 'unknown',
  };
}

async function azureInfo(client: Api, target: Target): Promise<RemoteGit> {
  const { get, url, azureRepo } = client;
  // PR endpoints require the target repository ID. Also check the returned
  // repository so an organization-wide PR number cannot select another repo.
  const { id: repositoryId } = await get(azureRepo, z.object({ id: z.guid() }));
  const repo = '/git/repositories/' + repositoryId;
  const results = target.pr
    ? [await get(repo + '/pullrequests/' + target.pr, azurePull)]
    : target.branch
      ? (
          await get(repo + '/pullrequests', z.object({ value: z.array(azurePull) }), {
            'searchCriteria.sourceRefName': 'refs/heads/' + target.branch,
            'searchCriteria.status': 'all',
            $top: '100',
          })
        ).value
      : [];
  if (results.some((p) => p.repositoryId.toLowerCase() !== repositoryId.toLowerCase()))
    throw new RemoteGitError('missing');
  const { selected, ambiguous } = choose(results, target);
  const ref = selected?.branch ?? target.branch;
  const pr: Pr | undefined = selected && {
    number: selected.number,
    branch: selected.branch,
    head: selected.head,
    state: selected.state,
    url: url + '/pullrequest/' + selected.number,
    review: azureReview(selected.reviewers),
    // Active PRs also have a synthetic test merge. Only completed PRs are release candidates.
    mergeCommit: selected.state === 'merged' ? selected.merge : undefined,
  };
  const commit = pr?.mergeCommit ?? pr?.head ?? target.commit;
  const [tip, ci] = await Promise.all([
    ref ? optional(azureTip({ ...client, azureRepo: repo }, ref)) : undefined,
    commit ? optional(azureCi(client, repositoryId, commit, selected)) : undefined,
  ]);
  return {
    repositoryId,
    pr,
    ambiguous,
    ci,
    branchCommit: tip,
  };
}

export async function readRemote(
  remote: GitRemote,
  target: Target,
  token: string | undefined,
  signal: AbortSignal,
): Promise<RemoteGit> {
  const valid = z
    .object({ branch: branch.nullable(), commit: sha.nullable(), pr: positiveId.optional() })
    .safeParse(target);
  if (!valid.success || (!valid.data.commit && !valid.data.pr))
    throw new RemoteGitError('unavailable');
  const client = api(remote, token, signal);
  const result = await (remote.provider === 'github'
    ? githubInfo(client, valid.data)
    : azureInfo(client, valid.data));
  if (signal.aborted) throw new RemoteGitError('unavailable');
  return result;
}

export async function containsCommit(
  remote: GitRemote,
  baseSHA: string,
  activeSHA: string,
  token: string | undefined,
  signal: AbortSignal,
): Promise<boolean> {
  if (!sha.safeParse(baseSHA).success || !sha.safeParse(activeSHA).success)
    throw new RemoteGitError('unavailable');
  const base = baseSHA.toLowerCase(),
    active = activeSHA.toLowerCase();
  const { get, azureRepo } = api(remote, token, signal);
  if (base === active) return true;
  if (remote.provider === 'github') {
    const comparison = await get(
      '/compare/' + base + '...' + active,
      z.object({
        status: z.enum(['ahead', 'behind', 'identical', 'diverged']),
        merge_base_commit: z.object({ sha }),
      }),
      { per_page: '1' },
    );
    return comparison.status === 'ahead' && comparison.merge_base_commit.sha === base;
  }
  const diff = await get(azureRepo + '/diffs/commits', z.object({ commonCommit: sha }), {
    baseVersion: base,
    baseVersionType: 'commit',
    targetVersion: active,
    targetVersionType: 'commit',
    $top: '1',
  });
  return diff.commonCommit === base;
}
