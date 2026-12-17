import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, userEvent, within } from 'storybook/test';
import { Repositories } from '@/components/patterns/repositories';
import { example, referenceTime as now } from '@/design/example';
import { figmaDesign } from '@/design/figma';
import { exampleRelease, exampleRemote, live, releaseConfig } from '@/design/remote';
import { checkoutExamples, exampleRepositories } from '@/design/repositories';
import { summarizeProduction } from '@/domain/production';
import { remoteStaleMs, type RemoteState } from '@/domain/remote';
import { defaultTerminal, type RepositoryClient } from '@/domain/repositories';

const meta = { title: 'Patterns/Assignment deployments' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const [task] = example().assignments;
const [worktree, backend] = checkoutExamples;
const branch = 'feature/dealer-map';
const pin = '09d827a'.padEnd(40, '0');
const frontend = {
  ...worktree,
  branch,
  upstream: 'origin/' + branch,
  originalBranch: null,
  originalCommit: pin,
  changed: 0,
  ahead: 0,
};
const main = {
  ...backend,
  id: 'main',
  role: undefined,
  repository: frontend.repository,
  mainPath: frontend.mainPath,
  path: frontend.mainPath,
  branch: 'develop',
  originalBranch: 'develop',
  originalCommit: pin,
  upstream: 'origin/develop',
};
const cms = {
  ...backend,
  role: 'Main CMS checkout',
  repository: 'montana.episerver',
  path: '/Users/demo/www/montana.episerver',
  mainPath: '/Users/demo/www/montana.episerver',
  changed: 2,
};

function openPR(repository: string, number: number, head: string, checkedAt: number) {
  const url = 'https://github.com/example/' + repository;
  return {
    checkedAt,
    detectedPr: true,
    reuseDeployment: true,
    config: { ...live.config, url, pr: number },
    git: {
      pr: { number, url: url + '/pull/' + number, branch, head, state: 'open', review: 'pending' },
    },
  } satisfies RemoteState;
}

function demoClient(expired: boolean): RepositoryClient {
  const checkedAt = now - 4 * 60_000 - (expired ? remoteStaleMs : 0);
  const web = openPR(frontend.repository, 83, live.git.pr.head, checkedAt);
  const api = openPR(cms.repository, 37, live.git.pr.mergeCommit, checkedAt);
  const seed: Record<string, RemoteState> = {
    frontend: {
      ...web,
      githubAccount: { owner: 'example' },
      deployment: {
        ...live.deployment,
        checkedAt,
        status: 'staging',
        targetSha: web.git.pr.head,
        releaseSha: web.git.pr.head,
        detail: 'This revision has a non-production deployment.',
      },
    },
  };
  if (!expired) {
    const azure = exampleRelease('pending');
    const project = 'https://dev.azure.com/studio-north/North.Shop';
    seed.main = {
      checkedAt,
      config: {
        url: web.config.url,
        commit: pin,
        branch: 'develop',
        deployment: { provider: 'unconfigured' },
      },
      git: { ambiguous: true },
    };
    seed.backend = {
      ...api,
      config: { ...api.config, deployment: releaseConfig },
      azureAccount: { owner: releaseConfig.organization },
      deployment: {
        ...azure,
        checkedAt,
        azureRelease: {
          pipeline: azure.azureRelease!.pipeline,
          environments: azure.azureRelease!.environments.map((env) =>
            env.status === 'pending'
              ? { ...env, detail: 'Release-75 does not include this revision.' }
              : {
                  ...env,
                  branch,
                  sha: api.git.pr.head,
                  releaseName: 'Release-77',
                  releaseUrl: project + '/_releaseProgress?releaseId=77',
                  buildNumber: '20261217.2',
                  buildUrl: project + '/_build/results?buildId=77',
                },
          ),
        },
      },
    };
  }
  const remote = exampleRemote(seed, {
    githubOwners: ['example'],
    azureOwners: [releaseConfig.organization],
  });
  let refreshed = false;
  return {
    ...exampleRepositories(expired ? [frontend] : [main, frontend, cms]),
    remote: {
      ...remote,
      async request(taskId, action, signal) {
        const { remotes } = await remote.request(taskId, action, signal);
        if (action.action === 'refresh') refreshed = true;
        const lastCheck = refreshed ? now : checkedAt;
        if (refreshed) {
          for (const state of Object.values(remotes)) {
            if (state.checkedAt) state.checkedAt = now;
          }
        }
        // The extra Git-only checkout shares the worktree's production target.
        const services = Object.entries(remotes).filter(
          ([id, state]) => id !== 'main' || state.config?.deployment.provider !== 'unconfigured',
        );
        const statuses = services.map(([, state]) => state.deployment?.status ?? 'unknown');
        return {
          remotes,
          summary: {
            ...summarizeProduction(statuses),
            checkedAt: lastCheck,
            outstandingCheckedAt: statuses.includes('staging') ? lastCheck : undefined,
          },
        };
      },
    },
  };
}

function Panel({ expired = false }: { expired?: boolean }) {
  const [client] = useState(() => demoClient(expired));
  return (
    <div style={{ maxWidth: expired ? 312 : 411 }}>
      <Repositories {...{ task, client, now }} preference={defaultTerminal} />
    </div>
  );
}

function design(id: string, story: string) {
  return { design: figmaDesign(id), docs: { description: { story } } };
}

export const AssignmentDeployments: Story = {
  parameters: design(
    'AssignmentDeployments',
    'Scan the two PRs and their environments. The separate pinned checkout is available under Local repositories.',
  ),
  render: () => <Panel />,
  play: async ({ canvas }) => {
    await expect(await canvas.findByText(/0 of 2 services deployed · 2 open PRs/)).toBeVisible();
    const web = within(canvas.getByRole('region', { name: frontend.repository }));
    const api = within(canvas.getByRole('region', { name: cms.repository }));
    await expect(web.getByRole('link', { name: 'PR #83 · Open' })).toBeVisible();
    const repository = web.getByRole('link', { name: 'GitHub' });
    await expect(repository).toHaveAttribute('href', 'https://github.com/example/montana.next');
    await expect(canvas.queryByText(/@example/)).not.toBeInTheDocument();
    const details = web.getByRole('button', { name: 'Deployment details' });
    await userEvent.click(details);
    await expect(web.getByText('GitHub · Project account · @example')).toBeVisible();
    await expect(api.queryByText(/@example/)).not.toBeInTheDocument();
    await userEvent.click(details);
    await expect(web.queryByText(/@example/)).not.toBeInTheDocument();
    await expect(repository).toBeVisible();
    await expect(web.getByText('Non-production')).toBeVisible();
    await expect(web.getByText('Deployed')).toBeVisible();
    await expect(api.getByRole('link', { name: 'PR #37 · Open' })).toBeVisible();
    for (const name of ['Integration', 'Preproduction']) {
      const env = within(api.getByRole('region', { name }));
      await expect(env.getByText('Released')).toBeVisible();
      await expect(env.getByRole('link', { name: 'Release-77' })).toBeVisible();
    }
    await expect(api.getByRole('region', { name: 'Production' })).toHaveTextContent(
      'Release-75 does not include this revision.',
    );
    await expect(canvas.getAllByText('Outstanding')).toHaveLength(2);
    await expect(canvas.getByRole('button', { name: 'Local repositories' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await expect(canvas.queryByRole('button', { name: 'Open in Warp' })).not.toBeInTheDocument();
  },
};

export const DeploymentDetails: Story = {
  parameters: design(
    'DeploymentDetails',
    'Press Enter on Deployment details to inspect the Git and deployment accounts, branch head and build evidence for one PR.',
  ),
  render: () => <Panel />,
  play: async ({ canvas }) => {
    await canvas.findByRole('link', { name: 'PR #37 · Open' });
    const api = within(canvas.getByRole('region', { name: cms.repository }));
    const toggle = api.getByRole('button', { name: 'Deployment details' });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    toggle.focus();
    await userEvent.keyboard('{Enter}');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(api.getByText('GitHub · Owner account · @example')).toBeVisible();
    await expect(api.getByText('Azure DevOps · Project account · studio-north')).toBeVisible();
    await expect(api.getByText('Branch head · 8b19c74')).toBeVisible();
    await expect(api.getAllByRole('link', { name: 'Build 20261217.2' })).toHaveLength(2);
    await expect(canvas.getByRole('button', { name: 'Local repositories' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  },
};

export const LocalRepositories: Story = {
  parameters: design(
    'LocalRepositories',
    'Press Space on Local repositories to inspect the original pin and open the correct worktree.',
  ),
  render: () => <Panel />,
  play: async ({ canvas }) => {
    await canvas.findByRole('link', { name: 'PR #83 · Open' });
    const toggle = canvas.getByRole('button', { name: 'Local repositories' });
    toggle.focus();
    await userEvent.keyboard(' ');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(canvas.getByText('Tracked · 09d827a')).toBeVisible();
    await expect(canvas.getByText(frontend.path)).toBeVisible();
    await expect(canvas.getAllByRole('button', { name: 'Open in Warp' })).toHaveLength(3);
  },
};

export const ExpiredDeployment: Story = {
  parameters: design(
    'ExpiredDeployment',
    'Expired checks lose their deployment claims and links. Refresh to check again.',
  ),
  render: () => <Panel expired />,
  play: async ({ canvas }) => {
    await expect(await canvas.findByRole('alert')).toHaveTextContent('Verification expired');
    const web = within(canvas.getByRole('region', { name: frontend.repository }));
    await expect(web.getByText('Unknown')).toBeVisible();
    await expect(canvas.getAllByText('Unknown')).toHaveLength(2);
    await expect(web.queryByRole('link', { name: 'Deployment' })).not.toBeInTheDocument();
    await expect(canvas.queryByText('Outstanding')).not.toBeInTheDocument();
  },
};
