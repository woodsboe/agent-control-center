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
  providers,
  type GitHubAccount,
  type Provider,
  type RemoteConnections,
} from '../domain/remote';

const githubOwner = z.string().transform(normalizeGitHubOwner).pipe(z.string());
const githubName = z.strictObject({
  owner: githubOwner.nullable(),
  name: z.string().refine(isGitHubDisplayName),
});

export { hasGitHubConnection };

const config = z
  .strictObject({
    github: z.boolean(),
    githubOwners: z
      .array(githubOwner)
      .transform((owners) => [...new Set(owners)].sort())
      .optional(),
    githubDefaultOwner: githubOwner.optional(),
    githubNames: z.array(githubName).optional(),
    azure: z.boolean(),
    vercel: z.boolean(),
    endpoints: z.array(z.string().refine(validProductionEndpoint)),
  })
  .refine((settings) => {
    const owners = settings.githubNames?.map(({ owner }) => owner) ?? [];
    return (
      (settings.githubDefaultOwner === undefined ||
        hasGitHubConnection(settings, settings.githubDefaultOwner)) &&
      new Set(owners).size === owners.length &&
      owners.every((owner) => hasGitHubConnection(settings, owner))
    );
  });

export const remoteConfigPath = () => join(resolveDataDir(), 'remote.json');

export function providerOwner(provider: Provider, owner?: string) {
  if (!providers.includes(provider)) throw new Error('Invalid provider.');
  if (owner === undefined) return;
  if (provider !== 'github') throw new Error('Only GitHub supports an owner.');
  const key = typeof owner === 'string' && normalizeGitHubOwner(owner);
  if (!key) throw new Error('Enter a GitHub owner without @, spaces or a repository name.');
  return key;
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
  githubAccount?: GitHubAccount,
) {
  const key = providerOwner(provider, owner);
  if (provider !== 'github' && githubAccount !== undefined)
    throw new Error('Only GitHub supports a project account.');
  const settings = getConnections();
  if (provider !== 'github') return settings[provider] ? keychainToken(provider) : undefined;
  // Resolve once. A missing or unreadable selected entry must surface as an
  // error instead of retrying with credentials intended for another account.
  const selected = githubCredential(settings, key, githubAccount);
  if (selected.kind === 'public') return;
  try {
    return await keychainToken('github', selected.kind === 'owner' ? selected.owner : undefined);
  } catch (error) {
    if (githubAccount !== undefined) throw new GitHubAccountUnavailableError();
    throw error;
  }
}
