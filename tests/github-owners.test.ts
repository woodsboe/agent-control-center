import { expect, it } from 'vitest';
import {
  GitHubAccountUnavailableError,
  githubAccess,
  githubCredential,
  githubDisplayName,
  githubRepositoryOwner,
  hasGitHubConnection,
  normalizeGitHubOwner,
  withGitHubDefault,
  withGitHubName,
} from '../src/domain/github';
import { parseRemote } from '../src/server/remote-origin';

const settings = {
  githubOwners: ['example', 'jules', 'default', 'constructor'],
  github: true,
  azure: false,
  vercel: false,
  endpoints: [],
};

it('describes the selected connection for the next check and distinguishes an owner from a fallback', () => {
  const named = withGitHubName(withGitHubName(settings, 'jules', 'Studio'), null, 'Personal');
  const selected = withGitHubDefault(named, 'jules');
  const suggestion = { provider: 'github', url: 'https://github.com/Jules/web.git' } as const;
  const config = {
    url: 'https://github.com/other/web',
    branch: null,
    commit: null,
    deployment: { provider: 'none' },
  } as const;
  expect(githubAccess(selected, { suggestion })).toEqual({
    source: 'owner',
    owner: 'jules',
    name: 'Studio',
  });
  expect(githubAccess(selected, { suggestion, config })).toEqual({
    source: 'default',
    owner: 'jules',
    name: 'Studio',
  });
  expect(githubAccess(named, { config })).toEqual({
    source: 'default',
    owner: null,
    name: 'Personal',
  });
  expect(githubAccess({ ...named, github: false }, { config })).toEqual({ source: 'public' });
  expect(githubAccess(undefined, { config })).toEqual({ source: 'unknown' });
  expect(githubAccess(undefined, {})).toBeUndefined();
  expect(
    githubAccess(selected, {
      suggestion,
      config: { ...config, url: 'https://dev.azure.com/org/proj/_git/web' },
    }),
  ).toBeUndefined();
});

it('keeps explicit project identities visible when the account can no longer be selected', () => {
  const suggestion = { provider: 'github', url: 'https://github.com/example/web' } as const;
  const original = { suggestion, githubAccount: { owner: null } };
  const missing = { suggestion, githubAccount: { owner: 'removed' } };
  expect(githubAccess(settings, original)).toEqual({ source: 'project', owner: null });
  expect(githubAccess({ ...settings, github: false }, original)).toEqual({
    source: 'project',
    owner: null,
    unavailable: true,
  });
  expect(githubAccess(settings, missing)).toEqual({
    source: 'project',
    owner: 'removed',
    unavailable: true,
  });
  expect(githubAccess(undefined, missing)).toEqual({ source: 'unknown' });
  expect(githubAccess(settings, { githubAccount: { owner: 'removed' } })).toBeUndefined();
});

it('uses the owner on the canonical repository and preserves URL case in release evidence', () => {
  const remote = parseRemote('git@github.com:ExAmPle/Storefront.git')!;
  expect(remote.url).toBe('https://github.com/ExAmPle/Storefront');
  expect(githubRepositoryOwner(remote.url)).toBe('example');
  expect(githubRepositoryOwner('https://GitHub.com/%4Aules/site.git/')).toBe('jules');
  expect(githubCredential(settings, 'EXAMPLE')).toEqual({ kind: 'owner', owner: 'example' });
  expect(githubCredential(settings, 'constructor')).toEqual({
    kind: 'owner',
    owner: 'constructor',
  });
  expect(githubCredential(settings, 'default')).toEqual({ kind: 'owner', owner: 'default' });
  expect(githubCredential(settings, 'examples')).toEqual({ kind: 'default' });
  expect(githubCredential({ ...settings, github: false }, 'example-two')).toEqual({
    kind: 'public',
  });
});

