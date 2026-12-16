import { githubAccess, withGitHubDefault, withGitHubName } from '@/domain/github';
import { summarizeProduction } from '@/domain/production';
import type { RemoteClient, RemoteConnections, RemoteState } from '@/domain/remote';
import { referenceTime as now } from './example';

export const github = 'https://github.com/example/shop';
export const azure = 'https://dev.azure.com/org/app/_git/api';
export const endpoint = 'https://api.example.com/version';
const head = 'a3f92bc'.padEnd(40, '0');
const sha = '8b19c741dfb0132c3ad6551e56c0b12449bfa9f3';
const backend = 'b73e15f'.padEnd(40, '0');
export const live = {
  checkedAt: now,
  config: {
    url: github,
    pr: 284,
    branch: null,
    commit: null,
    deployment: {
      provider: 'vercel',
      projectId: 'prj_Example',
      teamId: 'team_Example',
      domain: 'shop.example.com',
    },
  },
  git: {
    pr: {
      number: 284,
      url: github + '/pull/284',
      state: 'merged',
      review: 'approved',
      head,
      mergeCommit: sha,
    },
    ci: { state: 'passed', url: github + '/actions/runs/24' },
  },
  deployment: {
    status: 'live',
    checkedAt: now,
    detail: 'The production domain serves this revision.',
    targetSha: sha,
    releaseSha: sha,
    deployedAt: now - 720000,
    productionUrl: 'https://shop.example.com',
    deploymentUrl: 'https://vercel.com/example/shop/24',
  },
} satisfies RemoteState;
export const pending = {
  checkedAt: now,
  config: {
    url: azure,
    branch: 'feature/MON-142',
    commit: backend,
    deployment: { provider: 'custom', endpoint },
  },
  git: {
    pr: {
      number: 892,
      url: azure + '/pullrequest/892',
      state: 'open',
      review: 'pending',
      head: backend,
    },
    ci: { state: 'running', url: 'https://dev.azure.com/org/app/_build/results?buildId=152' },
  },
  deployment: {
    status: 'pending',
    checkedAt: now,
    detail: 'Waiting for a verified assignment revision.',
  },
} satisfies RemoteState;
export const unconfigured = {
  suggestion: { provider: 'github', url: github },
} satisfies RemoteState;

// A separate in-memory client per story keeps both provider traffic and credentials out of Storybook.
export function exampleRemote(
  seed: Record<string, RemoteState> = { frontend: live, backend: pending },
  initialConnections: Partial<RemoteConnections> = {},
): RemoteClient {
  const remotes = { ...seed };
  let settings: RemoteConnections = {
    github: false,
    azure: true,
    vercel: true,
    endpoints: [endpoint],
    ...initialConnections,
  };
  return {
    connections: async () => settings,
    async renameGithub(owner, name) {
      settings = withGitHubName(settings, owner, name);
      return settings;
    },
    async setGithubDefault(owner) {
      settings = withGitHubDefault(settings, owner);
      return settings;
    },
    async request(_taskId, change) {
      if (change.action === 'remove')
        remotes[change.id] = { ...unconfigured, githubAccount: remotes[change.id]?.githubAccount };
      if (change.action === 'configure') {
        const { id, config, githubAccount = remotes[change.id]?.githubAccount } = change;
        const excluded = config.deployment.provider === 'none';
        const sample = config.url === azure ? pending : live;
        remotes[id] = {
          ...sample,
          config,
          githubAccount: githubAccount ?? undefined,
          deployment:
            excluded || config.deployment.provider === 'unconfigured'
              ? {
                  status: excluded ? 'excluded' : 'unknown',
                  checkedAt: now,
                  detail: excluded
                    ? 'No production deployment required.'
                    : 'Choose a production verification method.',
                }
              : sample.deployment,
        };
      }
      const values = Object.values(remotes);
      return {
        remotes: Object.fromEntries(
          Object.entries(remotes).map(([id, state]) => [
            id,
            { ...state, githubAccess: githubAccess(settings, state) },
          ]),
        ),
        summary: values.some((v) => v.config)
          ? {
              ...summarizeProduction(values.map((v) => v.deployment?.status ?? 'unknown')),
              checkedAt: now,
            }
          : undefined,
      };
    },
  };
}
