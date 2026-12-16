import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, isAbsolute, join, relative } from 'node:path';
import { promisify } from 'node:util';
import type { GitInfo } from '../../src/domain/git';

const errors = {
  missing: 'The checkout folder could not be found.',
  invalid: 'Enter the absolute path to a local Git checkout.',
  unavailable: 'Could not read the Git checkout. Check its permissions and try again.',
};

export class CheckoutError extends Error {
  constructor(readonly code: keyof typeof errors) {
    super(errors[code]);
  }
}

// Keep inspection local, including in partial clones. Inherited GIT_DIR, config
// overrides, hooks and filesystem monitors must not influence the result.
async function git(cwd: string, ...args: string[]) {
  const { stdout } = await promisify(execFile)(
    '/usr/bin/git',
    [
      '--no-optional-locks',
      '-c',
      'core.fsmonitor=false',
      '-c',
      'core.hooksPath=/dev/null',
      ...args,
    ],
    {
      cwd,
      env: {
        PATH: '/usr/bin:/bin',
        NODE_ENV: process.env.NODE_ENV,
        HOME: homedir(),
        TMPDIR: tmpdir(),
        LC_ALL: 'C',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_NO_LAZY_FETCH: '1',
        GIT_ALLOW_PROTOCOL: '',
        GIT_TERMINAL_PROMPT: '0',
      },
      timeout: 5000,
      maxBuffer: 8 * 1024 * 1024,
    },
  );
  return stdout;
}

// Only inspect the exact checkout previously linked. A missing folder must not
// silently inherit a parent repository's origin. Never store or log the raw URL.
export async function readOrigin<T>(path: string, sanitize: (url: string) => T) {
  try {
    if (!isAbsolute(path) || (await realpath(path)) !== path) return;
    const root = await git(path, 'rev-parse', '--show-toplevel');
    if (root !== path + '\n') return;
    return sanitize((await git(path, 'config', '--local', '--get', 'remote.origin.url')).trim());
  } catch {
    // Missing origin and a checkout that has gone away both mean no suggestion.
    return;
  }
}

// Even git status can invoke a checkout's clean/process filters. Inspect only
// config keys (including worktree-specific config) and disable those drivers.
async function filterOverrides(path: string) {
  const config = await git(path, 'config', '--includes', '--name-only', '--null', '--list');
  const overrides: string[] = [];
  for (const key of new Set(config.split('\0'))) {
    if (!/^filter\..+\.(clean|smudge|process|required)$/i.test(key)) continue;
    if (key.includes('=')) throw new CheckoutError('unavailable');
    overrides.push('-c', key + (key.endsWith('.required') ? '=false' : '='));
  }
  return overrides;
}

function readStatus(output: string) {
  const records = output.split('\0');
  let changed = 0;
  const headers = new Map<string, string>();
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    if (record.startsWith('# ')) {
      const end = record.indexOf(' ', 2);
      headers.set(record.slice(2, end), record.slice(end + 1));
    } else if (record) {
      changed++;
      if (record.startsWith('2 ')) i++; // A rename/copy also has an original pathname.
    }
  }
  const branch = headers.get('branch.head');
  const commit = headers.get('branch.oid');
  if (!branch || !commit) throw new CheckoutError('unavailable');
  const counts = headers.get('branch.ab')?.match(/^\+(\d+) -(\d+)$/);
  return {
    branch: branch === '(detached)' ? null : branch,
    commit: commit === '(initial)' ? null : commit,
    changed,
    upstream: headers.get('branch.upstream') ?? null,
    ahead: counts ? Number(counts[1]) : null,
    behind: counts ? Number(counts[2]) : null,
  };
}

async function mainCheckout(path: string) {
  const listing = await git(path, 'worktree', 'list', '--porcelain', '-z');
  const fields = listing.split('\0');
  if (!fields[0].startsWith('worktree ') || !fields.includes('worktree ' + path))
    throw new CheckoutError('invalid');
  return realpath(fields[0].slice('worktree '.length));
}

export async function inspectCheckout(input: string): Promise<GitInfo> {
  const directory = input.startsWith('~/') ? join(homedir(), input.slice(2)) : input;
  if (!isAbsolute(directory) || /[\x00-\x1f]/.test(directory)) throw new CheckoutError('invalid');
  try {
    const cwd = await realpath(directory);
    const root = await git(
      cwd,
      'rev-parse',
      '--path-format=absolute',
      '--show-toplevel',
      '--git-dir',
      '--git-common-dir',
    );
    const fields = root.replace(/\n$/, '').split('\n');
    if (fields.length !== 3) throw new CheckoutError('invalid');
    const [top, gitDir, commonDir] = fields;
    const path = await realpath(top);
    const subdir = relative(path, cwd);
    if (subdir === '..' || subdir.startsWith('../') || /[\x00-\x1f]/.test(path))
      throw new CheckoutError('invalid');

    // Submodules and --separate-git-dir checkouts can also use a .git file.
    // Only linked worktrees have a per-checkout directory distinct from the common one.
    const linked = gitDir !== commonDir;
    const [mainPath, overrides] = await Promise.all([
      linked ? mainCheckout(path) : path,
      filterOverrides(path),
    ]);
    const status = await git(
      path,
      ...overrides,
      'status',
      '--porcelain=v2',
      '-z',
      '--branch',
      '--ahead-behind',
      '--untracked-files=all',
      '--ignore-submodules=dirty',
    );
    return {
      path,
      mainPath,
      repository: basename(mainPath),
      linked,
      ...readStatus(status),
    };
  } catch (error) {
    if (error instanceof CheckoutError) throw error;
    const failure = error as NodeJS.ErrnoException & { stderr?: string };
    if (failure.code === 'ENOENT' && failure.syscall === 'realpath')
      throw new CheckoutError('missing');
    if (
      failure.code === 'ENOTDIR' ||
      /not a git repository|must be run in a work tree/i.test(failure.stderr ?? '')
    )
      throw new CheckoutError('invalid');
    throw new CheckoutError('unavailable');
  }
}
