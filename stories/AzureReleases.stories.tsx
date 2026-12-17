import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, screen, userEvent, within } from 'storybook/test';
import { RemoteForm } from '@/components/patterns/remote-settings';
import { RemoteEvidence } from '@/components/patterns/production-status';
import { referenceTime as now } from '@/design/example';
import { figmaDesign } from '@/design/figma';
import { exampleRelease, exampleRemote, live, releaseConfig } from '@/design/remote';
import { checkoutExamples } from '@/design/repositories';
import { withAccountAccess } from '@/domain/provider-accounts';
import type { AzureEnvironment, RemoteConnections, RemoteState } from '@/domain/remote';

const meta = { title: 'Patterns/Azure DevOps Releases' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const settings: RemoteConnections = {
  github: false,
  vercel: false,
  azure: false,
  endpoints: [],
  githubOwners: ['example', 'jules'],
  azureOwners: ['org'],
  githubNames: [
    { owner: 'example', name: 'Studio North' },
    { owner: 'jules', name: 'Personal' },
  ],
  azureNames: [{ owner: 'org', name: 'Studio North' }],
};
function design(id: string, story: string) {
  return { design: figmaDesign('AzureRelease' + id), docs: { description: { story } } };
}
function state(status: AzureEnvironment['status'], branch = false): RemoteState {
  return {
    checkedAt: now,
    azureAccount: { owner: 'org' },
    config: branch
      ? {
          url: live.config.url,
          trackBranch: true,
          branch: 'release/summer',
          commit: live.git.pr.mergeCommit,
          deployment: releaseConfig,
        }
      : { ...live.config, deployment: releaseConfig },
    git: branch ? { ci: live.git.ci } : live.git,
    deployment: exampleRelease(status),
  };
}
function form(value: RemoteState, accessError = false) {
  const client = exampleRemote({}, settings);
  if (accessError)
    client.azureReleaseOptions = async () => {
      throw new Error(
        'Could not load release pipelines. Check organization, project and Release read access.',
      );
    };
  return (
    <div style={{ maxWidth: 380 }}>
      <RemoteForm
        state={value}
        client={client}
        item={checkoutExamples[0]}
        pending={false}
        save={async () => {}}
        cancel={() => {}}
      />
    </div>
  );
}
function evidence(status: AzureEnvironment['status'], branch = false, mobile = false) {
  return card(state(status, branch), mobile);
}
function card(value: RemoteState, mobile = false) {
  return (
    <div style={{ maxWidth: mobile ? 328 : 380 }}>
      <RemoteEvidence
        state={withAccountAccess(settings, {
          ...value,
          githubAccount: { owner: 'jules' },
        })}
        busy={false}
        edit={() => {}}
        now={now}
      />
    </div>
  );
}
export const RepositoryAccess: Story = {
  parameters: design('GitAccess', 'A repository access error leaves the release status unknown.'),
  render: () =>
    card({
      config: state('released').config,
      azureAccount: { owner: 'org' },
      error:
        'GitHub could not find this repository or PR. Check the URL, PR number and GitHub account access.',
    }),
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('alert')).toHaveTextContent('GitHub account access');
    await expect(canvas.getByText('Unknown')).toBeVisible();
    await expect(canvas.queryByText('Released')).not.toBeInTheDocument();
  },
};
export const AwaitingMerge: Story = {
  parameters: design(
    'AwaitingMerge',
    'Follow the merge revision, or pin the branch for a direct release.',
  ),
  render: () =>
    card({
      ...state('pending'),
      git: {
        ...live.git,
        pr: { ...live.git.pr, mergeCommit: undefined, state: 'open', review: 'pending' },
      },
      deployment: {
        status: 'pending',
        checkedAt: now,
        detail: 'Waiting for a verified assignment revision.',
      },
    }),
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/Waiting for the PR to merge/)).toBeVisible();
    await expect(canvas.queryByText('Released')).not.toBeInTheDocument();
  },
};
export const FindPipelines: Story = {
  parameters: design(
    'Setup',
    'Enter the Azure organization and project, then load pipelines with the project account. Tab to a selector and use the arrow keys and Enter to choose.',
  ),
  render: () => form(state('released')),
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Load pipelines' }));
    await expect(canvas.getByRole('button', { name: 'Save and check' })).toBeDisabled();
    const pipeline = await canvas.findByRole('button', { name: /Release pipeline/ });
    await userEvent.click(pipeline);
    await userEvent.keyboard('{Home}{Enter}');
    for (const [label, name] of [
      [/Build artifact/, '_Shop.Web'],
      [/Production environment/, 'Production'],
    ] as const) {
      await userEvent.click(await canvas.findByRole('button', { name: label }));
      await userEvent.click(await screen.findByRole('option', { name }));
    }
    await expect(canvas.getByRole('button', { name: 'Save and check' })).toBeEnabled();
    await userEvent.clear(canvas.getByRole('textbox', { name: 'Project' }));
    await expect(canvas.getByRole('button', { name: 'Save and check' })).toBeDisabled();
    await expect(
      canvas.queryByRole('button', { name: /Release pipeline/ }),
    ).not.toBeInTheDocument();
  },
};
export const PullRequest: Story = {
  parameters: design(
    'PullRequest',
    'GitHub supplies the merge commit. The Azure account reads classic releases and their builds.',
  ),
  render: () => form(state('released')),
};
export const BranchSnapshot: Story = {
  parameters: design('Branch', 'A branch stays pinned until you choose Use latest tip and save.'),
  render: () => form(state('released', true)),
  play: async ({ canvas }) => {
    await expect(await canvas.findByText(/Pinned to 8b19c74/)).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'Use latest tip' }));
    await expect(canvas.getByText(/Saving pins the latest/)).toBeVisible();
  },
};
export const AccessError: Story = {
  parameters: design('Access', 'Discovery errors keep the project and account editable.'),
  render: () => form(state('released'), true),
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Load pipelines' }));
    await expect(await canvas.findByRole('alert')).toHaveTextContent('Release read access');
    await expect(canvas.getByRole('button', { name: 'Save and check' })).toBeDisabled();
  },
};
export const Released: Story = {
  parameters: design(
    'Released',
    'Each environment links to its successful release and source build. Production deployment alone cannot establish serving status.',
  ),
  render: () => evidence('released'),
  play: async ({ canvas }) => {
    const production = within(canvas.getByRole('region', { name: 'Production' }));
    await expect(production.getByText('Released')).toBeVisible();
    await expect(production.getByRole('link', { name: 'Release-75' })).toHaveAttribute(
      'href',
      expect.stringContaining('releaseId=75'),
    );
    await expect(canvas.queryByText('Live')).not.toBeInTheDocument();
  },
};
export const InPreproduction: Story = {
  parameters: design(
    'Partial',
    'The pinned commit has reached preproduction and is awaiting production.',
  ),
  render: () => evidence('pending', true),
};
export const Deploying: Story = {
  parameters: design('Progress', 'Deployment is still running.'),
  render: () => evidence('deploying'),
};
export const Failure: Story = {
  parameters: design('Failed', 'A failed production attempt preserves lower environment evidence.'),
  render: () => evidence('failed'),
};
export const Rollback: Story = {
  parameters: design(
    'Rollback',
    'An earlier revision replaced the previously verified branch snapshot.',
  ),
  render: () => evidence('rolled_back', true),
};
export const Unknown: Story = {
  parameters: design('Unknown', 'Build or Git evidence could not be verified for one environment.'),
  render: () => evidence('unknown'),
};
export const MobileDark: Story = {
  globals: { theme: 'dark' },
  parameters: design(
    'Mobile',
    'Stage names, statuses and evidence links wrap inside a narrow drawer.',
  ),
  render: () => evidence('released', false, true),
};
