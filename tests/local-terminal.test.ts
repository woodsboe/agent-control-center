import { homedir } from 'node:os';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CheckoutError } from '../packages/local/git';
import { installedTerminals, openCheckout, testTerminal } from '../packages/local/terminal';

const mocks = vi.hoisted(() => ({ inspect: vi.fn(), execute: vi.fn(), exists: vi.fn() }));
vi.mock('node:child_process', () => ({ execFile: mocks.execute }));
vi.mock('node:fs', () => ({ existsSync: mocks.exists }));
vi.mock('../packages/local/git', async (original) => ({
  ...(await original<typeof import('../packages/local/git')>()),
  inspectCheckout: mocks.inspect,
}));

const checkout = { path: "/Users/test/project's & #1 ? + ; 50%", mainPath: '/Users/test/main' };
beforeEach(() => {
  vi.stubGlobal('process', { ...process, platform: 'darwin' });
  mocks.exists.mockReturnValue(true);
  mocks.inspect.mockResolvedValue(checkout);
  mocks.execute.mockImplementation((_file, _args, _options, callback) => callback(null));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it('opens an encoded Warp folder link using a fixed application without a shell', async () => {
  for (const mode of ['window', 'tab'] as const) {
    await openCheckout(checkout, 'warp', mode);
    expect(mocks.execute).toHaveBeenLastCalledWith(
      '/usr/bin/open',
      [
        '-a',
        '/Applications/Warp.app',
        'warp://action/new_' + mode + '?path=' + encodeURIComponent(checkout.path),
      ],
      { timeout: 5000 },
      expect.any(Function),
    );
  }
});

it('passes one literal folder argument to Terminal, iTerm2 and Finder and tests the home folder', async () => {
  await openCheckout(checkout, 'terminal', 'tab');
  await openCheckout(checkout, 'iterm', 'window');
  await openCheckout(checkout, 'finder', 'tab');
  await testTerminal('iterm', 'tab');
  expect(mocks.execute.mock.calls.map((call) => call[1])).toEqual([
    ['-a', '/System/Applications/Utilities/Terminal.app', checkout.path],
    ['-a', '/Applications/iTerm.app', checkout.path],
    ['-R', checkout.path],
    ['-a', '/Applications/iTerm.app', homedir()],
  ]);
});

it('does not open a stale path, replacement checkout, unsupported app or missing terminal', async () => {
  mocks.inspect.mockRejectedValueOnce(new CheckoutError('missing'));
  await expect(openCheckout(checkout, 'finder', 'tab')).rejects.toMatchObject({ code: 'missing' });
  for (const change of [{ mainPath: '/other/project' }, { path: '/other/checkout' }]) {
    mocks.inspect.mockResolvedValueOnce({ ...checkout, ...change });
    await expect(openCheckout(checkout, 'warp', 'tab')).rejects.toMatchObject({ code: 'invalid' });
  }
  mocks.exists.mockImplementation((path: string) => path.startsWith('/System/'));
  expect(installedTerminals()).toEqual(['terminal']);
  await expect(testTerminal('warp', 'tab')).rejects.toThrow('installed terminal');
  // @ts-expect-error Runtime callers cannot supply their own application.
  await expect(testTerminal('/bin/sh', 'tab')).rejects.toThrow('installed terminal');
  expect(mocks.execute).not.toHaveBeenCalled();
});

it('redacts OS launch errors', async () => {
  mocks.execute.mockImplementationOnce((_file, _args, _options, callback) =>
    callback(new Error(checkout.path)),
  );
  await expect(openCheckout(checkout, 'iterm', 'tab')).rejects.toThrow(
    /^Could not open the folder\./,
  );
});
