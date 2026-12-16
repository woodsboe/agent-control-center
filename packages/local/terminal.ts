import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { terminals, type GitInfo, type Terminal, type TerminalMode } from '../../src/domain/git';
import { CheckoutError, inspectCheckout } from './git';

const bundles: Record<Terminal, string[]> = {
  warp: ['/Applications/Warp.app', join(homedir(), 'Applications/Warp.app')],
  iterm: ['/Applications/iTerm.app', join(homedir(), 'Applications/iTerm.app')],
  terminal: ['/System/Applications/Utilities/Terminal.app'],
};

function application(terminal: Terminal) {
  if (process.platform !== 'darwin' || !terminals.includes(terminal)) return;
  return bundles[terminal].find(existsSync);
}

export function installedTerminals(): Terminal[] {
  return terminals.filter(application);
}

async function launch(path: string, target: Terminal | 'finder', mode: TerminalMode) {
  const args: string[] = [];
  if (target === 'finder') {
    args.push('-R', path);
  } else {
    const app = application(target);
    if (!app) throw new Error('Choose an installed terminal in Settings.');
    // Warp accepts directory links. Terminal and iTerm2 accept a folder
    // directly and follow their own tab/window preferences.
    const action = mode === 'window' ? 'new_window' : 'new_tab';
    const destination =
      target === 'warp' ? 'warp://action/' + action + '?path=' + encodeURIComponent(path) : path;
    args.push('-a', app, destination);
  }
  try {
    await promisify(execFile)('/usr/bin/open', args, { timeout: 5000 });
  } catch {
    throw new Error('Could not open the folder. Check the application and try again.');
  }
}

export async function openCheckout(
  checkout: Pick<GitInfo, 'path' | 'mainPath'>,
  target: Terminal | 'finder',
  mode: TerminalMode,
) {
  const current = await inspectCheckout(checkout.path);
  if (current.path !== checkout.path || current.mainPath !== checkout.mainPath)
    throw new CheckoutError('invalid');
  await launch(current.path, target, mode);
}

export async function testTerminal(target: Terminal, mode: TerminalMode) {
  await launch(homedir(), target, mode);
}
