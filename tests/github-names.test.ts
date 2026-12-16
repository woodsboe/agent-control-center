import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { allowEndpoint, removeProvider, storeProvider } from '../scripts/remote-connection';
import { POST } from '../src/app/api/remote/route';
import {
  getConnections,
  readRemoteToken,
  remoteConfigPath,
  remoteService,
} from '../src/server/remote-connections';

const find = vi.hoisted(() => vi.fn());
const security = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFile: find, spawnSync: security }));

const legacy = {
  github: true,
  azure: true,
  vercel: false,
  endpoints: ['https://shop.example.com/version'],
};
const initial = { ...legacy, githubOwners: ['acme', 'default'] };
const host = '127.0.0.1:4120';
const origin = 'http://' + host;
let root: string;
function post(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new Request(origin + '/api/remote', {
      method: 'POST',
      headers: { host, origin, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    }),
  );
}
function rename(owner: string | null, name: string | null) {
  return post({ action: 'renameGithub', owner, name });
}
function setDefault(owner: string | null) {
  return post({ action: 'setGithubDefault', owner });
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'acc-names-'));
  vi.stubEnv('ACC_DATA_DIR', root);
  vi.stubGlobal('fetch', vi.fn());
  find.mockReset();
  security.mockReset();
  writeFileSync(remoteConfigPath(), JSON.stringify(initial));
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

it('persists and clears the default by owner, preserving labels without reading any secrets', async () => {
  await rename(null, 'Original');
  await rename('default', 'Team');
  const previous = getConnections();
  const response = await setDefault('DEFAULT');
  const selected = { ...previous, githubDefaultOwner: 'default' };
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ connections: selected });
  expect(await (await post({ action: 'connections' })).json()).toEqual({ connections: selected });
  expect(JSON.parse(readFileSync(remoteConfigPath(), 'utf8'))).toEqual(selected);
  await setDefault('Acme');
  expect(getConnections()).toEqual({ ...previous, githubDefaultOwner: 'acme' });
  expect(await (await setDefault(null)).json()).toEqual({ connections: previous });
  expect(getConnections()).toEqual(previous);
  expect(readdirSync(root)).toEqual(['remote.json']);
  expect(find).not.toHaveBeenCalled();
  expect(security).not.toHaveBeenCalled();
});

it('requires a configured owner and leaves the previous selection unchanged on failure', async () => {
  await setDefault('acme');
  const before = readFileSync(remoteConfigPath(), 'utf8');
  const valid = { action: 'setGithubDefault', owner: 'default' };
  expect((await post(valid, { origin: 'https://other.example.com' })).status).toBe(403);
  expect((await post(valid, { 'content-type': 'text/plain' })).status).toBe(415);
  for (const payload of [
    { owner: undefined },
    { owner: '' },
    { owner: '@acme' },
    { owner: 'a/b' },
    { owner: 42 },
    { token: 'private' },
    { name: 'Team' },
  ])
    expect((await post({ ...valid, ...payload })).status).toBe(400);
  expect((await setDefault('other')).status).toBe(404);
  const lock = remoteConfigPath() + '.lock';
  writeFileSync(lock, 'busy');
  const blocked = await setDefault(null);
  expect(blocked.status).toBe(500);
  expect(await blocked.json()).toEqual({
    error: 'Could not change the default account. Try again.',
  });
  expect(readFileSync(remoteConfigPath(), 'utf8')).toBe(before);
  expect(find).not.toHaveBeenCalled();
  expect(security).not.toHaveBeenCalled();
});

