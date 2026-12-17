import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  containsCommit,
  localRemote,
  parseRemote,
  readRemote,
  resolveBranch,
} from '../src/server/remote-git';

const github = { provider: 'github', url: 'https://github.com/acme/web' } as const;
const azure = { provider: 'azure', url: 'https://dev.azure.com/acme/Shop%20Web/_git/api' } as const;
const branch = 'topic/fix#1';
const head = 'a'.repeat(40);
const merge = 'b'.repeat(40);
const active = 'c'.repeat(40);
const pinned = { branch, commit: head };
const manual = { branch: null, commit: null, pr: 41 };
const signal = new AbortController().signal;
const transport = vi.fn<(url: URL, init: RequestInit) => Promise<Response>>();

beforeEach(() => vi.stubGlobal('fetch', transport.mockReset()));
afterEach(() => vi.unstubAllGlobals());

it('resolves exact branch tips for GitHub and Azure Repos without searching pull requests', async () => {
  const ref = 'refs/heads/' + branch;
  transport
    .mockResolvedValueOnce(Response.json({ ref, object: { sha: head } }))
    .mockResolvedValueOnce(
      Response.json({
        value: [
          { name: ref + '-other', objectId: active },
          { name: ref, objectId: merge },
        ],
      }),
    );
  expect(await resolveBranch(github, branch, 'fixture', signal)).toBe(head);
  expect(await resolveBranch(azure, branch, 'fixture', signal)).toBe(merge);
  const [[gh], [az]] = transport.mock.calls;
  expect(gh.pathname).toBe('/repos/acme/web/git/ref/heads/topic/fix%231');
  expect(az.pathname).toBe('/acme/Shop%20Web/_apis/git/repositories/api/refs');
  expect(az.searchParams.get('filter')).toBe('heads/' + branch);
});

it('fails closed on missing, mismatched and malformed branch refs', async () => {
  transport
    .mockResolvedValueOnce(new Response('secret', { status: 404 }))
    .mockResolvedValueOnce(Response.json({ ref: 'refs/heads/another', object: { sha: head } }))
    .mockResolvedValueOnce(
      Response.json({ value: [{ name: 'refs/heads/' + branch + '2', objectId: merge }] }),
    );
  for (const remote of [github, github, azure])
    await expect(resolveBranch(remote, branch, 'fixture', signal)).rejects.toMatchObject({
      code: 'branch',
    });
  await expect(resolveBranch(github, '../other', 'fixture', signal)).rejects.toMatchObject({
    code: 'branch',
  });
  expect(transport).toHaveBeenCalledTimes(3);
});

it.each([
  ['https://user:example@github.com/acme/web.git?token=hidden#x', github],
  ['git@github.com:acme/web.git', github],
  ['ssh://git@github.com/acme/web.git', github],
  ['git@ssh.dev.azure.com:v3/acme/Shop%20Web/api', azure],
  ['https://acme@dev.azure.com/acme/Shop%20Web/_git/api', azure],
  ['https://acme.visualstudio.com/DefaultCollection/Shop%20Web/_git/api', azure],
] as const)('normalizes %s to a credential-free URL', (input, remote) => {
  expect(parseRemote(input)).toEqual(remote);
});

it.each([
  'https://github.com@localhost/acme/web',
  'https://github.com:1234/acme/web',
  'https://github.com.evil.example/acme/web',
  'https://github.com/acme/%2e%2e/acme/web',
  'https://github.com/acme/web%2Fpull%2F1',
  'https://dev.azure.com/acme/project/_git/web%0d%0a',
  'git@other.example:acme/web.git',
  'file:///path/to/web.git',
])('ignores unsupported origin %s', (input) => {
  expect(parseRemote(input)).toBeUndefined();
});

