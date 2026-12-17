import { spawnSync } from 'node:child_process';
import { withGitHubName } from '../src/domain/github';
import { validProductionEndpoint } from '../src/domain/production';
import { withProviderName } from '../src/domain/provider-accounts';
import { providers, type Provider } from '../src/domain/remote';
import {
  editConnections,
  getConnections,
  keychainToken,
  providerOwner,
  remoteService,
} from '../src/server/remote-connections';

export function parseRemoteCommand([command, value, ...extras]: string[]) {
  const usage =
    'Usage: pnpm remote setup|remove github [owner], azure [organization] or vercel [team-id-or-key], or pnpm remote allow|disallow <https-url>';
  if (!value) throw new Error(usage);
  if (command === 'allow' || command === 'disallow') {
    if (extras.length) throw new Error(usage);
    return { command, endpoint: value } as const;
  }
  const provider = providers.find((p) => p === value);
  if (!provider || (command !== 'setup' && command !== 'remove') || extras.length > 1)
    throw new Error(usage);
  return { command, provider, owner: providerOwner(provider, extras[0]) } as const;
}

export function allowEndpoint(input: string, allowed: boolean) {
  if (!validProductionEndpoint(input))
    throw new Error('Use an HTTPS endpoint without credentials, query, port or fragment.');
  editConnections((settings) => {
    const endpoints = new Set(settings.endpoints);
    if (allowed) endpoints.add(input);
    else endpoints.delete(input);
    return { ...settings, endpoints: [...endpoints] };
  });
}

export async function storeProvider(provider: Provider, token: string, owner?: string) {
  const key = providerOwner(provider, owner);
  getConnections(); // Reject a malformed configuration before changing Keychain.
  if (!/^[!-~]+$/.test(token)) throw new Error('Enter the complete token without spaces.');
  // Match Jira setup. Hex-encoded stdin avoids shell arguments and the short getpass limit.
  const input =
    'add-generic-password -U -s ' +
    remoteService(provider, key) +
    ' -a ' +
    provider +
    ' -X ' +
    Buffer.from(token).toString('hex') +
    '\n';
  if (Buffer.byteLength(input) >= 4096) throw new Error('Token too long for macOS security.');
  const result = spawnSync('/usr/bin/security', ['-i'], {
    input,
    stdio: ['pipe', 'ignore', 'ignore'],
    timeout: 30000,
  });
  if (result.status !== 0 || (await keychainToken(provider, key)) !== token)
    throw new Error('Could not save the full token in Keychain.');
  editConnections((settings) => {
    if (!key) return { ...settings, [provider]: true };
    const owners = `${provider}Owners` as const;
    return { ...settings, [owners]: [...(settings[owners] ?? []), key] };
  });
}

export function removeProvider(provider: Provider, owner?: string) {
  const key = providerOwner(provider, owner);
  editConnections((current) => {
    const owners = `${provider}Owners` as const;
    const fallback = `${provider}DefaultOwner` as const;
    if (key ? !current[owners]?.includes(key) : !current[provider]) return;
    const result = spawnSync(
      '/usr/bin/security',
      ['delete-generic-password', '-s', remoteService(provider, key), '-a', provider],
      { stdio: 'ignore', timeout: 30000 },
    );
    if (result.status !== 0 && result.status !== 44)
      throw new Error('Could not remove the provider token.');
    if (!key) current[provider] = false;
    else {
      current[owners] = current[owners]?.filter((name) => name !== key);
      if (!current[owners]?.length) delete current[owners];
      if (current[fallback] === key) delete current[fallback];
    }
    return provider === 'github'
      ? withGitHubName(current, key ?? null, null)
      : withProviderName(current, provider, key ?? null, null);
  });
}
