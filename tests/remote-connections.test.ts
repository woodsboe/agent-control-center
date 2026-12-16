import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitHubAccountUnavailableError } from '../src/domain/github';
import {
  allowEndpoint,
  parseRemoteCommand,
  removeProvider,
  storeProvider,
} from '../scripts/remote-connection';
import {
  getConnections,
  isAllowedEndpoint,
  readRemoteToken,
  remoteConfigPath,
  remoteService,
} from '../src/server/remote-connections';

const find = vi.hoisted(() => vi.fn());
const security = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFile: find, spawnSync: security }));

const token = 'fixture_' + 'x'.repeat(300);
let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'acc-connections-'));
  vi.stubEnv('ACC_DATA_DIR', root);
  find
    .mockReset()
    .mockImplementation((_cmd, _args, _options, done) => done(null, { stdout: token + '\n' }));
  security.mockReset().mockReturnValue({ status: 0 });
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe('local provider access', () => {
  it('only reads opted-in providers and verifies tokens in a per-workspace Keychain service', async () => {
    expect(await readRemoteToken('github')).toBeUndefined();
    expect(find).not.toHaveBeenCalled();
    await storeProvider('azure', token);
    const service = remoteService('azure');
    expect(security).toHaveBeenCalledWith(
      '/usr/bin/security',
      ['-i'],
      expect.objectContaining({
        input:
          'add-generic-password -U -s ' +
          service +
          ' -a azure -X ' +
          Buffer.from(token).toString('hex') +
          '\n',
      }),
    );
    expect(await readRemoteToken('azure')).toBe(token);
    expect(find.mock.calls[0][1]).toEqual([
      'find-generic-password',
      '-s',
      service,
      '-a',
      'azure',
      '-w',
    ]);
    expect(getConnections()).toEqual({ github: false, azure: true, vercel: false, endpoints: [] });
    expect(readFileSync(remoteConfigPath(), 'utf8')).not.toContain(token);
    expect(statSync(remoteConfigPath()).mode & 0o777).toBe(0o600);
    removeProvider('azure');
    expect(security.mock.calls[1][1]).toEqual([
      'delete-generic-password',
      '-s',
      service,
      '-a',
      'azure',
    ]);
    expect(await readRemoteToken('azure')).toBeUndefined();
    vi.stubEnv('ACC_DATA_DIR', join(root, 'other'));
    expect(remoteService('azure')).not.toEqual(service);
  });
  it('does not enable a provider on failed or truncated reads', async () => {
    await expect(storeProvider('vercel', 'two words')).rejects.toThrow('without spaces');
    await expect(storeProvider('vercel', 'z'.repeat(2400))).rejects.toThrow('too long');
    expect(security).not.toHaveBeenCalled();
    await expect(storeProvider('vercel', token + 'extra')).rejects.toThrow('full token');
    find.mockImplementation((_cmd, _args, _options, done) => done(new Error(token)));
    await expect(storeProvider('vercel', token)).rejects.toThrow(
      'Unable to read the provider token from Keychain.',
    );
    expect(getConnections().vercel).toBe(false);
  });
  it('keeps endpoint approvals exact, reversible and independent of provider credentials', () => {
    const url = 'https://production.example.com/version';
    for (const bad of [
      'http://example.com',
      'https://user@example.com',
      'https://127.0.0.1',
      url + '?token=x',
      url + '#hash',
    ])
      expect(() => allowEndpoint(bad, true)).toThrow('HTTPS');
    allowEndpoint(url, true);
    allowEndpoint(url, true);
    expect(isAllowedEndpoint(url)).toBe(true);
    expect(getConnections().endpoints).toEqual([url]);
    expect(isAllowedEndpoint(url + '/v2')).toBe(false);
    allowEndpoint(url, false);
    expect(isAllowedEndpoint(url)).toBe(false);
    expect(security).not.toHaveBeenCalled();
    expect(find).not.toHaveBeenCalled();
  });
  it('rejects malformed configuration without leaking its contents', () => {
    writeFileSync(remoteConfigPath(), JSON.stringify({ ...getConnections(), token }));
    expect(() => getConnections()).toThrow(
      'Invalid remote.json. Check the local connection settings.',
    );
    expect(find).not.toHaveBeenCalled();
  });
});

