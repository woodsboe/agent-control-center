import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openTracker, type Tracker } from '../packages/tracker';

// No process can contact Keychain. Reproduce the result of promisify(execFile)
// and exercise real SQLite and route handlers against an isolated workspace.
const keychain = vi.hoisted(() => vi.fn());
const save = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFile: keychain, spawnSync: save }));

const cfg = {
  site: 'https://example.atlassian.net',
  cloudId: '4ca55158-d420-41c5-9c53-e12032d222fe',
  email: 'dev@example.com',
};
const fakeToken = 'test-fixture';
const transport = vi.fn<typeof fetch>();
let dir: string;
let tracker: Tracker;

function configure() {
  writeFileSync(join(dir, 'jira.json'), JSON.stringify(cfg));
}

function issue(key = 'WEB-1', summary = 'Checkout') {
  return Response.json({
    key,
    fields: {
      summary,
      status: { name: 'Open' },
      priority: { name: 'Normal' },
      assignee: { displayName: 'Ada' },
      project: { name: 'Shop' },
    },
  });
}

const host = '127.0.0.1:4120';
const origin = 'http://' + host;
function request(extra: Record<string, string> = {}, method = 'GET', signal?: AbortSignal) {
  return new Request(origin + '/api/snapshot', { headers: { host, ...extra }, method, signal });
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  dir = mkdtempSync(join(tmpdir(), 'acc-api-'));
  vi.stubEnv('ACC_DATA_DIR', dir);
  vi.stubEnv('CODEX_HOME', join(dir, 'codex'));
  vi.stubGlobal('fetch', transport.mockReset());
  save.mockReset().mockReturnValue({ status: 0 });
  keychain.mockReset().mockImplementation((_command, _args, _options, callback) => {
    callback(null, { stdout: fakeToken + '\n', stderr: '' });
  });
  tracker = openTracker(dir);
});