it('honors explicit project accounts ahead of exact owner and global choices', () => {
  const selected = withGitHubDefault(settings, 'jules');
  expect(hasGitHubConnection(selected, null)).toBe(true);
  expect(githubCredential(selected, 'example', { owner: null })).toEqual({ kind: 'default' });
  expect(githubCredential(selected, 'example', { owner: 'DEFAULT' })).toEqual({
    kind: 'owner',
    owner: 'default',
  });
  expect(githubCredential(selected, 'other', { owner: 'example' })).toEqual({
    kind: 'owner',
    owner: 'example',
  });
  expect(githubCredential(selected, 'example')).toEqual({ kind: 'owner', owner: 'example' });
  expect(githubCredential(selected, 'other')).toEqual({ kind: 'owner', owner: 'jules' });
  const scopedOnly = { ...selected, github: false };
  expect(hasGitHubConnection(scopedOnly, null)).toBe(false);
  for (const owner of [null, '', 'missing', '@user']) {
    expect(() => githubCredential(scopedOnly, 'example', { owner })).toThrow(
      GitHubAccountUnavailableError,
    );
  }
});

it('keeps exact owner matching ahead of a selected fallback without changing either stored account', () => {
  const named = withGitHubName(withGitHubName(settings, 'default', 'Shared'), null, 'Personal');
  const selected = withGitHubDefault(named, 'DeFaUlt');
  expect(selected).toEqual({ ...named, githubDefaultOwner: 'default' });
  expect(githubCredential(selected, 'Jules')).toEqual({ kind: 'owner', owner: 'jules' });
  expect(githubCredential(selected, 'unmatched')).toEqual({ kind: 'owner', owner: 'default' });
  expect(githubCredential(selected)).toEqual({ kind: 'owner', owner: 'default' });
  expect(withGitHubDefault(selected, null)).toEqual(named);
  expect(githubCredential(named, 'unmatched')).toEqual({ kind: 'default' });
  const scopedOnly = { ...selected, github: false };
  expect(githubCredential(scopedOnly, 'unmatched')).toEqual({ kind: 'owner', owner: 'default' });
  expect(githubCredential(withGitHubDefault(scopedOnly, null), 'unmatched')).toEqual({
    kind: 'public',
  });
  expect(() => withGitHubDefault(settings, 'missing')).toThrow('GitHub connection not found.');
});

it('does not preview a connection on malformed, credentialed or unrelated URLs', () => {
  for (const url of [
    'https://github.com/other/../example/shop',
    'https://github.com/example/shop/issues',
    'https://github.com/example/%ZZ',
    'https://github.com@example.org/example/shop',
    'https://github.com.evil.example/example/shop',
    'https://github.com/example%2Fshop/shop',
    'https://github.com/example/shop?access=none',
    'https://user@github.com/example/shop',
    'https://dev.azure.com/example/project/_git/shop',
  ])
    expect(githubRepositoryOwner(url)).toBeUndefined();
  for (const name of [
    '',
    ' ',
    'a b',
    'a;b',
    'jules\n',
    '-option',
    'owner/repo',
    'github_pat_invalid',
  ]) {
    expect(normalizeGitHubOwner(name)).toBeUndefined();
    expect(() => githubCredential(settings, name)).toThrow('Invalid GitHub owner.');
  }
});

it('keeps display names out of owner and default selection even when the names collide', () => {
  const named = withGitHubName(withGitHubName(settings, 'default', '@jules'), null, '@jules');
  expect(githubDisplayName(named, 'default')).toBe('@jules');
  expect(githubDisplayName(named, null)).toBe('@jules');
  expect(githubDisplayName(named, 'jules')).toBeUndefined();
  for (const owner of ['default', 'jules', 'unmatched']) {
    expect(githubCredential(named, owner)).toEqual(githubCredential(settings, owner));
  }
  const reset = withGitHubName(named, null, null);
  expect(githubDisplayName(reset, 'default')).toBe('@jules');
  expect(githubDisplayName(reset, null)).toBeUndefined();
  expect(withGitHubName(reset, 'default', null)).toEqual(settings);
});
