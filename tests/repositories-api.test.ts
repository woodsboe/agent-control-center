import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CheckoutError, inspectCheckout } from '../packages/local/git';
import { openCheckout, testTerminal } from '../packages/local/terminal';
import { openTracker, type Tracker } from '../packages/tracker';
import { POST } from '../src/app/api/repositories/route';
import type { GitInfo } from '../src/domain/git';

vi.mock(import('../packages/local/git'), async (original) => ({
  ...(await original()),
  inspectCheckout: vi.fn(),
}));
vi.mock('../packages/local/terminal', () => ({
  installedTerminals: () => ['warp', 'terminal'],
  openCheckout: vi.fn(),
  testTerminal: vi.fn(),
}));

const checkout: GitInfo = {
  path: '/local/worktrees/shop',
  mainPath: '/local/shop',
  repository: 'shop',
  linked: true,
  branch: 'feature',
  commit: 'a'.repeat(40),
  changed: 1,
  upstream: null,
  ahead: null,
  behind: null,
};
const host = '127.0.0.1:4120';
const origin = 'http://' + host;
function post(input: unknown, extra: Record<string, string> = {}, signal?: AbortSignal) {
  return POST(
    new Request(origin + '/api/repositories', {
      method: 'POST',
      headers: { host, origin, 'content-type': 'application/json', ...extra },
      body: JSON.stringify(input),
      signal,
    }),
  );
}