afterEach(() => {
  tracker.close();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

describe('read-only Jira sync', () => {
  it('checks long tokens before saving them through stdin and verifies the Keychain round trip', async () => {
    const { connectJira } = await import('../scripts/jira-connection');
    const token = 'example+'.repeat(32) + '/=';
    transport.mockResolvedValueOnce(issue());
    keychain.mockImplementationOnce((_command, _args, _options, callback) => {
      callback(null, { stdout: token + '\n' });
    });
    await expect(connectJira(cfg, token, 'WEB-1')).resolves.toMatchObject({ key: 'WEB-1' });
    expect(transport).toHaveBeenCalledBefore(save);
    expect(save).toHaveBeenCalledBefore(keychain);
    expect(save).toHaveBeenCalledExactlyOnceWith(
      '/usr/bin/security',
      ['-i'],
      expect.objectContaining({
        input: `add-generic-password -U -s agent-control-center.jira.${cfg.cloudId} -a "${cfg.email}" -X ${Buffer.from(token).toString('hex')}\n`,
        stdio: ['pipe', 'ignore', 'ignore'],
      }),
    );
  });

  it('preserves existing credentials on rejected input and detects truncated Keychain writes', async () => {
    const { connectJira } = await import('../scripts/jira-connection');
    const token = fakeToken.repeat(24);
    await expect(connectJira(cfg, 'a'.repeat(2048))).rejects.toThrow(/too long/);
    await expect(connectJira(cfg, 'a\nb')).rejects.toThrow(/full Jira API token/);
    expect(transport).not.toHaveBeenCalled();
    transport.mockResolvedValueOnce(new Response(token, { status: 401 }));
    await expect(connectJira(cfg, token, 'WEB-1')).rejects.toThrow(
      /^Check Jira credentials and issue access\.$/,
    );
    expect(save).not.toHaveBeenCalled();
    keychain.mockImplementationOnce((_command, _args, _options, callback) => {
      callback(null, { stdout: token.slice(0, 128) + '\n' });
    });
    await expect(connectJira(cfg, token)).rejects.toThrow(/Could not save the full token/);
  });

  it('discovers the tenant from a browse link and verifies a single issue without creating an assignment', async () => {
    const { discoverIssue, checkIssue } = await import('../scripts/jira-connection');
    transport
      .mockResolvedValueOnce(Response.json({ cloudId: cfg.cloudId }))
      .mockResolvedValueOnce(issue());
    const target = await discoverIssue(cfg.site + '/browse/web-1?source=copy#note');
    expect(target).toEqual({ site: cfg.site, key: 'WEB-1', cloudId: cfg.cloudId });
    const [url, discovery] = transport.mock.calls[0];
    expect(url).toBe(cfg.site + '/_edge/tenant_info');
    expect(discovery?.redirect).toBe('error');
    expect(discovery?.headers).toBeUndefined();
    expect(keychain).not.toHaveBeenCalled();
    const result = await checkIssue(cfg, target.key);
    expect(result).toMatchObject({ key: 'WEB-1', status: 'Open' });
    expect(transport).toHaveBeenCalledTimes(2);
    const [endpoint, request] = transport.mock.calls[1];
    expect(new URL(String(endpoint)).pathname).toBe(
      '/ex/jira/' + cfg.cloudId + '/rest/api/3/issue/WEB-1',
    );
    expect(request?.method ?? 'GET').toBe('GET');
    expect(tracker.pendingJiraKeys()).toEqual([]);
  });

  it('rejects unsafe browse links and invalid tenant responses before requesting credentials', async () => {
    const { discoverIssue } = await import('../scripts/jira-connection');
    for (const bad of [
      'https://example.atlassian.net.evil.com/browse/WEB-1',
      'https://name@example.atlassian.net/browse/WEB-1',
      'http://example.atlassian.net/browse/WEB-1',
      cfg.site + '/browse/WEB-1/path',
      'not a URL',
    ]) {
      await expect(discoverIssue(bad)).rejects.toThrow(/issue link/);
    }
    expect(transport).not.toHaveBeenCalled();
    transport.mockResolvedValueOnce(Response.json({ cloudId: 'invalid' }));
    await expect(discoverIssue(cfg.site + '/browse/WEB-1')).rejects.toThrow(/Cloud ID/);
    expect(keychain).not.toHaveBeenCalled();
  });

  it('reports setup failures without exposing a credential or response body', async () => {
    const { checkIssue } = await import('../scripts/jira-connection');
    keychain.mockImplementationOnce((_command, _args, _options, callback) =>
      callback(new Error(fakeToken)),
    );
    await expect(checkIssue(cfg, 'WEB-1')).rejects.toThrow(
      /^Could not read the Jira token from Keychain\.$/,
    );
    expect(transport).not.toHaveBeenCalled();
    transport
      .mockResolvedValueOnce(new Response(fakeToken, { status: 403 }))
      .mockRejectedValueOnce(new Error(fakeToken));
    await expect(checkIssue(cfg, 'WEB-1')).rejects.toThrow(
      /^Check Jira credentials and issue access\.$/,
    );
    await expect(checkIssue(cfg, 'WEB-1')).rejects.toThrow(
      /^Could not read the issue from Jira Cloud\. Check your connection\.$/,
    );
  });

  it('only reads linked issues, joins concurrent refreshes and respects the five minute cache', async () => {
    configure();
    const jira = await import('../src/server/jira');
    tracker.callTool('register_task', { title: 'Standalone' });
    await jira.refreshJira();
    expect(keychain).not.toHaveBeenCalled();
    tracker.callTool('register_task', { title: 'Local note', jira_key: 'WEB-1' });
    tracker.callTool('register_task', { title: 'Joining', jira_key: 'WEB-1' });
    transport.mockResolvedValueOnce(issue());
    await Promise.all([jira.refreshJira(), jira.refreshJira()]);
    expect(keychain).toHaveBeenCalledExactlyOnceWith(
      '/usr/bin/security',
      [
        'find-generic-password',
        '-s',
        'agent-control-center.jira.' + cfg.cloudId,
        '-a',
        cfg.email,
        '-w',
      ],
      expect.objectContaining({ timeout: expect.any(Number) }),
      expect.any(Function),
    );
    expect(transport).toHaveBeenCalledTimes(1);
    const [target, init] = transport.mock.calls[0];
    const url = new URL(String(target));
    expect(url.origin + url.pathname).toBe(
      'https://api.atlassian.com/ex/jira/' + cfg.cloudId + '/rest/api/3/issue/WEB-1',
    );
    expect(url.searchParams.get('fields')?.split(',').sort()).toEqual([
      'assignee',
      'priority',
      'project',
      'status',
      'summary',
    ]);
    expect(init?.method ?? 'GET').toBe('GET');
    expect(init?.body).toBeUndefined();
    expect(init?.redirect).toBe('error');
    expect(new Headers(init?.headers).get('authorization')).toBe(
      'Basic ' + Buffer.from(cfg.email + ':' + fakeToken).toString('base64'),
    );
    const cached = tracker.snapshot().assignments.find((task) => task.jiraKey);
    expect(cached).toMatchObject({
      title: 'Local note',
      jira: {
        key: 'WEB-1',
        status: 'Open',
        project: 'Shop',
        priority: 'Normal',
        assignee: 'Ada',
        summary: 'Checkout',
        url: cfg.site + '/browse/WEB-1',
      },
    });
    vi.advanceTimersByTime(299_999);
    await jira.refreshJira();
    expect(transport).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    transport.mockResolvedValueOnce(issue('WEB-1', 'Updated checkout'));
    await jira.refreshJira();
    expect(transport).toHaveBeenCalledTimes(2);
    expect(tracker.snapshot().assignments.find((task) => task.jiraKey)?.jira?.summary).toBe(
      'Updated checkout',
    );
  });

  it('fetches new keys during the cache interval and honors manual refresh', async () => {
    configure();
    const { refreshJira } = await import('../src/server/jira');
    const { sync } = await import('../src/server/api');
    transport.mockImplementation(async (url) =>
      issue(new URL(String(url)).pathname.split('/').at(-1)),
    );
    tracker.callTool('register_task', { title: 'Original', jira_key: 'WEB-1' });
    await refreshJira();
    tracker.callTool('register_task', { title: 'New', jira_key: 'WEB-2' });
    await refreshJira();
    expect(transport).toHaveBeenCalledTimes(2);
    expect(
      tracker
        .snapshot()
        .assignments.map((task) => task.jira?.key)
        .sort(),
    ).toEqual(['WEB-1', 'WEB-2']);
    const response = await sync(request({ origin }, 'POST'));
    expect(response.status).toBe(200);
    expect(transport).toHaveBeenCalledTimes(4);
    expect(await response.json()).toMatchObject({ site: cfg.site, refreshing: false });
  });

  it.each([401, 403, 404, 500])(
    'retains cached details after HTTP %i and recovers on refresh',
    async (status) => {
      configure();
      tracker.callTool('register_task', { title: 'Local', jira_key: 'WEB-1' });
      const { refreshJira, jiraStatus } = await import('../src/server/jira');
      transport
        .mockResolvedValueOnce(issue())
        .mockResolvedValueOnce(new Response(fakeToken, { status }))
        .mockResolvedValueOnce(issue());
      await refreshJira();
      await refreshJira(true);
      expect(jiraStatus().error).toMatch(
        status === 401 || status === 403 ? /credentials/i : new RegExp(String(status)),
      );
      expect(tracker.snapshot().assignments[0].jira?.summary).toBe('Checkout');
      expect(JSON.stringify([jiraStatus(), tracker.snapshot()])).not.toContain(fakeToken);
      await refreshJira(true);
      expect(jiraStatus().error).toBeUndefined();
    },
  );

  it('honors Retry-After even for a forced refresh', async () => {
    configure();
    tracker.callTool('register_task', { title: 'Local', jira_key: 'WEB-1' });
    const { refreshJira, jiraStatus } = await import('../src/server/jira');
    transport
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '60' } }))
      .mockResolvedValueOnce(issue());
    await refreshJira();
    expect(jiraStatus().error).toMatch(/rate limited/i);
    vi.advanceTimersByTime(59_999);
    await refreshJira(true);
    expect(transport).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    await refreshJira(true);
    expect(jiraStatus().error).toBeUndefined();
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('fails safely with missing or invalid configuration, a locked Keychain or an invalid key', async () => {
    const { fetchIssue, refreshJira, jiraStatus } = await import('../src/server/jira');
    tracker.callTool('register_task', { title: 'Local', jira_key: 'WEB-1' });
    await refreshJira(true);
    expect(jiraStatus().site).toBeUndefined();
    writeFileSync(join(dir, 'jira.json'), JSON.stringify({ ...cfg, site: 'https://example.org' }));
    await refreshJira(true);
    expect(jiraStatus().error).toMatch(/invalid/i);
    expect(keychain).not.toHaveBeenCalled();
    configure();
    keychain.mockImplementationOnce((_command, _args, _options, callback) =>
      callback(new Error(fakeToken)),
    );
    await refreshJira(true);
    expect(jiraStatus().error).toMatch(/Keychain/);
    expect(JSON.stringify(jiraStatus())).not.toContain(fakeToken);
    await expect(fetchIssue(cfg, '../unexpected', fakeToken)).rejects.toThrow(/invalid issue/i);
    expect(transport).not.toHaveBeenCalled();
  });
});