it('reads an origin only at the exact linked root and never returns credentials', async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'acc-remote-')));
  try {
    const repo = join(home, 'web');
    const git = (...args: string[]) =>
      execFileSync('git', args, {
        cwd: home,
        env: {
          PATH: process.env.PATH,
          NODE_ENV: 'test',
          HOME: home,
          GIT_CONFIG_NOSYSTEM: '1',
          TMPDIR: tmpdir(),
        },
      });
    git('init', '-q', repo);
    expect(await localRemote(repo)).toBeUndefined();
    git('-C', repo, 'remote', 'add', 'origin', 'https://user:secret@github.com/acme/web.git');
    expect(await localRemote(repo)).toEqual(github);
    mkdirSync(join(repo, 'nested'));
    symlinkSync(repo, join(home, 'shortcut'));
    expect(await localRemote(join(repo, 'nested'))).toBeUndefined();
    expect(await localRemote(join(home, 'shortcut'))).toBeUndefined();
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

describe('GitHub', () => {
  const pull = {
    number: 41,
    state: 'closed',
    head: { ref: branch, sha: head },
    base: { repo: { id: 123 } },
    merged_at: '2026-01-02T00:00:00Z',
    merge_commit_sha: merge,
  };
  const missingMerge = { ...pull, merge_commit_sha: undefined };
  const pullRequest = { number: 41, state: 'MERGED', mergeCommit: { oid: merge } };
  const repository = { nameWithOwner: 'Acme/Web', pullRequest };
  const graphCalls = () => transport.mock.calls.filter(([url]) => url.pathname === '/graphql');

  function mockMerge(graph: () => Response, rest: unknown = missingMerge) {
    transport.mockImplementation(async ({ pathname }) => {
      if (pathname === '/graphql') return graph();
      if (pathname.endsWith('/pulls/41') || pathname.endsWith('/pulls')) return Response.json(rest);
      if (pathname.endsWith('/actions/runs'))
        return Response.json({
          workflow_runs: [{ id: 9, status: 'completed', conclusion: 'success', head_sha: merge }],
        });
      return new Response(null, { status: 404 });
    });
  }

  it.each([
    ['explicit', manual, missingMerge],
    ['discovered', pinned, [{ ...pull, merge_commit_sha: null }]],
  ] as const)(
    'resolves a missing merge SHA before checking CI for %s PRs',
    async (_, target, rest) => {
      mockMerge(() => Response.json({ data: { repository } }), rest);
      const git = await readRemote(github, target, 'fixture', signal);
      expect(git.pr).toMatchObject({ number: 41, state: 'merged', head, mergeCommit: merge });
      expect(git.ci?.state).toBe('passed');
      expect(
        transport.mock.calls
          .find(([url]) => url.pathname.endsWith('/actions/runs'))?.[0]
          .searchParams.get('head_sha'),
      ).toBe(merge);
      const calls = graphCalls();
      expect(calls).toHaveLength(1);
      const [[url, options]] = calls;
      expect(url.href).toBe('https://api.github.com/graphql');
      expect(options).toMatchObject({
        method: 'POST',
        redirect: 'error',
        cache: 'no-store',
        signal: expect.any(AbortSignal),
      });
      const headers = new Headers(options.headers);
      expect(headers.get('Authorization')).toBe('Bearer fixture');
      expect(headers.get('Content-Type')).toContain('application/json');
      const { query, variables } = JSON.parse(String(options.body));
      expect(variables).toEqual({ owner: 'acme', name: 'web', number: 41 });
      expect(query).toMatch(/mergeCommit\s*\{\s*oid\s*\}/);
      expect(query).not.toContain('mutation');
    },
  );

  it('uses the REST merge SHA directly and keeps anonymous checks on REST', async () => {
    const graph = () => Response.json({ data: { repository } });
    mockMerge(graph, { ...pull, merge_commit_sha: active });
    expect((await readRemote(github, manual, 'fixture', signal)).pr?.mergeCommit).toBe(active);
    mockMerge(graph);
    const anonymous = await readRemote(github, manual, undefined, signal);
    expect(anonymous.pr?.state).toBe('merged');
    expect(anonymous.pr?.mergeCommit).toBeUndefined();
    expect(graphCalls()).toHaveLength(0);
  });

  it.each([
    ['wrong repository', { ...repository, nameWithOwner: 'acme/other' }],
    ['wrong PR', { ...repository, pullRequest: { ...pullRequest, number: 42 } }],
    ['unmerged PR', { ...repository, pullRequest: { ...pullRequest, state: 'CLOSED' } }],
    ['missing commit', { ...repository, pullRequest: { ...pullRequest, mergeCommit: null } }],
    [
      'invalid SHA',
      { ...repository, pullRequest: { ...pullRequest, mergeCommit: { oid: 'short' } } },
    ],
    ['missing repository', null],
  ] as const)(
    'leaves release proof unresolved for GraphQL evidence with %s',
    async (_, candidate) => {
      mockMerge(() => Response.json({ data: { repository: candidate } }));
      const git = await readRemote(github, manual, 'fixture', signal);
      expect(graphCalls()).toHaveLength(1);
      expect(git.pr).toMatchObject({ state: 'merged', head });
      expect(git.pr?.mergeCommit).toBeUndefined();
    },
  );

  it('does not trust partial GraphQL data or leak provider errors into the PR', async () => {
    for (const response of [
      Response.json({ data: { repository }, errors: [{ message: 'secret' }] }),
      new Response('secret', { status: 403 }),
      new Response('secret'),
    ]) {
      mockMerge(() => response);
      const git = await readRemote(github, manual, 'fixture', signal);
      expect(git.pr?.state).toBe('merged');
      expect(git.pr?.mergeCommit).toBeUndefined();
      expect(JSON.stringify(git)).not.toContain('secret');
    }
  });

  it.each([
    ['explicit GraphQL error', 200, 'RATE_LIMITED', '1'],
    ['exhausted quota', 200, undefined, '0'],
    ['HTTP rate limit', 429, undefined, '1'],
  ] as const)('propagates GraphQL rate limits for %s', async (_, status, type, remaining) => {
    const reset = Math.ceil(Date.now() / 1000) + 60;
    mockMerge(() =>
      Response.json(
        { errors: [{ type, message: 'secret' }] },
        {
          status,
          headers: { 'x-ratelimit-reset': String(reset), 'x-ratelimit-remaining': remaining },
        },
      ),
    );
    await expect(readRemote(github, manual, 'fixture', signal)).rejects.toMatchObject({
      code: 'rate_limit',
      retryAt: reset * 1000,
      message: expect.not.stringContaining('secret'),
    });
  });

  it('finds an exact merged PR, reduces the latest review by each user and links its workflow', async () => {
    transport.mockImplementation(async ({ pathname }) => {
      if (pathname.endsWith('/pulls')) return Response.json([pull]);
      if (pathname.endsWith('/reviews'))
        return Response.json([
          { user: { id: 1 }, state: 'CHANGES_REQUESTED' },
          { user: { id: 1 }, state: 'APPROVED' },
          { user: { id: 1 }, state: 'COMMENTED' },
        ]);
      if (pathname.endsWith('/actions/runs'))
        return Response.json({
          workflow_runs: [
            {
              id: 9,
              status: 'completed',
              conclusion: 'success',
              head_sha: merge,
              html_url: 'https://malicious.test/',
            },
          ],
        });
      return Response.json({ ref: 'refs/heads/' + branch, object: { sha: head } });
    });
    expect(await readRemote(github, pinned, undefined, signal)).toMatchObject({
      repositoryId: '123',
      branchCommit: head,
      pr: {
        state: 'merged',
        head,
        branch,
        number: 41,
        mergeCommit: merge,
        review: 'approved',
        url: github.url + '/pull/41',
      },
      ci: { state: 'passed', url: github.url + '/actions/runs/9' },
    });
    const urls = transport.mock.calls.map(([url, options]) => {
      expect(url.origin).toBe('https://api.github.com');
      expect(options).toMatchObject({ method: 'GET', cache: 'no-store', redirect: 'error' });
      expect(new Headers(options.headers).has('Authorization')).toBe(false);
      return url;
    });
    expect(urls[0].searchParams.get('head')).toBe('acme:' + branch);
    expect(urls[0].searchParams.get('state')).toBe('all');
    expect(urls.some((u) => u.pathname.endsWith('/heads/topic/fix%231'))).toBe(true);
    expect(
      urls.find((u) => u.pathname.endsWith('/actions/runs'))?.searchParams.get('head_sha'),
    ).toBe(merge);
  });

  it.each(['open', 'closed'])('ignores synthetic merge SHAs for %s unmerged PRs', async (state) => {
    transport
      .mockResolvedValueOnce(Response.json({ ...pull, state, merged_at: null }))
      .mockImplementation(async () => new Response(null, { status: 403 }));
    const git = await readRemote(github, manual, 'fixture', signal);
    expect(git.pr).toMatchObject({ state, review: 'unknown', head });
    expect(git.pr?.mergeCommit).toBeUndefined();
    expect(graphCalls()).toHaveLength(0);
    expect(git.ci).toBeUndefined();
    expect(transport.mock.calls[0][0].pathname).toBe('/repos/acme/web/pulls/41');
    expect(new Headers(transport.mock.calls[0][1].headers).get('Authorization')).toBe(
      'Bearer fixture',
    );
  });

  it('requires an explicit choice on repeated or mismatched PRs', async () => {
    for (const pulls of [
      [missingMerge, { ...missingMerge, number: 42 }],
      [{ ...missingMerge, head: { ref: branch, sha: active } }],
    ]) {
      transport
        .mockResolvedValueOnce(Response.json(pulls))
        .mockImplementation(async () => new Response(null, { status: 404 }));
      const result = await readRemote(github, pinned, 'fixture', signal);
      expect(result.ambiguous).toBe(true);
      expect(result.pr).toBeUndefined();
      expect(graphCalls()).toHaveLength(0);
    }
  });

  it('never silently drops a missing or mismatched manual PR', async () => {
    transport
      .mockResolvedValueOnce(new Response('secret', { status: 404 }))
      .mockResolvedValueOnce(Response.json({ ...pull, number: 42 }));
    for (let i = 0; i < 2; i++)
      await expect(readRemote(github, manual, undefined, signal)).rejects.toMatchObject({
        code: 'missing',
      });
  });

  it('resolves repository identity without PR discovery when only a commit is pinned', async () => {
    transport
      .mockResolvedValueOnce(Response.json({ id: 123 }))
      .mockResolvedValueOnce(Response.json({ workflow_runs: [] }));
    const git = await readRemote(github, { branch: null, commit: head }, undefined, signal);
    expect(git.repositoryId).toBe('123');
    expect(git.pr).toBeUndefined();
    expect(transport.mock.calls.map(([u]) => u.pathname)).toEqual([
      '/repos/acme/web',
      '/repos/acme/web/actions/runs',
    ]);
  });
});

describe('Azure DevOps', () => {
  const id = 'a1148573-48be-47de-b11b-61d44bbfd997';
  const pull = {
    pullRequestId: 41,
    sourceRefName: 'refs/heads/' + branch,
    status: 'active',
    isDraft: true,
    repository: { id },
    lastMergeCommit: { commitId: merge },
    lastMergeSourceCommit: { commitId: head },
    reviewers: [{ vote: 10 }, { vote: 0, isRequired: true }],
  };

  it('matches active validation builds but excludes a synthetic merge from release proof', async () => {
    const build = {
      id: 57,
      status: 'completed',
      result: 'failed',
      repository: { id },
      sourceBranch: 'refs/pull/41/merge',
      sourceVersion: merge,
    };
    transport.mockImplementation(async ({ pathname }) => {
      if (pathname.endsWith('/repositories/api')) return Response.json({ id });
      if (pathname.endsWith('/pullrequests')) return Response.json({ value: [pull] });
      if (pathname.endsWith('/build/builds'))
        return Response.json({ value: [{ ...build, id: 60, sourceVersion: active }, build] });
      return Response.json({
        value: [
          { name: pull.sourceRefName + '-next', objectId: active },
          { name: pull.sourceRefName, objectId: head },
        ],
      });
    });
    const result = await readRemote(azure, pinned, 'fixture', signal);
    expect(result).toMatchObject({
      repositoryId: id,
      branchCommit: head,
      pr: { state: 'draft', branch, head, review: 'pending', url: azure.url + '/pullrequest/41' },
      ci: {
        state: 'failed',
        url: 'https://dev.azure.com/acme/Shop%20Web/_build/results?buildId=57',
      },
    });
    expect(result.pr?.mergeCommit).toBeUndefined();
    expect(transport.mock.calls[1][0].pathname).toContain('/repositories/' + id + '/pullrequests');
    expect(transport.mock.calls[1][0].searchParams.get('searchCriteria.sourceRefName')).toBe(
      'refs/heads/' + branch,
    );
    for (const [url, options] of transport.mock.calls) {
      expect(url.origin).toBe('https://dev.azure.com');
      expect(url.searchParams.get('api-version')).toBe('7.1');
      expect(new Headers(options.headers).get('Authorization')).toBe(
        'Basic ' + Buffer.from(':fixture').toString('base64'),
      );
    }
  });

  it('uses the completed PR merge and reports a negative review', async () => {
    transport
      .mockResolvedValueOnce(Response.json({ id }))
      .mockResolvedValueOnce(
        Response.json({ ...pull, status: 'completed', reviewers: [{ vote: -10 }] }),
      )
      .mockImplementation(async () => Response.json({ value: [] }));
    const result = await readRemote(azure, manual, 'fixture', signal);
    expect(result.pr).toMatchObject({ state: 'merged', mergeCommit: merge, review: 'changes' });
    expect(result.branchCommit).toBeUndefined();
    expect(result.ci).toBeUndefined();
  });

  it('rejects a manual PR number which belongs to another repository', async () => {
    transport
      .mockResolvedValueOnce(Response.json({ id: 'b1148573-48be-47de-b11b-61d44bbfd997' }))
      .mockResolvedValueOnce(Response.json(pull));
    await expect(readRemote(azure, manual, 'fixture', signal)).rejects.toMatchObject({
      code: 'missing',
    });
  });
});

it('requires a forward comparison from the exact merge base', async () => {
  transport
    .mockResolvedValueOnce(Response.json({ status: 'ahead', merge_base_commit: { sha: merge } }))
    .mockResolvedValueOnce(Response.json({ status: 'behind', merge_base_commit: { sha: active } }))
    .mockResolvedValueOnce(Response.json({ status: 'ahead', merge_base_commit: { sha: head } }))
    .mockResolvedValueOnce(Response.json({ commonCommit: merge }))
    .mockResolvedValueOnce(Response.json({ commonCommit: head }));
  expect(await containsCommit(github, merge, merge, undefined, signal)).toBe(true);
  expect(await containsCommit(github, merge, active, undefined, signal)).toBe(true);
  expect(transport.mock.calls[0][0].pathname).toContain('/compare/' + merge + '...' + active);
  expect(await containsCommit(github, merge, active, undefined, signal)).toBe(false);
  expect(await containsCommit(github, merge, active, undefined, signal)).toBe(false);
  expect(await containsCommit(azure, merge, active, 'fixture', signal)).toBe(true);
  const params = transport.mock.calls[3][0].searchParams;
  expect(params.get('baseVersion')).toBe(merge);
  expect(params.get('targetVersion')).toBe(active);
  expect(await containsCommit(azure, merge, active, 'fixture', signal)).toBe(false);
});

it('rejects invalid targets and credentials before any provider requests', async () => {
  for (const target of [
    { branch, commit: null },
    { branch, commit: 'abc' },
    { ...pinned, branch: '../unsafe' },
    { ...pinned, commit: '0'.repeat(40) },
  ])
    await expect(readRemote(github, target, 'fixture', signal)).rejects.toMatchObject({
      code: 'unavailable',
    });
  await expect(
    readRemote({ ...github, url: azure.url }, pinned, 'fixture', signal),
  ).rejects.toMatchObject({ code: 'unavailable' });
  await expect(readRemote(azure, pinned, undefined, signal)).rejects.toMatchObject({
    code: 'auth',
  });
  await expect(containsCommit(github, 'short', head, undefined, signal)).rejects.toMatchObject({
    code: 'unavailable',
  });
  expect(transport).not.toHaveBeenCalled();
});

it('carries rate-limit retry times and hides private provider errors', async () => {
  const reset = Math.ceil(Date.now() / 1000) + 90;
  transport
    .mockResolvedValueOnce(
      new Response('secret', {
        status: 403,
        headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) },
      }),
    )
    .mockResolvedValueOnce(
      new Response('secret', { status: 429, headers: { 'retry-after': '90' } }),
    )
    .mockRejectedValueOnce(new Error('secret'));
  await expect(readRemote(github, pinned, undefined, signal)).rejects.toMatchObject({
    code: 'rate_limit',
    retryAt: reset * 1000,
  });
  await expect(readRemote(azure, pinned, 'fixture', signal)).rejects.toMatchObject({
    code: 'rate_limit',
    retryAt: expect.any(Number),
  });
  await expect(readRemote(github, pinned, undefined, signal)).rejects.toMatchObject({
    code: 'unavailable',
    message: expect.not.stringContaining('secret'),
  });
});
