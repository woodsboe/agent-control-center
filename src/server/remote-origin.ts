import { readOrigin } from '../../packages/local/git';
import { githubRepositoryName, normalizeGitHubOwner } from '../domain/github';
import type { GitRemote } from '../domain/remote';

const owner = /^[a-z0-9][a-z0-9-]{0,63}$/i;
const azureName = /^[\p{L}\p{M}\p{N}_.() +~-]{1,128}$/u;

// Rebuild a known repository web URL. Origin may include an SSH user, a PAT,
// a query string or a fragment. None of these belong in persisted metadata.
export function parseRemote(input: string): GitRemote | undefined {
  if (
    input.length > 2048 ||
    /[\x00-\x1f\\]/.test(input) ||
    /\/(?:\.|%2e){1,2}(?:\/|$)/i.test(input)
  )
    return;
  const ssh = input.match(/^git@([\w.-]+):(.+)$/);
  let url: URL, parts: string[];
  try {
    url = new URL(ssh ? 'ssh://git@' + ssh[1] + '/' + ssh[2] : input);
    if (
      !['https:', 'ssh:'].includes(url.protocol) ||
      (url.port && !(url.protocol === 'ssh:' && url.port === '22'))
    )
      return;
    parts = url.pathname.slice(1).replace(/\/$/, '').split('/').map(decodeURIComponent);
  } catch {
    return;
  }
  const last = parts.length - 1;
  parts[last] = parts[last].replace(/\.git$/i, '');
  if (parts.some((part) => !part || part.trim() !== part || part === '.' || part === '..')) return;
  const host = url.hostname;
  if (
    host === 'github.com' &&
    parts.length === 2 &&
    normalizeGitHubOwner(parts[0]) &&
    githubRepositoryName.test(parts[1])
  ) {
    return { provider: 'github', url: 'https://github.com/' + parts.join('/') };
  }
  const legacy = host.match(/^([a-z0-9-]+)\.visualstudio\.com$/);
  if (legacy && url.protocol === 'https:') {
    if (parts[0]?.toLowerCase() === 'defaultcollection') parts.shift();
    parts.unshift(legacy[1]);
  } else if (
    ['ssh.dev.azure.com', 'vs-ssh.visualstudio.com'].includes(host) &&
    url.protocol === 'ssh:'
  ) {
    if (parts.shift() !== 'v3') return;
    parts.splice(2, 0, '_git');
  } else if (host !== 'dev.azure.com' || url.protocol !== 'https:') return;
  const [org, project, marker, repository] = parts;
  if (
    parts.length !== 4 ||
    marker !== '_git' ||
    !owner.test(org) ||
    !azureName.test(project) ||
    !azureName.test(repository)
  )
    return;
  return {
    provider: 'azure',
    url: 'https://dev.azure.com/' + parts.map(encodeURIComponent).join('/'),
  };
}

export function localRemote(checkoutPath: string) {
  return readOrigin(checkoutPath, parseRemote);
}
