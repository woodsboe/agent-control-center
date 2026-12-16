import type { GitHubAccess, GitHubAccount, RemoteConnections, RemoteState } from './remote';

// Use the same key for the CLI, Keychain and the repository preview. Keep the
// original repository URL intact for provider links and deployment evidence.
export function normalizeGitHubOwner(value: string) {
  return /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/i.test(value) ? value.toLowerCase() : undefined;
}

export const githubRepositoryName = /^[a-z0-9_.-]{1,100}$/i;

export function githubRepositoryOwner(url: string) {
  const path = /^https:\/\/github\.com\/([^/\\?#\s]+)\/([^/\\?#\s]+)\/?$/i.exec(url);
  if (!path) return;
  try {
    const repository = decodeURIComponent(path[2]).replace(/\.git$/i, '');
    if (repository === '.' || repository === '..' || !githubRepositoryName.test(repository)) return;
    return normalizeGitHubOwner(decodeURIComponent(path[1]));
  } catch {
    return;
  }
}

export function withGitHubDefault(
  settings: RemoteConnections,
  owner: string | null,
): RemoteConnections {
  if (owner === null) {
    const { githubDefaultOwner, ...rest } = settings;
    return rest;
  }
  const key = normalizeGitHubOwner(owner);
  if (!key || !settings.githubOwners?.includes(key))
    throw new Error('GitHub connection not found.');
  return { ...settings, githubDefaultOwner: key };
}

export function hasGitHubConnection(settings: RemoteConnections, owner: string | null) {
  return owner === null ? settings.github : !!settings.githubOwners?.includes(owner);
}

export class GitHubAccountUnavailableError extends Error {
  constructor() {
    super('Project GitHub account is unavailable. Edit tracking to choose another account.');
  }
}

export function githubCredential(
  settings: RemoteConnections,
  owner?: string,
  githubAccount?: GitHubAccount,
) {
  const key = owner === undefined ? undefined : normalizeGitHubOwner(owner);
  if (owner !== undefined && !key) throw new Error('Invalid GitHub owner.');
  // An explicit choice belongs to the project folder. Never replace a
  // removed account with a different token on the next background check.
  if (githubAccount !== undefined) {
    const account = githubAccount?.owner;
    const selected = typeof account === 'string' ? normalizeGitHubOwner(account) : account;
    if (selected === undefined || !hasGitHubConnection(settings, selected))
      throw new GitHubAccountUnavailableError();
    return selected === null
      ? ({ kind: 'default' } as const)
      : ({ kind: 'owner', owner: selected } as const);
  }
  if (key && settings.githubOwners?.includes(key)) return { kind: 'owner', owner: key } as const;
  if (settings.githubDefaultOwner)
    return { kind: 'owner', owner: settings.githubDefaultOwner } as const;
  return settings.github ? ({ kind: 'default' } as const) : ({ kind: 'public' } as const);
}

export function isGitHubDisplayName(value: string) {
  return (
    !!value &&
    value === value.trim() &&
    value.length <= 64 &&
    !/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u.test(value) &&
    !/(?:github_pat_|gh[pousr]_)/i.test(value)
  );
}

export function githubDisplayName(settings: RemoteConnections, owner: string | null) {
  return settings.githubNames?.find((entry) => entry.owner === owner)?.name;
}

// Describe the next check from local settings. The last check may have run
// before the user renamed, selected or removed a connection.
export function githubAccess(
  settings: RemoteConnections | undefined,
  state: RemoteState,
): GitHubAccess | undefined {
  const url =
    state.config?.url ??
    (state.suggestion?.provider === 'github' ? state.suggestion.url : undefined);
  const repositoryOwner = url && githubRepositoryOwner(url);
  if (!repositoryOwner) return;
  if (!settings) return { source: 'unknown' };

  const { githubAccount } = state;
  try {
    const selected = githubCredential(settings, repositoryOwner, githubAccount);
    if (selected.kind === 'public') return { source: 'public' };
    const owner = selected.kind === 'owner' ? selected.owner : null;
    const source = githubAccount ? 'project' : owner === repositoryOwner ? 'owner' : 'default';
    const name = githubDisplayName(settings, owner);
    return name ? { source, owner, name } : { source, owner };
  } catch (error) {
    if (githubAccount && error instanceof GitHubAccountUnavailableError)
      return { source: 'project', owner: githubAccount.owner, unavailable: true };
    throw error;
  }
}

export function withGitHubName(
  settings: RemoteConnections,
  owner: string | null,
  name: string | null,
): RemoteConnections {
  const { githubNames = [], ...rest } = settings;
  const entries = githubNames.filter((entry) => entry.owner !== owner);
  if (name !== null) entries.push({ owner, name });
  return entries.length ? { ...rest, githubNames: entries } : rest;
}
