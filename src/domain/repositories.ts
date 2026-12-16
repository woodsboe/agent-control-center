import type { Terminal, TerminalMode } from './git';
import type { RepositoryLink } from './types';
import type { RemoteClient } from './remote';

export type Checkout = RepositoryLink & { error?: 'missing' | 'invalid' | 'unavailable' };
export type RepositoryState = { repositories: Checkout[]; terminals: Terminal[] };
export type RepositoryChange =
  | { action: 'refresh' }
  | { action: 'link'; path: string; role?: string }
  | { action: 'unlink'; id: string };
export type TerminalPreference = { target: Terminal; mode: TerminalMode };
export type RepositoryClient = {
  remote?: RemoteClient;
  inspect(taskId: string, change: RepositoryChange, signal: AbortSignal): Promise<RepositoryState>;
  terminals(signal: AbortSignal): Promise<Terminal[]>;
  test(preference: TerminalPreference): Promise<void>;
  open(taskId: string, id: string, target: Terminal | 'finder', mode: TerminalMode): Promise<void>;
};

export const terminalNames = { warp: 'Warp', iterm: 'iTerm2', terminal: 'Terminal' } as const;
export const defaultTerminal: TerminalPreference = { target: 'warp', mode: 'tab' };
export function selectedTerminal(terminals: Terminal[], preference: TerminalPreference) {
  return terminals.includes(preference.target) ? preference.target : terminals.at(0);
}

export function repositoryCount(count: number) {
  return count === 1 ? '1 repository' : count + ' repositories';
}

export function revision(branch: string | null, commit: string | null) {
  return (branch || 'Detached HEAD') + ' · ' + (commit?.slice(0, 7) ?? 'No commits yet');
}

export function upstreamStatus({ upstream, ahead, behind }: Checkout) {
  if (!upstream) return 'No upstream configured';
  if (ahead === null || behind === null) return 'Upstream unavailable · ' + upstream;
  if (!ahead && !behind) return 'Up to date with ' + upstream;
  return ahead + ' ahead · ' + behind + ' behind ' + upstream;
}