let dir: string;
let db: Tracker;
let taskId: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'acc-repos-'));
  vi.stubEnv('ACC_DATA_DIR', dir);
  db = openTracker(dir);
  taskId = db.callTool('register_task', { title: 'Review' }).task_id;
  vi.mocked(inspectCheckout).mockResolvedValue(checkout);
});
afterEach(() => {
  db.close();
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

it('rejects foreign requests, invalid actions and unknown assignments before inspecting Git', async () => {
  const link = { action: 'link', taskId, path: checkout.path };
  const headers: Record<string, string>[] = [
    { origin: '' },
    { origin: 'https://other.example' },
    { host: 'example.org' },
    { 'sec-fetch-site': 'cross-site' },
  ];
  for (const extra of headers) expect((await post(link, extra)).status).toBe(403);
  expect((await post(link, { 'content-type': 'text/plain' })).status).toBe(415);
  for (const input of [
    { ...link, taskId: 'invalid' },
    { ...link, role: 'x'.repeat(65) },
    { ...link, action: 'run' },
    { ...link, command: 'anything' },
    { action: 'test', target: 'finder', mode: 'tab' },
    { action: 'test', target: 'warp', mode: 'unknown' },
  ])
    expect((await post(input)).status).toBe(400);
  expect((await post({ ...link, taskId: crypto.randomUUID() })).status).toBe(404);
  expect(inspectCheckout).not.toHaveBeenCalled();
  expect(testTerminal).not.toHaveBeenCalled();
});

it('links a checkout once, refreshes the branch and keeps prior data if the checkout disappears', async () => {
  const link = { action: 'link', taskId, path: '~/worktrees/shop/src', role: 'Frontend' };
  const first = await post(link);
  expect(first.headers.get('cache-control')).toBe('private, no-store');
  expect(await first.json()).toMatchObject({
    repositories: [{ ...checkout, role: 'Frontend', originalBranch: 'feature' }],
    terminals: ['warp', 'terminal'],
  });
  expect(inspectCheckout).toHaveBeenCalledExactlyOnceWith(link.path);
  await post(link);
  expect(db.repositories(taskId)).toHaveLength(1);
  expect(JSON.stringify(db.snapshot())).not.toContain(checkout.path);
  const refresh = { action: 'refresh', taskId };
  vi.mocked(inspectCheckout).mockResolvedValueOnce({ ...checkout, branch: 'main', changed: 0 });
  const {
    repositories: [latest],
  } = await (await post(refresh)).json();
  expect(latest).toMatchObject({ branch: 'main', changed: 0, originalBranch: 'feature' });
  vi.mocked(inspectCheckout).mockRejectedValueOnce(new CheckoutError('missing'));
  expect((await (await post(refresh)).json()).repositories).toEqual([
    { ...latest, error: 'missing' },
  ]);
  vi.mocked(inspectCheckout).mockResolvedValueOnce({ ...checkout, mainPath: '/other/shop' });
  expect((await (await post(refresh)).json()).repositories).toEqual([
    { ...latest, error: 'invalid' },
  ]);
  const removed = await post({ action: 'unlink', taskId, id: latest.id });
  expect(await removed.json()).toMatchObject({ repositories: [] });
  expect(db.repositories(taskId)).toEqual([]);
});

it('keeps refreshing other checkouts if one fails and omits checkouts unlinked during inspection', async () => {
  const git = vi.mocked(inspectCheckout);
  const shop = db.linkRepository(taskId, checkout)!;
  const api = db.linkRepository(taskId, {
    ...checkout,
    repository: 'api',
    path: '/local/api',
    mainPath: '/local/api',
    linked: false,
  })!;
  git
    .mockRejectedValueOnce(new Error('private data'))
    .mockResolvedValueOnce({ ...api, changed: 7 });
  const refresh = { action: 'refresh', taskId };
  const result = await post(refresh);
  expect(await result.json()).toMatchObject({
    repositories: [
      { id: shop.id, error: 'unavailable' },
      { id: api.id, changed: 7 },
    ],
  });
  git
    .mockImplementationOnce(async () => {
      db.unlinkRepository(taskId, shop.id);
      return checkout;
    })
    .mockResolvedValueOnce(api);
  const updated = await post(refresh);
  expect(await updated.json()).toMatchObject({ repositories: [{ id: api.id }] });
});

it('does not overwrite a newer Git check that finishes first in another connection', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const link = db.linkRepository(taskId, checkout)!;
  vi.mocked(inspectCheckout).mockImplementationOnce(async () => {
    vi.advanceTimersByTime(100);
    db.refreshRepository(link.id, { ...checkout, branch: 'newer' });
    return { ...checkout, branch: 'older' };
  });
  const response = await post({ action: 'refresh', taskId });
  expect((await response.json()).repositories).toEqual([
    expect.objectContaining({ branch: 'newer' }),
  ]);
  expect(db.repository(link.id)?.branch).toBe('newer');
});

it('never saves a failed or cancelled link and keeps internal errors private', async () => {
  const link = { action: 'link', taskId, path: checkout.path };
  vi.mocked(inspectCheckout).mockRejectedValueOnce(new CheckoutError('invalid'));
  expect(await (await post(link)).json()).toEqual({
    error: 'Choose a folder inside a local Git repository.',
  });
  vi.mocked(inspectCheckout).mockRejectedValueOnce(new Error('private data'));
  const failure = await post(link);
  expect(failure.status).toBe(500);
  expect(await failure.text()).not.toContain('private data');
  const controller = new AbortController();
  vi.mocked(inspectCheckout).mockImplementationOnce(async () => {
    controller.abort();
    return checkout;
  });
  expect((await post(link, {}, controller.signal)).ok).toBe(false);
  expect(db.repositories(taskId)).toEqual([]);
});

it('only opens a linked checkout by ID for its own assignment and a supported destination', async () => {
  const link = db.linkRepository(taskId, checkout)!;
  const action = { action: 'open', taskId, id: link.id, target: 'warp', mode: 'tab' };
  const other = db.callTool('register_task', { title: 'Other' }).task_id;
  expect((await post({ ...action, taskId: other })).status).toBe(404);
  expect((await post({ action: 'unlink', taskId: other, id: link.id })).status).toBe(404);
  expect((await post({ ...action, path: checkout.path })).status).toBe(400);
  expect((await post({ ...action, target: '/bin/sh' })).status).toBe(400);
  expect(openCheckout).not.toHaveBeenCalled();
  for (const target of ['warp', 'finder']) {
    expect(await (await post({ ...action, target })).json()).toEqual({ ok: true });
    expect(openCheckout).toHaveBeenLastCalledWith(link, target, 'tab');
  }
  vi.mocked(openCheckout).mockRejectedValueOnce(new CheckoutError('missing'));
  expect((await post(action)).status).toBe(409);
  vi.mocked(openCheckout).mockRejectedValueOnce(new Error('private data'));
  expect(await (await post(action)).text()).not.toContain('private data');
});

it('lists installed terminals and tests opening the selected app without a client-supplied path', async () => {
  expect(await (await post({ action: 'terminals' })).json()).toEqual({
    terminals: ['warp', 'terminal'],
  });
  const action = { action: 'test', target: 'warp', mode: 'window' };
  expect((await post({ ...action, path: checkout.path })).status).toBe(400);
  expect(await (await post(action)).json()).toEqual({ ok: true });
  expect(testTerminal).toHaveBeenCalledExactlyOnceWith('warp', 'window');
});
