import { expect, it } from 'vitest';
import {
  azureOrganization,
  isProviderDisplayName,
  normalizeProviderOwner,
  providerAccess,
  withProviderDefault,
  withProviderName,
} from '../src/domain/provider-accounts';

const settings = {
  github: false,
  azure: true,
  vercel: false,
  endpoints: [],
  azureOwners: ['north', 'south'],
  azureDefaultOwner: 'south',
  vercelOwners: ['team_AbC', 'personal'],
};

it('matches normalized Azure organizations from the same origins the server accepts', () => {
  for (const url of [
    'https://dev.azure.com/North/Web%20Shop/_git/api',
    'https://north.visualstudio.com/DefaultCollection/Web/_git/api',
    'git@ssh.dev.azure.com:v3/North/Web/api',
  ])
    expect(azureOrganization(url)).toBe('north');
  for (const url of [
    'https://github.com/North/web',
    'https://dev.azure.com.evil.example/north/web/_git/api',
    'https://dev.azure.com/north/web/_git/%2e%2e',
    'https://dev.azure.com/north/web/_git/api%2Fmore',
  ])
    expect(azureOrganization(url)).toBeUndefined();
  expect(normalizeProviderOwner('azure', 'A'.repeat(63) + '-')).toBe('a'.repeat(63) + '-');
});

it('previews the org match, fallback, named original and unavailable manual choice', () => {
  const named = withProviderName(settings, 'azure', null, 'Original');
  expect(providerAccess(named, 'azure', 'NORTH')).toEqual({ source: 'owner', owner: 'north' });
  expect(providerAccess(named, 'azure', 'more')).toEqual({ source: 'default', owner: 'south' });
  expect(providerAccess(named, 'azure', 'north', { owner: null })).toEqual({
    source: 'project',
    owner: null,
    name: 'Original',
  });
  expect(providerAccess(named, 'azure', 'north', { owner: 'missing' })).toEqual({
    source: 'project',
    owner: 'missing',
    unavailable: true,
  });
  const restored = withProviderDefault(named, 'azure', null);
  expect(providerAccess(restored, 'azure', 'more')).toEqual({
    source: 'default',
    owner: null,
    name: 'Original',
  });
  expect(providerAccess(undefined, 'azure', 'north')).toEqual({ source: 'unknown' });
});

it('auto-matches exact Vercel team IDs only, preserving local aliases for project or default choices', () => {
  expect(providerAccess(settings, 'vercel', 'team_AbC')).toEqual({
    source: 'owner',
    owner: 'team_AbC',
  });
  for (const key of ['personal', 'team_abc', undefined])
    expect(providerAccess(settings, 'vercel', key)).toEqual({ source: 'none' });
  const named = withProviderName(settings, 'vercel', 'personal', 'Side projects');
  const chosen = withProviderDefault(named, 'vercel', 'personal');
  expect(providerAccess(chosen, 'vercel', undefined)).toEqual({
    source: 'default',
    owner: 'personal',
    name: 'Side projects',
  });
  expect(providerAccess(chosen, 'vercel', 'team_AbC', { owner: 'personal' })).toEqual({
    source: 'project',
    owner: 'personal',
    name: 'Side projects',
  });
  expect(providerAccess(chosen, 'azure', 'new')).toEqual({ source: 'default', owner: 'south' });
  expect(() => withProviderDefault(settings, 'vercel', 'team_abc')).toThrow();
});

it('keeps multiline, overlong and token-shaped labels out of provider metadata', () => {
  expect(isProviderDisplayName('North · Production')).toBe(true);
  for (const name of [
    '',
    ' client',
    'name\nline',
    'x'.repeat(65),
    '\u202edemo',
    'ghp_example',
    'vcp_example',
    'AZDO_example',
  ]) {
    expect(isProviderDisplayName(name)).toBe(false);
  }
});
