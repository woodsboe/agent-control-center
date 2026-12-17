import { createHash } from 'node:crypto';
import { openTracker, type Tracker } from '../../packages/tracker';
import type { SavedRemote } from '../../packages/tracker/remote';
import { GitHubAccountUnavailableError, githubRepositoryOwner } from '../domain/github';
import { azureOrganization, ProviderAccountUnavailableError } from '../domain/provider-accounts';
import type { GitRemote, ProviderAccount, RemoteConfig, RemoteGit } from '../domain/remote';
import { DeploymentError, verifyDeployment } from './deployments';
import { deliverablePRs, discoverTracking } from './deliverable-tracking';
import { readRemoteToken } from './remote-connections';
import {
  containsCommit,
  parseRemote,
  readRemote,
  RemoteGitError,
  resolveBranch,
} from './remote-git';

const interval = 5 * 60_000;
const retryAfter = new Map<string, number>();
const pending = new Map<string, Promise<void>>();

// Owners can share a default token or rotate a token during a cooldown. Only
// the in-memory backoff map needs to distinguish actual credentials.
function gitScope(provider: GitRemote['provider'], token?: string) {
  const scope =
    provider + ':' + (token ? createHash('sha256').update(token).digest('hex') : 'anonymous');
  const now = Date.now();
  for (const [key, until] of retryAfter) if (until <= now) retryAfter.delete(key);
  const limit = retryAfter.get(scope);
  if (limit) throw new RemoteGitError('rate_limit', limit);
  return scope;
}

function backoff(scope: string, error: unknown) {
  if (error instanceof RemoteGitError && error.code === 'rate_limit')
    retryAfter.set(
      scope,
      Math.max(retryAfter.get(scope) ?? 0, error.retryAt ?? Date.now() + interval),
    );
}

function gitToken({ provider, url }: GitRemote, account?: ProviderAccount) {
  const owner = provider === 'github' ? githubRepositoryOwner(url) : azureOrganization(url);
  if (!owner) throw new RemoteGitError('missing');
  return account ? readRemoteToken(provider, owner, account) : readRemoteToken(provider, owner);
}

export async function pinRemoteBranch(
  url: string,
  branch: string,
  account: ProviderAccount | undefined,
  signal: AbortSignal,
) {
  const remote = parseRemote(url);
  if (!remote) throw new RemoteGitError('missing');
  const token = await gitToken(remote, account);
  const scope = gitScope(remote.provider, token);
  try {
    return await resolveBranch(remote, branch, token, signal);
  } catch (error) {
    backoff(scope, error);
    throw error;
  }
}

// PR tracking follows the provider's exact head until merge. Never use a
// synthetic test merge, a moving branch tip or an old head for a merged PR.
function revision(config: RemoteConfig, git: RemoteGit) {
  if (config.trackBranch) return config.commit ?? undefined;
  if (git.ambiguous) return;
  const { pr } = git;
  if (!pr) return config.pr ? undefined : (config.commit ?? undefined);
  if (config.pr && config.pr === pr.number && pr.state === 'open') return pr.head;
  if (pr.state !== 'merged') return;
  if (config.pr) return config.pr === pr.number ? pr.mergeCommit : undefined;
  if (config.commit === pr.head && config.branch === pr.branch) return pr.mergeCommit;
}

function checkError(error: unknown, remote?: GitRemote) {
  if (error instanceof RemoteGitError && error.code === 'missing' && remote?.provider === 'github')
    return 'GitHub could not find this repository or PR. Check the URL, PR number and GitHub account access.';
  if (
    error instanceof RemoteGitError ||
    error instanceof DeploymentError ||
    error instanceof GitHubAccountUnavailableError ||
    error instanceof ProviderAccountUnavailableError
  )
    return error.message;
  return 'Could not verify this repository. Check provider connections in Settings.';
}

async function check(db: Tracker, { id, state }: SavedRemote): Promise<SavedRemote['state']> {
  const { config } = state;
  const remote = parseRemote(config.url);
  let git = state.git;
  let scope: string | undefined;
  try {
    if (!remote) throw new RemoteGitError('missing');
    const signal = AbortSignal.timeout(30_000);
    const { azure, vercel } = db.providerAccounts(id);
    const token = await gitToken(
      remote,
      remote.provider === 'github' ? db.githubAccount(id) : azure,
    );
    scope = gitScope(remote.provider, token);
    const { commit, deployment: destination } = config;
    // Explicit branch snapshots are commit checks, independent of PR discovery.
    const branch = config.trackBranch ? null : config.branch;
    // A branch can be deleted or reused. Once auto-discovery finds an exact
    // match, follow its number without relaxing the original branch/SHA check.
    const pr = config.trackBranch ? undefined : (config.pr ?? state.git?.pr?.number);
    git = await readRemote(remote, { branch, commit, pr }, token, signal);
    if (!config.pr && pr && (git.pr?.head !== commit || git.pr?.branch !== branch))
      git = { ...git, ambiguous: true };
    const targetSha = revision(config, git);
    let deploymentToken: string | undefined;
    if (targetSha && destination.provider === 'vercel')
      deploymentToken = await readRemoteToken('vercel', destination.teamId, vercel);
    if (targetSha && destination.provider === 'azure-releases') {
      // GitHub-hosted code can be deployed from Azure. Automatic Azure Git
      // and Release identities also resolve separately across organizations.
      deploymentToken =
        remote.provider === 'azure' && azureOrganization(remote.url) === destination.organization
          ? token
          : await readRemoteToken('azure', destination.organization, azure);
    }
    const deployment = await verifyDeployment({
      config: destination,
      repository: remote.url,
      repositoryId: git.repositoryId,
      targetSha,
      token: deploymentToken,
      previous:
        state.deployment?.targetSha === targetSha && state.git?.pr?.state === git.pr?.state
          ? state.deployment
          : undefined,
      contains: (base, head) => containsCommit(remote, base, head, token, signal),
      signal,
    });
    const checkedAt = Date.now();
    const { detectedPr, reuseDeployment } = state;
    return {
      config,
      detectedPr,
      reuseDeployment,
      git,
      deployment,
      attemptedAt: checkedAt,
      checkedAt,
    };
  } catch (error) {
    if (scope) backoff(scope, error);
    // Keep prior proof for rollback detection. Reads mask it until verification succeeds.
    return {
      ...state,
      git,
      attemptedAt: Date.now(),
      error: checkError(error, remote),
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
function dueChecks(stream: Tracker) {
  const now = Date.now();
  return stream
    .remoteMappings()
    .map(({ remote }) => remote)
    .filter(
      ({ state: { attemptedAt } }) =>
        !attemptedAt || attemptedAt > now || now - attemptedAt >= interval,
    )
    .sort((a, b) => (a.state.attemptedAt ?? 0) - (b.state.attemptedAt ?? 0))
    .slice(0, 4);
}

export async function pollRemotes(stream: Tracker) {
  const candidates = deliverablePRs(stream);
  if (!candidates.size && !dueChecks(stream).length) return;
  const db = openTracker();
  try {
    for (const [taskId, prs] of candidates) await discoverTracking(db, taskId, prs);
    await refreshRemotes(db, dueChecks(db));
  } finally {
    db.close();
  }
}