describe('localhost API', () => {
  it('allows same-origin and local reads, including IPv6, but rejects foreign and missing hosts', async () => {
    const { isLocal, read, stream, sync } = await import('../src/server/api');
    const get = read('snapshot');
    expect(isLocal(request({ host: 'localhost:4120' }))).toBe(true);
    expect(isLocal(request({ host: '[::1]:4120', origin: 'http://[::1]:4120' }))).toBe(true);
    expect(isLocal(request({ origin, 'sec-fetch-site': 'same-origin' }, 'POST'))).toBe(true);
    for (const bad of [
      new Request(origin),
      request({ host: 'localhost.example.org' }),
      request({ host: '192.0.2.1' }),
      request({ origin: 'null' }),
      request({ origin: 'http://127.0.0.1:8080' }),
      request({ 'sec-fetch-site': 'cross-site' }),
      request({ 'sec-fetch-site': 'same-site' }),
    ]) {
      expect(get(bad).status).toBe(403);
      expect(stream(bad).status).toBe(403);
    }
    expect((await sync(request({}, 'POST'))).status).toBe(403);
    expect((await sync(request({ origin: 'http://other.example' }, 'POST'))).status).toBe(403);
    expect(vi.getTimerCount()).toBe(0);
    expect(keychain).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  });

  it('serves non-cacheable snapshots and matching section views without private payloads', async () => {
    const { read } = await import('../src/server/api');
    const { run_id, receipt } = tracker.callTool('register_task', { title: 'New task' });
    tracker.recordHook({
      event: 'PostToolUse',
      receipt,
      id: 'hook',
      sessionId: 's',
      at: Date.now(),
    });
    tracker.callTool('report_blocker', { run_id, summary: 'Need direction' });
    const response = read('snapshot')(request());
    expect(response.headers.get('cache-control')).toContain('no-store');
    const data = await response.json();
    expect(JSON.stringify(data)).not.toContain(receipt);
    for (const section of ['assignments', 'sessions', 'attention', 'events'] as const) {
      expect(data[section].length).toBeGreaterThan(0);
      expect(await read(section)(request()).json()).toEqual(data[section]);
    }
  });

  it('streams a full initial snapshot and new data on the next tick, then stops polling on cancel', async () => {
    const { stream } = await import('../src/server/api');
    const response = stream(request());
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const reader = response.body!.getReader();
    const frame = async () => {
      const { value } = await reader.read();
      const text = new TextDecoder().decode(value);
      expect(text).toMatch(/^id: [^\n]+\ndata: [^\n]+\n\n$/);
      return JSON.parse(text.split('\ndata: ')[1]);
    };
    expect((await frame()).assignments).toEqual([]);
    tracker.callTool('register_task', { title: 'Live' });
    await vi.advanceTimersByTimeAsync(1000);
    expect((await frame()).assignments).toMatchObject([{ title: 'Live' }]);
    // Nothing changed in the next 14s, including on the Jira polling ticks.
    await vi.advanceTimersByTimeAsync(14_000);
    expect(new TextDecoder().decode((await reader.read()).value)).toBe(': keep-alive\n\n');
    await reader.cancel();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([true, false])('closes the stream on abort, pre-aborted %s', async (early) => {
    const { stream } = await import('../src/server/api');
    const abort = new AbortController();
    if (early) abort.abort();
    const reader = stream(request({}, 'GET', abort.signal)).body!.getReader();
    if (!early) {
      await reader.read();
      abort.abort();
    }
    expect(vi.getTimerCount()).toBe(0);
    await expect(reader.read()).resolves.toMatchObject({ done: true });
  });
});