describe('GitHub owner connections', () => {
  it('reads only the selected project credential and stops if it is missing or unreadable', async () => {
    writeFileSync(
      remoteConfigPath(),
      JSON.stringify({
        ...getConnections(),
        github: true,
        githubOwners: ['acme', 'other', 'default'],
        githubDefaultOwner: 'other',
      }),
    );
    await readRemoteToken('github', 'acme', { owner: 'DEFAULT' });
    await readRemoteToken('github', 'acme', { owner: null });
    expect(find.mock.calls.map(([, args]) => args[2])).toEqual([
      remoteService('github', 'default'),
      remoteService('github'),
    ]);
    find
      .mockClear()
      .mockImplementationOnce((_cmd, _args, _options, done) => done(new Error(token)));
    await expect(readRemoteToken('github', 'acme', { owner: 'default' })).rejects.toThrow(
      GitHubAccountUnavailableError,
    );
    expect(find).toHaveBeenCalledTimes(1);
    expect(find.mock.calls[0][1][2]).toBe(remoteService('github', 'default'));
    removeProvider('github', 'default');
    removeProvider('github');
    find.mockClear();
    for (const owner of ['default', null]) {
      await expect(readRemoteToken('github', 'acme', { owner })).rejects.toThrow(
        GitHubAccountUnavailableError,
      );
    }
    await expect(readRemoteToken('azure', undefined, { owner: 'other' })).rejects.toThrow(
      'Only GitHub',
    );
    expect(find).not.toHaveBeenCalled();
    await readRemoteToken('github', 'acme');
    expect(find.mock.calls[0][1][2]).toBe(remoteService('github', 'acme'));
  });

  it('accepts a single GitHub slug and preserves the existing CLI syntax', () => {
    for (const command of ['setup', 'remove']) {
      expect(parseRemoteCommand([command, 'github', 'Acme-Web'])).toEqual({
        command,
        provider: 'github',
        owner: 'acme-web',
      });
      for (const provider of ['github', 'azure', 'vercel'])
        expect(parseRemoteCommand([command, provider])).toEqual({
          command,
          provider,
          owner: undefined,
        });
    }
    const url = 'https://production.example.com/version';
    expect(parseRemoteCommand(['allow', url])).toEqual({ command: 'allow', endpoint: url });
    for (const args of [
      [],
      ['setup'],
      ['setup', ''],
      ['other', 'github'],
      ['setup', 'unknown'],
      ['setup', 'github', ''],
      ['remove', 'github', '@acme'],
      ['setup', 'github', 'org/repo'],
      ['setup', 'github', 'acme', 'extra'],
      ['setup', 'azure', 'acme'],
      ['remove', 'vercel', 'acme'],
      ['allow', url, 'acme'],
      ['disallow', url, ''],
    ])
      expect(() => parseRemoteCommand(args)).toThrow();
    expect(security).not.toHaveBeenCalled();
    expect(find).not.toHaveBeenCalled();
  });

  it('rejects invalid owners before any Keychain access, even with a configured default', async () => {
    await storeProvider('github', token);
    security.mockClear();
    find.mockClear();
    for (const [provider, owner] of [
      ['github', ''],
      ['github', ' '],
      ['github', ' org'],
      ['github', 'a b'],
      ['github', '@org'],
      ['github', 'example.org'],
      ['github', 'a/b'],
      ['github', '-s'],
      ['github', 'org\n'],
      ['azure', 'acme'],
      ['vercel', 'acme'],
    ] as const) {
      await expect(storeProvider(provider, token, owner)).rejects.toThrow();
      expect(() => removeProvider(provider, owner)).toThrow();
      await expect(readRemoteToken(provider, owner)).rejects.toThrow();
    }
    expect(getConnections().github).toBe(true);
    expect(security).not.toHaveBeenCalled();
    expect(find).not.toHaveBeenCalled();
  });

  it('isolates scoped, legacy and same-named credentials across reloads, replacement and removal', async () => {
    const entries = new Map<string, string>();
    security.mockImplementation((_cmd, args, options) => {
      if (args[0] === '-i') {
        const [, service, hex] = options.input.match(
          /^add-generic-password -U -s (\S+) -a github -X ([a-f0-9]+)\n$/,
        );
        entries.set(service, Buffer.from(hex, 'hex').toString());
      } else {
        expect(args).toEqual(['delete-generic-password', '-s', expect.any(String), '-a', 'github']);
        entries.delete(args[2]);
      }
      return { status: 0 };
    });
    find.mockImplementation((_cmd, args, _options, done) => {
      expect(args).toEqual([
        'find-generic-password',
        '-s',
        expect.any(String),
        '-a',
        'github',
        '-w',
      ]);
      done(null, { stdout: (entries.get(args[2]) ?? '') + '\n' });
    });
    const legacy = remoteService('github');
    const exact = remoteService('github', 'ACME');
    const namedDefault = remoteService('github', 'default');
    expect(
      new Set([
        legacy,
        exact,
        namedDefault,
        remoteService('azure'),
        remoteService('github', 'azure'),
      ]).size,
    ).toBe(5);
    await storeProvider('github', token);
    await storeProvider('github', token + 'A', 'Acme');
    await storeProvider('github', token + 'B', 'default');
    await storeProvider('github', token + 'C', 'ACME');
    expect(entries).toEqual(
      new Map([
        [legacy, token],
        [exact, token + 'C'],
        [namedDefault, token + 'B'],
      ]),
    );
    vi.resetModules();
    const reloaded = await import('../src/server/remote-connections');
    expect(reloaded.getConnections()).toEqual({
      github: true,
      githubOwners: ['acme', 'default'],
      azure: false,
      vercel: false,
      endpoints: [],
    });
    expect(await reloaded.readRemoteToken('github', 'acMe')).toBe(token + 'C');
    expect(await reloaded.readRemoteToken('github', 'default')).toBe(token + 'B');
    expect(await reloaded.readRemoteToken('github', 'other')).toBe(token);
    expect(await reloaded.readRemoteToken('github')).toBe(token);
    const metadata = readFileSync(remoteConfigPath(), 'utf8');
    const argv = JSON.stringify(
      [...find.mock.calls, ...security.mock.calls].map((call) => call.slice(0, 2)),
    );
    for (const secret of [token, Buffer.from(token).toString('hex')]) {
      expect(metadata).not.toContain(secret);
      expect(argv).not.toContain(secret);
    }
    removeProvider('github', 'ACME');
    expect(entries.has(exact)).toBe(false);
    expect(await readRemoteToken('github', 'acme')).toBe(token);
    removeProvider('github');
    expect(entries.has(legacy)).toBe(false);
    expect(await readRemoteToken('github', 'default')).toBe(token + 'B');
    find.mockClear();
    expect(await readRemoteToken('github', 'unconfigured')).toBeUndefined();
    expect(find).not.toHaveBeenCalled();
    removeProvider('github', 'default');
    expect(entries.size).toBe(0);
    expect(getConnections()).toEqual({ github: false, azure: false, vercel: false, endpoints: [] });
    vi.stubEnv('ACC_DATA_DIR', join(root, 'other'));
    expect(remoteService('github', 'acme')).not.toBe(exact);
  });

  it('does not retry the default when the selected owner credential is unreadable', async () => {
    await storeProvider('github', token);
    await storeProvider('github', token, 'acme');
    find
      .mockClear()
      .mockImplementationOnce((_cmd, _args, _options, done) => done(new Error(token)));
    await expect(readRemoteToken('github', 'acme')).rejects.toThrow(
      'Unable to read the provider token from Keychain.',
    );
    expect(find).toHaveBeenCalledTimes(1);
    expect(find.mock.calls[0][1][2]).toBe(remoteService('github', 'acme'));
    security.mockReturnValueOnce({ status: 1 });
    expect(() => removeProvider('github', 'acme')).toThrow('Could not remove');
    expect(getConnections().githubOwners).toEqual(['acme']);
    removeProvider('github', 'acme');
    expect(await readRemoteToken('github', 'acme')).toBe(token);
  });

  it('preserves independent edits while other credentials are being verified', async () => {
    const endpoint = 'https://production.example.com/version';
    await storeProvider('github', token, 'former');
    const pending = Promise.all([
      storeProvider('github', token, 'web'),
      storeProvider('github', token, 'Acme'),
      storeProvider('vercel', token),
    ]);
    allowEndpoint(endpoint, true);
    removeProvider('github', 'former');
    await pending;
    expect(getConnections()).toEqual({
      github: false,
      githubOwners: ['acme', 'web'],
      azure: false,
      vercel: true,
      endpoints: [endpoint],
    });
  });

  it('normalizes stored owners and fails closed on malformed connection data', async () => {
    const settings = { ...getConnections(), github: true };
    writeFileSync(
      remoteConfigPath(),
      JSON.stringify({ ...settings, githubOwners: ['Web', 'Acme', 'WEB'] }),
    );
    expect(getConnections().githubOwners).toEqual(['acme', 'web']);
    for (const githubOwners of [
      null,
      'acme',
      [null],
      [''],
      ['a/b'],
      ['acme', token],
      { acme: token },
    ]) {
      writeFileSync(remoteConfigPath(), JSON.stringify({ ...settings, githubOwners }));
      await expect(readRemoteToken('github', 'acme')).rejects.toThrow('Invalid remote.json.');
      await expect(storeProvider('github', token, 'acme')).rejects.toThrow('Invalid remote.json.');
      expect(() => removeProvider('github', 'acme')).toThrow('Invalid remote.json.');
    }
    expect(find).not.toHaveBeenCalled();
    expect(security).not.toHaveBeenCalled();
  });
});
