import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { JiraIssue } from '@/domain/types';
import type { JiraStatus } from '@/domain/workspace';
import { openTracker, resolveDataDir } from '../../packages/tracker';

export const jiraConfig = z.object({
  site: z.string().regex(/^https:\/\/[a-z0-9][a-z0-9-]*\.atlassian\.net$/i),
  cloudId: z.string().uuid(),
  email: z.email(),
});
export type JiraConfig = z.infer<typeof jiraConfig>;
export const service = (cloudId: string) => 'agent-control-center.jira.' + cloudId;
export function configPath() {
  return join(resolveDataDir(), 'jira.json');
}
export function config() {
  const path = configPath();
  return existsSync(path) ? jiraConfig.parse(JSON.parse(readFileSync(path, 'utf8'))) : undefined;
}
const named = z.object({ name: z.string() });
const issueShape = z.object({
  key: z.string(),
  fields: z.object({
    summary: z.string(),
    status: named,
    priority: named.nullish(),
    project: named,
    assignee: z.object({ displayName: z.string() }).nullish(),
  }),
});
export class SyncError extends Error {
  constructor(
    message: string,
    readonly retryAt = 0,
  ) {
    super(message);
  }
}

export async function readJiraToken(cfg: JiraConfig) {
  const { stdout } = await promisify(execFile)(
    '/usr/bin/security',
    ['find-generic-password', '-s', service(cfg.cloudId), '-a', cfg.email, '-w'],
    { timeout: 15000 },
  );
  const token = stdout.trim();
  if (!token) throw new Error('Empty Jira token in Keychain.');
  return token;
}

export async function fetchIssue(cfg: JiraConfig, key: string, token: string): Promise<JiraIssue> {
  if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(key)) throw new SyncError('Invalid issue key.');
  const url = new URL(
    'https://api.atlassian.com/ex/jira/' + cfg.cloudId + '/rest/api/3/issue/' + key,
  );
  url.searchParams.set('fields', 'summary,status,priority,assignee,project');
  const response = await fetch(url, {
    headers: {
      Accept: 'application/json',
      Authorization: 'Basic ' + Buffer.from(cfg.email + ':' + token).toString('base64'),
    },
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    if (response.status === 429)
      throw new SyncError(
        'Jira rate limited requests. Cached details are shown.',
        Date.now() + (Number(response.headers.get('Retry-After')) || 300) * 1000,
      );
    if ([401, 403].includes(response.status))
      throw new SyncError('Check Jira credentials and issue access.');
    throw new SyncError('Could not refresh ' + key + ' (HTTP ' + response.status + ').');
  }
  const { key: resolved, fields: f } = issueShape.parse(await response.json());
  return {
    key: resolved,
    url: cfg.site + '/browse/' + encodeURIComponent(resolved),
    summary: f.summary,
    project: f.project.name,
    status: f.status.name,
    priority: f.priority?.name ?? 'None',
    assignee: f.assignee?.displayName,
    updatedAt: Date.now(),
  };
}
let status: JiraStatus = {};
let nextAttempt = 0,
  rateLimitUntil = 0,
  pending: Promise<void> | undefined;
const attempted = new Set<string>();
export function jiraStatus(): JiraStatus {
  try {
    return { ...status, site: config()?.site, refreshing: status.refreshing ?? false };
  } catch {
    return { error: 'Invalid Jira configuration. Run pnpm jira setup.' };
  }
}
export function refreshJira(force = false) {
  if (pending) return pending;
  if (Date.now() < rateLimitUntil) return Promise.resolve();
  pending = sync(force)
    .catch(() => {
      status.error = 'Jira is unavailable. Check your connection and Keychain token.';
    })
    .finally(() => {
      status.refreshing = false;
      pending = undefined;
    });
  return pending;
}
async function sync(force: boolean) {
  const cfg = config();
  if (!cfg) return;
  const tracker = openTracker();
  try {
    tracker.setJiraSite(cfg.site);
    const full = force || nextAttempt <= Date.now();
    const keys = tracker.pendingJiraKeys().filter((key) => full || !attempted.has(key));
    if (!keys.length) return;
    if (full) {
      nextAttempt = Date.now() + 300000;
      attempted.clear();
    }
    keys.forEach((k) => attempted.add(k));
    status.lastAttempt = Date.now();
    status.refreshing = true;
    if (full) delete status.error;
    const token = await readJiraToken(cfg);
    for (const key of keys) {
      try {
        tracker.saveJira(key, await fetchIssue(cfg, key, token));
      } catch (err) {
        if (!(err instanceof SyncError)) throw err;
        status.error = err.message;
        if (err.retryAt) {
          rateLimitUntil = err.retryAt;
          break;
        }
        if (err.message.startsWith('Check Jira')) break;
      }
    }
  } finally {
    tracker.close();
  }
}
