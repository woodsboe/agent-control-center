import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { inspectCheckout } from '../packages/local/git';

let home: string, repo: string;
function git(...args: string[]) {
  return execFileSync('git', args, {
    cwd: repo,
    env: {
      PATH: process.env.PATH,
      NODE_ENV: 'test',
      HOME: home,
      TMPDIR: tmpdir(),
      GIT_CONFIG_NOSYSTEM: '1',
    },
    encoding: 'utf8',
  }).trim();
}

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'acc-git-')));
  repo = join(home, 'Local project');
  mkdirSync(repo);
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Tracker');
  git('config', 'user.email', 'tracker@example.test');
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

it('resolves a folder inside a new checkout and preserves a branch with no commits', async () => {
  mkdirSync(join(repo, 'src'));
  symlinkSync(repo, join(home, 'shortcut'));
  vi.stubEnv('HOME', home);
  vi.stubEnv('GIT_DIR', join(home, 'unrelated'));
  expect(await inspectCheckout('~/shortcut/src')).toEqual({
    path: repo,
    mainPath: repo,
    repository: 'Local project',
    branch: 'main',
    commit: null,
    changed: 0,
    linked: false,
    upstream: null,
    ahead: null,
    behind: null,
  });
});

it('distinguishes a separate Git directory from a linked worktree', async () => {
  git('init', '-q', '--separate-git-dir', join(home, 'metadata'));
  expect(await inspectCheckout(repo)).toMatchObject({ path: repo, mainPath: repo, linked: false });
});

it('groups linked worktrees under the main checkout and recognizes a detached HEAD', async () => {
  git('commit', '--allow-empty', '-qm', 'base');
  const commit = git('rev-parse', 'HEAD');
  const linked = join(home, "agent's #1 & 2 · ø");
  git('worktree', 'add', '-q', '-b', 'feature/local', linked);
  expect(await inspectCheckout(linked)).toMatchObject({
    path: linked,
    mainPath: repo,
    linked: true,
    repository: 'Local project',
    branch: 'feature/local',
    commit,
  });
  git('-C', linked, 'switch', '-q', '--detach');
  expect(await inspectCheckout(linked)).toMatchObject({ branch: null, commit });
  expect(await inspectCheckout(repo)).toMatchObject({ branch: 'main', linked: false });
  git('worktree', 'remove', linked);
  await expect(inspectCheckout(linked)).rejects.toMatchObject({ code: 'missing' });
});

it('counts renames once, counts untracked files and checks local upstream divergence without fetching', async () => {
  writeFileSync(join(repo, '# branch.ab +4 -3'), 'file');
  git('add', '.');
  git('commit', '-qm', 'base');
  git('switch', '-qc', 'tracking');
  git('commit', '--allow-empty', '-qm', 'upstream');
  git('switch', '-q', 'main');
  git('branch', '--set-upstream-to=tracking');
  git('commit', '--allow-empty', '-qm', 'local');
  git('mv', '# branch.ab +4 -3', 'renamed');
  mkdirSync(join(repo, 'src'));
  writeFileSync(join(repo, 'src', 'first\nfile'), '');
  writeFileSync(join(repo, 'src', 'second'), '');
  expect(await inspectCheckout(repo)).toMatchObject({
    changed: 3,
    upstream: 'tracking',
    ahead: 1,
    behind: 1,
  });
});

it('keeps repository filesystem monitors and content filters out of status checks', async () => {
  writeFileSync(join(repo, '.gitattributes'), 'file filter=testing\n');
  writeFileSync(join(repo, 'file'), 'original');
  git('add', '.');
  git('commit', '-qm', 'base');
  git('config', 'core.fsmonitor', 'touch monitor-ran');
  git('config', 'filter.testing.clean', 'touch clean-ran && cat');
  git('config', 'filter.testing.process', 'touch process-ran');
  git('config', 'filter.testing.required', 'true');
  writeFileSync(join(repo, 'file'), 'modified');
  expect(await inspectCheckout(repo)).toMatchObject({ changed: 1 });
  for (const marker of ['monitor-ran', 'clean-ran', 'process-ran'])
    expect(existsSync(join(repo, marker))).toBe(false);
});

it('rejects invalid and missing checkouts with sanitized errors', async () => {
  for (const path of ['.', 'https://example.test', home, join(repo, '.git'), repo + '\0']) {
    await expect(inspectCheckout(path)).rejects.toMatchObject({ code: 'invalid' });
  }
  await expect(inspectCheckout(join(home, 'missing'))).rejects.toMatchObject({
    code: 'missing',
    message: expect.not.stringContaining(home),
  });
});
