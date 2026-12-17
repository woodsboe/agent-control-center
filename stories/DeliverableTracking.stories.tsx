import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent } from 'storybook/test';
import { RemoteTracking } from '@/components/patterns/remote-tracking';
import { referenceTime as now } from '@/design/example';
import { figmaDesign } from '@/design/figma';
import { exampleRelease, exampleRemote, live, releaseConfig, unconfigured } from '@/design/remote';
import { checkoutExamples } from '@/design/repositories';
import { withAccountAccess } from '@/domain/provider-accounts';
import type { RemoteConnections, RemoteState } from '@/domain/remote';

const connections: RemoteConnections = {
  github: false,
  githubOwners: ['example', 'jules'],
  githubNames: [{ owner: 'jules', name: 'Personal' }],
  azure: false,
  azureOwners: ['org'],
  azureNames: [{ owner: 'org', name: 'Studio North' }],
  vercel: true,
  endpoints: [],
};
const meta = {
  title: 'Patterns/Deliverable tracking',
  component: RemoteTracking,
  args: {
    item: checkoutExamples[0],
    now,
    busy: false,
    client: exampleRemote({}, connections),
    change: fn(async () => {}),
  },
  render: (args) => (
    <div style={{ maxWidth: 380 }}>
      <RemoteTracking {...args} />
    </div>
  ),
} satisfies Meta<typeof RemoteTracking>;
export default meta;
type Story = StoryObj<typeof meta>;

function design(id: string, story: string) {
  return { design: figmaDesign(id), docs: { description: { story } } };
}
const detected = {
  detectedPr: true,
  githubAccount: { owner: 'jules' },
  config: { ...live.config, deployment: { provider: 'unconfigured' } },
} satisfies RemoteState;
const reuse = 'Reuse for this project folder';

export const DetectedPullRequest: Story = {
  parameters: design(
    'DeliverablePR',
    'A matching deliverable starts PR tracking. Choose Edit to set up production verification for the first time.',
  ),
  args: {
    state: withAccountAccess(connections, { ...detected, checkedAt: now, git: live.git }),
  },
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Deployment details' }));
    await expect(canvas.getByText('Detected from a deliverable')).toBeVisible();
    await expect(canvas.getByRole('link', { name: 'PR #284 · Merged' })).toBeVisible();
    await expect(canvas.getByText('Not configured')).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'Edit' }));
    await expect(canvas.getByRole('textbox', { name: 'Pull request number' })).toHaveValue('284');
    await expect(canvas.queryByRole('checkbox', { name: reuse })).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole('button', { name: 'Cancel' }));
  },
};

export const AwaitingFirstCheck: Story = {
  parameters: design(
    'DeliverablePR',
    'Newly detected PRs show their number while waiting for the first provider check.',
  ),
  args: { state: withAccountAccess(connections, detected) },
  play: async ({ canvas }) => {
    await expect(canvas.getByText('PR #284')).toBeVisible();
    await expect(canvas.getByText('Awaiting verification')).toBeVisible();
    await expect(canvas.queryByRole('alert')).not.toBeInTheDocument();
  },
};

export const MultiplePullRequests: Story = {
  parameters: design(
    'DeliverableChoices',
    'When several PRs match, open Track remote. Tab to a suggested PR and press Enter, or type the number manually.',
  ),
  args: {
    state: withAccountAccess(connections, {
      ...unconfigured,
      prChoices: [284, 286],
      folderDeployment: live.config.deployment,
    }),
  },
  play: async ({ canvas, args }) => {
    await expect(canvas.getByText(/Multiple PRs found/)).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'Track remote' }));
    const number = canvas.getByRole('textbox', { name: 'Pull request number' });
    const save = canvas.getByRole('button', { name: 'Save and check' });
    await expect(number).toHaveValue('');
    await expect(save).toBeDisabled();
    await expect(canvas.getByRole('textbox', { name: 'Production domain' })).toHaveValue(
      'shop.example.com',
    );
    await userEvent.click(canvas.getByRole('button', { name: 'PR #286' }));
    await expect(number).toHaveValue('286');
    await userEvent.click(save);
    await expect(args.change).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'configure',
        config: { ...live.config, pr: 286 },
        reuseDeployment: true,
      }),
    );
  },
};

