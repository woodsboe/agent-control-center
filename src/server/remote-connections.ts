import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { resolveDataDir } from '../../packages/tracker/database';
import {
  GitHubAccountUnavailableError,
  githubCredential,
  hasGitHubConnection,
  isGitHubDisplayName,
  normalizeGitHubOwner,
} from '../domain/github';
import { validProductionEndpoint } from '../domain/production';
import {
  hasProviderConnection,
  isProviderDisplayName,
  normalizeProviderOwner,
  providerAccess,
  ProviderAccountUnavailableError,
} from '../domain/provider-accounts';
import {
  providers,
  type Provider,
  type ProviderAccount,
  type RemoteConnections,
} from '../domain/remote';

function accountFields(provider: Provider) {
  const key = z
    .string()
    .transform((value) => normalizeOwner(provider, value))
    .pipe(z.string());
  const account = z.strictObject({
    owner: key.nullable(),
    name: z.string().refine(provider === 'github' ? isGitHubDisplayName : isProviderDisplayName),
  });
  return {
    owners: z
      .array(key)
      .transform((keys) => [...new Set(keys)].sort())
      .optional(),
    defaultOwner: key.optional(),
    names: z.array(account).optional(),
  };
}
const github = accountFields('github');
const azure = accountFields('azure');
const vercel = accountFields('vercel');

export { hasGitHubConnection };

const config = z
  .strictObject({
    github: z.boolean(),
    githubOwners: github.owners,
    githubDefaultOwner: github.defaultOwner,
    githubNames: github.names,
    azure: z.boolean(),
    azureOwners: azure.owners,
    azureDefaultOwner: azure.defaultOwner,
    azureNames: azure.names,
    vercel: z.boolean(),
    vercelOwners: vercel.owners,
    vercelDefaultOwner: vercel.defaultOwner,
    vercelNames: vercel.names,
    endpoints: z.array(z.string().refine(validProductionEndpoint)),
  })
  .refine((settings) =>
    providers.every((provider) => {
      const connected = (owner: string | null) =>
        provider === 'github'
          ? hasGitHubConnection(settings, owner)
          : hasProviderConnection(settings, provider, owner);
      const fallback = settings[`${provider}DefaultOwner`];
      const owners = settings[`${provider}Names`]?.map(({ owner }) => owner) ?? [];
      return (
        (fallback === undefined || connected(fallback)) &&
        new Set(owners).size === owners.length &&
        owners.every(connected)
      );
    }),
  );

export const remoteConfigPath = () => join(resolveDataDir(), 'remote.json');

function normalizeOwner(provider: Provider, value: string) {
  return provider === 'github'
    ? normalizeGitHubOwner(value)
    : normalizeProviderOwner(provider, value);
}

export function providerOwner(provider: Provider, owner?: string) {
  if (!providers.includes(provider)) throw new Error('Invalid provider.');
  if (owner === undefined) return;
  const key = typeof owner === 'string' && normalizeOwner(provider, owner);
  if (key) return key;
  if (provider === 'azure') throw new Error('Enter an Azure DevOps organization name.');
  if (provider === 'vercel') throw new Error('Enter a Vercel team ID or local account key.');
  throw new Error('Enter a GitHub owner without @, spaces or a repository name.');
}

export function remoteService(provider: Provider, owner?: string) {
  const key = providerOwner(provider, owner);
  const scope = createHash('sha256').update(resolveDataDir()).digest('hex').slice(0, 20);
  // Keep the original account and service untouched for unscoped credentials.
  return 'agent-control-center.' + provider + '.' + scope + (key ? '.owner.' + key : '');
}

export function getConnections(): RemoteConnections {
  const path = remoteConfigPath();
  if (!existsSync(path)) return { github: false, azure: false, vercel: false, endpoints: [] };
  try {
    return config.parse(JSON.parse(readFileSync(path, 'utf8')));
  } catch {
    throw new Error('Invalid remote.json. Check the local connection settings.');
  }
}

// Both the CLI and the local API edit the latest settings under one lock.
// Returning undefined cancels the write if the connection has disappeared.
export function editConnections(
  change: (settings: RemoteConnections) => RemoteConnections | undefined,
) {
  const path = remoteConfigPath();
  const temp = path + '.lock';
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(temp, '', { flag: 'wx', mode: 0o600 });
  let committed = false;
  try {
    const updated = change(getConnections());
    if (!updated) return;
    const settings = config.parse(updated);
    writeFileSync(temp, JSON.stringify(settings));
    renameSync(temp, path);
    committed = true;
    return settings;
  } finally {
    if (!committed) unlinkSync(temp);
  }
}

export function isAllowedEndpoint(endpoint: string) {
  return getConnections().endpoints.includes(endpoint);
}

export async function keychainToken(provider: Provider, owner?: string) {
  const service = remoteService(provider, owner);
  try {
    const { stdout } = await promisify(execFile)(
      '/usr/bin/security',
      ['find-generic-password', '-s', service, '-a', provider, '-w'],
      { timeout: 10000 },
    );
    const value = stdout.trim();
    if (value) return value;
  } catch {
    /* Do not forward process output. */
  }
  throw new Error('Unable to read the provider token from Keychain.');
}

export async function readRemoteToken(
  provider: Provider,
  owner?: string,
  account?: ProviderAccount,
) {
  const key = providerOwner(provider, owner);
  const settings = getConnections();
  // Resolve once. A missing or unreadable selected entry must surface as an
  // error instead of retrying with credentials intended for another account.
  let credential: string | undefined;
  if (provider === 'github') {
    const selected = githubCredential(settings, key, account);
    if (selected.kind === 'public') return;
    credential = selected.kind === 'owner' ? selected.owner : undefined;
  } else {
    const selected = providerAccess(settings, provider, key, account);
    if (!('owner' in selected)) return;
    if (selected.unavailable) throw new ProviderAccountUnavailableError(provider);
    credential = selected.owner ?? undefined;
  }
  try {
    return await keychainToken(provider, credential);
  } catch (error) {
    if (!account) throw error;
    throw provider === 'github'
      ? new GitHubAccountUnavailableError()
      : new ProviderAccountUnavailableError(provider);
  }
}