it('uses a single selected credential, follows replacement and restores the original on removal', async () => {
  const original = remoteService('github');
  const acme = remoteService('github', 'acme');
  const other = remoteService('github', 'default');
  const secrets = new Map([
    [original, 'original'],
    [acme, 'selected'],
    [other, 'exact'],
  ]);
  security.mockReturnValue({ status: 0 });
  find.mockImplementation((_cmd, args, _options, done) =>
    done(null, { stdout: secrets.get(args[2]) + '\n' }),
  );
  await rename('acme', 'Shared');
  await setDefault('acme');
  expect(await readRemoteToken('github', 'Other')).toBe('selected');
  expect(await readRemoteToken('github', 'default')).toBe('exact');
  expect(await readRemoteToken('github')).toBe('selected');
  find
    .mockClear()
    .mockImplementationOnce((_cmd, _args, _options, done) => done(new Error('private')));
  await expect(readRemoteToken('github', 'other')).rejects.toThrow(
    'Unable to read the provider token',
  );
  expect(find).toHaveBeenCalledTimes(1);
  expect(find.mock.calls[0][1][2]).toBe(acme);
  secrets.set(acme, 'rotated');
  await storeProvider('github', 'rotated', 'Acme');
  expect(await readRemoteToken('github', 'other')).toBe('rotated');
  expect(getConnections().githubNames).toEqual([{ owner: 'acme', name: 'Shared' }]);
  security.mockReturnValueOnce({ status: 1 });
  expect(() => removeProvider('github', 'acme')).toThrow('Could not remove');
  expect(getConnections().githubDefaultOwner).toBe('acme');
  removeProvider('github', 'Acme');
  expect(getConnections()).toEqual({ ...initial, githubOwners: ['default'] });
  expect(await readRemoteToken('github', 'other')).toBe('original');
  await setDefault('default');
  removeProvider('github');
  expect(await readRemoteToken('github', 'other')).toBe('exact');
  expect((await setDefault(null)).status).toBe(200);
  expect(await readRemoteToken('github', 'other')).toBeUndefined();
  await setDefault('default');
  removeProvider('github', 'default');
  expect(await readRemoteToken('github', 'other')).toBeUndefined();
  expect(getConnections()).toEqual({ ...legacy, github: false });
});

it('rejects a malformed or dangling default without trying another credential', async () => {
  for (const githubDefaultOwner of [null, '', 'missing', '@acme', false]) {
    writeFileSync(remoteConfigPath(), JSON.stringify({ ...initial, githubDefaultOwner }));
    await expect(readRemoteToken('github', 'other')).rejects.toThrow('Invalid remote.json.');
  }
  expect(find).not.toHaveBeenCalled();
});

it('names the default and literal default owner independently, without using credentials', async () => {
  const fallback = { owner: null, name: 'Personal' };
  const scoped = { owner: 'default', name: 'Shared work' };
  const acme = { owner: 'acme', name: 'Øresund team' };
  const first = await rename(null, fallback.name);
  expect(first.status).toBe(200);
  expect(first.headers.get('cache-control')).toBe('private, no-store');
  expect(await first.json()).toEqual({ connections: { ...initial, githubNames: [fallback] } });
  await rename('DEFAULT', scoped.name);
  await rename('acme', 'First name');
  const saved = await rename('AcMe', '  ' + acme.name + '  ');
  const expected = { connections: { ...initial, githubNames: [fallback, scoped, acme] } };
  expect(await saved.json()).toEqual(expected);
  expect(await (await post({ action: 'connections' })).json()).toEqual(expected);
  expect(JSON.parse(readFileSync(remoteConfigPath(), 'utf8'))).toEqual(expected.connections);
  expect(statSync(remoteConfigPath()).mode & 0o777).toBe(0o600);
  await rename(null, null);
  expect(getConnections().githubNames).toEqual([scoped, acme]);
  await rename('default', null);
  await rename('acme', null);
  expect(getConnections()).toEqual(initial);
  expect(readdirSync(root)).toEqual(['remote.json']);
  expect(security).not.toHaveBeenCalled();
  expect(find).not.toHaveBeenCalled();
});

it('rejects missing connections, including a public fallback and stale requests after removal', async () => {
  writeFileSync(remoteConfigPath(), JSON.stringify({ ...initial, github: false }));
  for (const owner of [null, 'other']) {
    expect((await rename(owner, 'Name')).status).toBe(404);
    expect((await rename(owner, null)).status).toBe(404);
  }
  writeFileSync(remoteConfigPath(), JSON.stringify(legacy));
  expect((await rename('acme', 'Name')).status).toBe(404);
  expect((await rename(null, 'x'.repeat(64))).status).toBe(200);
  expect(getConnections()).toEqual({
    ...legacy,
    githubNames: [{ owner: null, name: 'x'.repeat(64) }],
  });
  expect(find).not.toHaveBeenCalled();
  expect(security).not.toHaveBeenCalled();
});

