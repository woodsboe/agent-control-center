import { spawnSync } from 'node:child_process';
import {
  fetchIssue,
  jiraConfig,
  readJiraToken,
  service,
  SyncError,
  type JiraConfig,
} from '../src/server/jira';

// Only contact the tenant's public discovery endpoint. Never send credentials
// to a URL from a browser link or follow a redirect to a different host.
export async function discoverIssue(link: string) {
  const url = URL.parse(link);
  const issue = url?.pathname.match(/^\/browse\/([A-Z][A-Z0-9_]*-[1-9]\d*)\/?$/i);
  if (
    !url ||
    !issue ||
    url.username ||
    url.password ||
    !jiraConfig.shape.site.safeParse(url.origin).success
  )
    throw new Error('Use an issue link like https://example.atlassian.net/browse/APP-123.');
  const site = url.origin;
  try {
    const response = await fetch(site + '/_edge/tenant_info', {
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error();
    const cloudId = jiraConfig.shape.cloudId.parse((await response.json()).cloudId);
    return { site, cloudId, key: issue[1].toUpperCase() };
  } catch {
    throw new Error('Could not look up the Cloud ID. Check the Jira site and your connection.');
  }
}

async function savedToken(cfg: JiraConfig) {
  return readJiraToken(cfg).catch(() => {
    throw new Error('Could not read the Jira token from Keychain.');
  });
}

export async function checkIssue(cfg: JiraConfig, key: string, token?: string) {
  const credential = token ?? (await savedToken(cfg));
  try {
    return await fetchIssue(cfg, key, credential);
  } catch (error) {
    if (error instanceof SyncError) throw error;
    throw new Error('Could not read the issue from Jira Cloud. Check your connection.');
  }
}

export async function connectJira(settings: JiraConfig, token: string, key?: string) {
  const cfg = jiraConfig.parse(settings);
  if (!/^[!-~]+$/.test(token)) throw new Error('Enter the full Jira API token without spaces.');

  // The macOS security -w prompt uses getpass, which truncates long tokens.
  // Send one command on stdin. Hex keeps token contents out of the command syntax.
  const hex = Buffer.from(token).toString('hex');
  const input = `add-generic-password -U -s ${service(cfg.cloudId)} -a "${cfg.email}" -X ${hex}\n`;
  // security -i splits input at its 4096-byte line buffer.
  if (Buffer.byteLength(input) >= 4096) throw new Error('Token too long for macOS security.');

  // Do not overwrite an existing working token if the new one cannot read the issue.
  const issue = key ? await checkIssue(cfg, key, token) : undefined;
  const result = spawnSync('/usr/bin/security', ['-i'], {
    input,
    stdio: ['pipe', 'ignore', 'ignore'],
    timeout: 30000,
  });
  if (result.status !== 0 || (await savedToken(cfg)) !== token)
    throw new Error('Could not save the full token in Keychain. Check your login keychain.');
  return issue;
}
