import { githubAccess, isGitHubDisplayName } from './github';
import type {
  AccountProvider,
  ProviderAccess,
  ProviderAccount,
  RemoteConnections,
  RemoteState,
} from './remote';
import { normalizeAzureOrganization, parseRemote } from './remote-origin';

// Account labels are public metadata. The token prompt is terminal-only.
const tokenPattern = /(?:vc[apu]_|azdo_|azdo[a-z0-9]{20,}|[a-z0-9]{20,}azdo)/i;

export function isProviderDisplayName(value: string) {
  return isGitHubDisplayName(value) && !tokenPattern.test(value);
}

export function normalizeProviderOwner(provider: AccountProvider, value: string) {
  if (provider === 'azure') {
    const org = normalizeAzureOrganization(value);
    return org && !tokenPattern.test(org) ? org : undefined;
  }
  // Match team IDs exactly. A local key like "personal" can also be chosen
  // explicitly or made the default for projects with no team ID.
  if (value.startsWith('team_'))
    return /^team_[a-zA-Z0-9_-]{1,128}$/.test(value) ? value : undefined;
  return /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(value) && isProviderDisplayName(value)
    ? value
    : undefined;
}

export function azureOrganization(url: string) {
  const remote = parseRemote(url);
  if (remote?.provider === 'azure') return new URL(remote.url).pathname.split('/')[1].toLowerCase();
}

// Resolve labels at display time so renames and default changes are visible
// without modifying the evidence from the previous check.
export function withAccountAccess(
  settings: RemoteConnections | undefined,
  state: RemoteState,
): RemoteState {
  const organization = azureOrganization(state.config?.url ?? state.suggestion?.url ?? '');
  const deployment = state.config?.deployment;
  return {
    ...state,
    githubAccess: githubAccess(settings, state),
    azureAccess: organization
      ? providerAccess(settings, 'azure', organization, state.azureAccount)
      : undefined,
    azureReleaseAccess:
      deployment?.provider === 'azure-releases'
        ? providerAccess(settings, 'azure', deployment.organization, state.azureAccount)
        : undefined,
    vercelAccess:
      deployment?.provider === 'vercel'
        ? providerAccess(settings, 'vercel', deployment.teamId, state.vercelAccount)
        : undefined,
  };
}

export function hasProviderConnection(
  settings: RemoteConnections,
  provider: AccountProvider,
  owner: string | null,
) {
  return owner === null ? settings[provider] : !!settings[`${provider}Owners`]?.includes(owner);
}

export function withProviderName(
  settings: RemoteConnections,
  provider: AccountProvider,
  owner: string | null,
  name: string | null,
): RemoteConnections {
  const field = `${provider}Names` as const;
  const names = (settings[field] ?? []).filter((entry) => entry.owner !== owner);
  if (name !== null) names.push({ owner, name });
  const result = { ...settings };
  if (names.length) result[field] = names;
  else delete result[field];
  return result;
}

export function withProviderDefault(
  settings: RemoteConnections,
  provider: AccountProvider,
  owner: string | null,
): RemoteConnections {
  const field = `${provider}DefaultOwner` as const;
  const result = { ...settings };
  if (owner === null) delete result[field];
  else {
    const key = normalizeProviderOwner(provider, owner);
    if (!key || !hasProviderConnection(settings, provider, key))
      throw new Error('Connection not found.');
    result[field] = key;
  }
  return result;
}

export class ProviderAccountUnavailableError extends Error {
  constructor(provider: AccountProvider) {
    const label = provider === 'azure' ? 'Azure DevOps' : 'Vercel';
    super('Project ' + label + ' account is unavailable. Edit tracking to choose another account.');
  }
}

// Shared by the repository card, the editor preview and the Keychain reader.
// Only an automatic choice may fall through to a different account.
export function providerAccess(
  settings: RemoteConnections | undefined,
  provider: AccountProvider,
  match: string | undefined,
  account?: ProviderAccount,
): ProviderAccess {
  if (!settings) return { source: 'unknown' };
  const exact = match && normalizeProviderOwner(provider, match);
  const fallback = settings[`${provider}DefaultOwner`] ?? null;
  let owner: string | null;
  let source: 'project' | 'owner' | 'default';
  if (account) {
    const key = account.owner === null ? null : normalizeProviderOwner(provider, account.owner);
    if (key === undefined || !hasProviderConnection(settings, provider, key))
      return { source: 'project', owner: account.owner, unavailable: true };
    owner = key;
    source = 'project';
  } else if (
    exact &&
    (provider === 'azure' || exact.startsWith('team_')) &&
    hasProviderConnection(settings, provider, exact)
  ) {
    owner = exact;
    source = 'owner';
  } else {
    if (!hasProviderConnection(settings, provider, fallback)) return { source: 'none' };
    owner = fallback;
    source = 'default';
  }
  const name = settings[`${provider}Names`]?.find((entry) => entry.owner === owner)?.name;
  return name ? { source, owner, name } : { source, owner };
}
