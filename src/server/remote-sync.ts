import { createHash } from 'node:crypto';
import { openTracker, type Tracker } from '../../packages/tracker';
import type { SavedRemote } from '../../packages/tracker/remote';
import { GitHubAccountUnavailableError, githubRepositoryOwner } from '../domain/github';
import { azureOrganization, ProviderAccountUnavailableError } from '../domain/provider-accounts';
import type { GitRemote, RemoteConfig, RemoteGit } from '../domain/remote';
import { DeploymentError, verifyDeployment } from './deployments';
import { readRemoteToken } from './remote-connections';
import { containsCommit, parseRemote, readRemote, RemoteGitError } from './remote-git';

const interval = 5 * 60_000;
const retryAfter = new Map<string, number>();
const pending = new Map<string, Promise<void>>();

// Owners can share a default token or rotate a token during a cooldown. Only
// the in-memory backoff map needs to distinguish actual credentials.
function rateLimitKey(provider: GitRemote['provider'], token?: string) {
  return provider + ':' + (token ? createHash('sha256').update(token).digest('hex') : 'anonymous');
}

// A PR is authoritative, including after a squash merge. A moving branch tip or an
// unmerged PR's head can never substitute for the revision actually integrated.
function revision(config: RemoteConfig, git: RemoteGit) {
  if (git.ambiguous) return;
  const { pr } = git;
  if (!pr) return config.pr ? undefined : (config.commit ?? undefined);
  if (pr.state !== 'merged') return;
  if (config.pr) return config.pr === pr.number ? pr.mergeCommit : undefined;
  if (config.commit === pr.head && config.branch === pr.branch) return pr.mergeCommit;
}

async function check(db: Tracker, { id, state }: SavedRemote): Promise<SavedRemote['state']> {
  const { config } = state;
  const remote = parseRemote(config.url);
  let git = state.git;
  let scope: string | undefined;
  try {
    if (!remote) throw new RemoteGitError('missing');
    const signal = AbortSignal.timeout(30_000);
    const github = remote.provider === 'github';
    const owner = github ? githubRepositoryOwner(remote.url) : azureOrganization(remote.url);
    if (!owner) throw new RemoteGitError('missing');
    const { azure, vercel } = db.providerAccounts(id);
    const account = github ? db.githubAccount(id) : azure;
    const token = account
      ? await readRemoteToken(remote.provider, owner, account)
      : await readRemoteToken(remote.provider, owner);
    scope = rateLimitKey(remote.provider, token);
    const now = Date.now();
    for (const [key, until] of retryAfter) if (until <= now) retryAfter.delete(key);
    const limit = retryAfter.get(scope);
    if (limit) throw new RemoteGitError('rate_limit', limit);
    const { branch, commit } = config;
    // A branch can be deleted or reused. Once auto-discovery finds an exact
    // match, follow its number without relaxing the original branch/SHA check.
    const pr = config.pr ?? state.git?.pr?.number;
    git = await readRemote(remote, { branch, commit, pr }, token, signal);
    if (!config.pr && pr && (git.pr?.head !== commit || git.pr?.branch !== branch))
      git = { ...git, ambiguous: true };
    const targetSha = revision(config, git);
    const deployment = await verifyDeployment({
      config: config.deployment,
      repository: remote.url,
      repositoryId: git.repositoryId,
      targetSha,
      token:
        targetSha && config.deployment.provider === 'vercel'
          ? await readRemoteToken('vercel', config.deployment.teamId, vercel)
          : undefined,
      previous: state.deployment?.targetSha === targetSha ? state.deployment : undefined,
      contains: (base, head) => containsCommit(remote, base, head, token, signal),
      signal,
    });
    const checkedAt = Date.now();
    return { config, git, deployment, attemptedAt: checkedAt, checkedAt };
  } catch (error) {
    if (scope && error instanceof RemoteGitError && error.code === 'rate_limit')
      retryAfter.set(
        scope,
        Math.max(retryAfter.get(scope) ?? 0, error.retryAt ?? Date.now() + interval),
      );
    // Keep prior proof for rollback detection. Reads mask it until verification succeeds.
    return {
      ...state,
      git,
      attemptedAt: Date.now(),
      error:
        error instanceof RemoteGitError ||
        error instanceof DeploymentError ||
        error instanceof GitHubAccountUnavailableError ||
        error instanceof ProviderAccountUnavailableError
          ? error.message
          : 'Could not verify this repository. Check provider connections in Settings.',
    };
  }
}

function refresh(db: Tracker, row: SavedRemote) {
  const running = pending.get(row.version);
  if (running) return running;
  const job = check(db, row)
    .then((state) => {
      db.saveRemote(row, state);
    })
    .finally(() => pending.delete(row.version));
  pending.set(row.version, job);
  return job;
}

export async function refreshRemotes(db: Tracker, records: SavedRemote[]) {
  for (let i = 0; i < records.length; i += 4) {
    // Keep the connection alive for sibling writes even if an earlier write fails.
    const batch = await Promise.allSettled(records.slice(i, i + 4).map((row) => refresh(db, row)));
    const failure = batch.find((result) => result.status === 'rejected');
    if (failure) throw failure.reason;
  }
}

// Include completed assignments. Use a separate connection for writes so closing
// a dashboard tab during a provider request cannot invalidate its result.
export async function pollRemotes(stream: Tracker) {
  const now = Date.now();
  const due = stream
    .remoteMappings()
    .map(({ remote }) => remote)
    .filter(
      ({ state: { attemptedAt } }) =>
        !attemptedAt || attemptedAt > now || now - attemptedAt >= interval,
    )
    .sort((a, b) => (a.state.attemptedAt ?? 0) - (b.state.attemptedAt ?? 0))
    .slice(0, 4);
  if (!due.length) return;
  const db = openTracker();
  try {
    await refreshRemotes(db, due);
  } finally {
    db.close();
  }
}