export const SaveFolderDeployment: Story = {
  parameters: design(
    'SaveFolderDeployment',
    'Space toggles reuse for the project folder. Clear the checkbox to keep the deployment settings specific to this checkout.',
  ),
  args: { state: withAccountAccess(connections, { ...live, detectedPr: true }) },
  play: async ({ canvas, args }) => {
    const edit = canvas.getByRole('button', { name: 'Edit' });
    await userEvent.click(edit);
    const checkbox = await canvas.findByRole('checkbox', { name: reuse });
    await expect(checkbox).toBeChecked();
    await userEvent.click(canvas.getByText(reuse));
    await expect(checkbox).not.toBeChecked();
    await userEvent.click(canvas.getByRole('button', { name: 'Save and check' }));
    await expect(args.change).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'configure', reuseDeployment: false }),
    );
    await userEvent.click(await canvas.findByRole('button', { name: 'Edit' }));
  },
};

export const ChoosePullRequest: Story = {
  parameters: design(
    'ChooseDeliverable',
    'Choose a detected PR or enter one manually. Saving is disabled until a number is supplied.',
  ),
  args: MultiplePullRequests.args,
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Track remote' }));
    await expect(
      canvas.getByRole('group', { name: 'Pull requests from deliverables' }),
    ).toBeVisible();
    await expect(canvas.getByRole('button', { name: 'Save and check' })).toBeDisabled();
  },
};

export const OpenPullRequest: Story = {
  parameters: design(
    'OpenDeliverable',
    'Follow the exact branch head until merge. Only verified provider results count towards the production filter.',
  ),
  args: {
    state: withAccountAccess(connections, {
      ...live,
      ...detected,
      git: {
        ...live.git,
        pr: {
          ...live.git.pr,
          state: 'open',
          head: live.git.pr.mergeCommit,
          mergeCommit: undefined,
        },
      },
      azureAccount: { owner: 'org' },
      config: { ...live.config, deployment: releaseConfig },
      reuseDeployment: true,
      deployment: exampleRelease('pending'),
    }),
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('link', { name: 'PR #284 · Open' })).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'Deployment details' }));
    await expect(canvas.getByText('Branch head · 8b19c74')).toBeVisible();
    await expect(canvas.getAllByText('Released')).toHaveLength(2);
    await expect(canvas.getByText('Outstanding')).toBeVisible();
  },
};

export const ReuseFolderDeployment: Story = {
  parameters: design(
    'ReuseFolderDeployment',
    'Another assignment in the same folder uses the saved release pipeline and checks its own PR revision.',
  ),
  args: {
    state: withAccountAccess(connections, {
      ...live,
      ...detected,
      azureAccount: { owner: 'org' },
      config: { ...live.config, deployment: releaseConfig },
      reuseDeployment: true,
      deployment: exampleRelease(),
    }),
  },
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Deployment details' }));
    await expect(canvas.getByText('Using project folder settings')).toBeVisible();
    await expect(canvas.getByText('Shop · Deploy')).toBeVisible();
    await expect(canvas.getAllByText('Released')).toHaveLength(3);
    await userEvent.click(canvas.getByRole('button', { name: 'Edit' }));
    await userEvent.clear(canvas.getByRole('textbox', { name: 'Repository URL' }));
    await expect(canvas.getByRole('button', { name: /Production verification/ })).toHaveTextContent(
      'Set up later',
    );
    await expect(canvas.getByRole('textbox', { name: 'Pull request number' })).toHaveValue('');
    await userEvent.click(canvas.getByRole('button', { name: 'Cancel' }));
  },
};
