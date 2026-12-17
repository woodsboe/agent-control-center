import {
  defaultTerminal,
  terminalNames,
  type RepositoryClient,
  type TerminalPreference,
} from '@/domain/repositories';
import type { Terminal } from '@/domain/git';
import type { RemoteConnections } from '@/domain/remote';

async function request<T>(
  body: object,
  signal?: AbortSignal,
  endpoint = '/api/repositories',
): Promise<T> {
  // Remote checks have their own provider timeouts and can run in batches.
  const timeout = AbortSignal.timeout(endpoint === '/api/remote' ? 90000 : 30000);
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  }).catch(() => {
    throw new Error('Cannot reach the local dashboard. Try again.');
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || 'Request failed. Try again.');
  return result;
}

async function connectionSettings(body: object, signal?: AbortSignal) {
  const result = await request<{ connections: RemoteConnections }>(body, signal, '/api/remote');
  return result.connections;
}

export const repositoryClient: RepositoryClient = {
  remote: {
    azureReleaseOptions: (query, signal) =>
      request({ action: 'azureReleaseOptions', ...query }, signal, '/api/remote'),
    request: (taskId, change, signal) => request({ taskId, ...change }, signal, '/api/remote'),
    connections: (signal) => connectionSettings({ action: 'connections' }, signal),
    renameGithub: (owner, name) => connectionSettings({ action: 'renameGithub', owner, name }),
    setGithubDefault: (owner) => connectionSettings({ action: 'setGithubDefault', owner }),
    renameProvider: (provider, owner, name) =>
      connectionSettings({ action: 'renameProvider', provider, owner, name }),
    setProviderDefault: (provider, owner) =>
      connectionSettings({ action: 'setProviderDefault', provider, owner }),
  },
  inspect: (taskId, change, signal) => request({ taskId, ...change }, signal),
  terminals: async (signal) =>
    (await request<{ terminals: Terminal[] }>({ action: 'terminals' }, signal)).terminals,
  test: (preference) => request({ action: 'test', ...preference }),
  open: (taskId, id, target, mode) => request({ action: 'open', taskId, id, target, mode }),
};

const key = 'acc-terminal';
export function readTerminal(): TerminalPreference {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || 'null');
    if (
      saved &&
      Object.hasOwn(terminalNames, saved.target) &&
      ['tab', 'window'].includes(saved.mode)
    ) {
      return saved;
    }
  } catch {}
  return defaultTerminal;
}
export function saveTerminal(value: TerminalPreference) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}