it('rejects hostile inputs and non-local edits without echoing names or changing settings', async () => {
  const valid = { action: 'renameGithub', owner: 'acme', name: 'Studio' };
  expect((await post(valid, { origin: 'https://other.example.com' })).status).toBe(403);
  expect((await post(valid, { 'content-type': 'text/plain' })).status).toBe(415);
  const marker = 'github_pat_fixture';
  for (const name of [
    '',
    ' ',
    'x'.repeat(65),
    'a\nb',
    '\nstart',
    'end\r',
    'name\t',
    'a\u0000b',
    'a\u2028b',
    'a\u202Eb',
    marker,
    'User ghp_fixture',
    {},
    false,
  ]) {
    const response = await post({ ...valid, name });
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain(marker);
  }
  for (const payload of [
    { owner: undefined },
    { name: undefined },
    { owner: '' },
    { owner: 'Acme/repo' },
    { owner: '@acme' },
    { owner: 42 },
    { token: marker },
    { taskId: 'a' },
  ])
    expect((await post({ ...valid, ...payload })).status).toBe(400);
  expect(getConnections()).toEqual(initial);
  expect(find).not.toHaveBeenCalled();
  expect(security).not.toHaveBeenCalled();
});

it('shares the CLI write lock and preserves labels during rotation and unrelated edits', async () => {
  const lock = remoteConfigPath() + '.lock';
  writeFileSync(lock, 'busy');
  const blocked = await rename('Acme', 'Team');
  expect(blocked.status).toBe(500);
  expect(await blocked.json()).toEqual({ error: 'Could not save the display name. Try again.' });
  expect(() => allowEndpoint(legacy.endpoints[0], false)).toThrow();
  expect(readFileSync(lock, 'utf8')).toBe('busy');
  expect(getConnections()).toEqual(initial);
  unlinkSync(lock);
  const names = [
    { owner: 'acme', name: 'Team' },
    { owner: null, name: 'Personal' },
    { owner: 'default', name: 'Shared' },
  ];
  for (const { owner, name } of names) expect((await rename(owner, name)).status).toBe(200);
  security.mockReturnValue({ status: 0 });
  find.mockImplementation((_cmd, _args, _options, done) => done(null, { stdout: 'fixture\n' }));
  await storeProvider('github', 'fixture', 'ACME');
  await storeProvider('github', 'fixture');
  removeProvider('azure');
  allowEndpoint(legacy.endpoints[0], false);
  expect(getConnections()).toEqual({ ...initial, azure: false, endpoints: [], githubNames: names });
  security.mockReturnValueOnce({ status: 1 });
  expect(() => removeProvider('github', 'acme')).toThrow('Could not remove');
  expect(getConnections().githubNames).toEqual(names);
  removeProvider('github', 'Acme');
  expect(getConnections().githubNames).toEqual(names.slice(1));
  expect((await rename('acme', 'Stale')).status).toBe(404);
  removeProvider('github');
  expect(getConnections().githubNames).toEqual(names.slice(2));
  removeProvider('github', 'default');
  expect(getConnections()).toEqual({ github: false, azure: false, vercel: false, endpoints: [] });
});

it('never returns or overwrites malformed labels from disk', async () => {
  const entry = { owner: 'acme', name: 'Sensitive' };
  for (const githubNames of [
    [entry, { ...entry, owner: 'ACME' }],
    [{ ...entry, owner: 'missing' }],
    [{ ...entry, token: 'private' }],
    [{ ...entry, name: 'github_pat_fixture' }],
    [null],
  ]) {
    const content = JSON.stringify({ ...initial, githubNames });
    writeFileSync(remoteConfigPath(), content);
    for (const response of [await post({ action: 'connections' }), await rename('acme', 'Team')]) {
      expect(response.status).toBe(500);
      expect(await response.text()).not.toMatch(/Sensitive|private|github_pat_fixture/);
    }
    expect(readFileSync(remoteConfigPath(), 'utf8')).toBe(content);
  }
  expect(find).not.toHaveBeenCalled();
  expect(security).not.toHaveBeenCalled();
});
