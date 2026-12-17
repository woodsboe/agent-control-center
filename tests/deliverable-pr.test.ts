import { expect, it } from 'vitest';
import { matchDeliverablePr, parseDeliverablePr } from '../src/domain/deliverable-pr';

const web = 'https://github.com/acme/web';
const api = 'https://dev.azure.com/acme/Shop%20Web/_git/api';

it.each([
  [web + '/pull/9', web, 9],
  [web + '/pull/123/?tab=overview#discussion', web, 123],
  [api + '/pullrequest/35?_a=files', api, 35],
  ['https://acme.visualstudio.com/DefaultCollection/Shop%20Web/_git/api/pullRequest/35', api, 35],
] as const)('extracts only the repository and PR number from %s', (url, repository, pr) => {
  expect(parseDeliverablePr(url)).toEqual({ url: repository, pr });
});

it.each([
  'http://github.com/acme/web/pull/9',
  'https://github.com.example.org/acme/web/pull/9',
  'https://user:pass@github.com/acme/web/pull/9',
  'https://user@dev.azure.com/acme/Shop%20Web/_git/api/pullrequest/9',
  'https://github.com/acme/other/%2e%2e/web/pull/9',
  'https://github.com/acme/web%2Fmore/pull/9',
  'https://github.com/acme/web\\pull/9',
  web + '/issues/9',
  web + '?redirect=/pull/9',
  web + '#/pull/9',
  web + '//pull/9',
  web + ' /pull/9',
  web + '/pullrequest/9',
  api + '/pull/9',
  web + '/pull/9/extra',
  web + '/pull/9a',
  web + '/pull/0',
  web + '/pull/9007199254740993',
])('ignores malformed and unrelated links such as %s', (url) => {
  expect(parseDeliverablePr(url)).toBeUndefined();
});

const candidates = [
  { url: web, pr: 13, runId: 'earlier' },
  { url: web, pr: 9, runId: 'current' },
  { url: web, pr: 9, runId: 'current' },
  { url: api, pr: 35, runId: 'earlier' },
  { url: 'https://github.com/other/web', pr: 1, runId: 'current' },
];

it('matches the whole remote before preferring the checkout run', () => {
  expect(matchDeliverablePr('git@github.com:Acme/Web.git', 'current', candidates)).toEqual([9]);
  expect(
    matchDeliverablePr('git@ssh.dev.azure.com:v3/acme/Shop%20Web/api', 'current', candidates),
  ).toEqual([35]);
  expect(matchDeliverablePr('https://github.com/acme/api', 'current', candidates)).toEqual([]);
  expect(matchDeliverablePr('web', 'current', candidates)).toEqual([]);
});

it('returns each possible PR once, in numeric order, without guessing between matches', () => {
  expect(matchDeliverablePr(web, undefined, candidates)).toEqual([9, 13]);
  expect(matchDeliverablePr(web, 'unrelated', candidates)).toEqual([9, 13]);
  expect(
    matchDeliverablePr(web, 'current', [...candidates, { url: web, pr: 8, runId: 'current' }]),
  ).toEqual([8, 9]);
});
