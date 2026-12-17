import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, screen, userEvent, within } from 'storybook/test';
import { Connections, RemoteForm } from '@/components/patterns/remote-settings';
import { RemoteEvidence } from '@/components/patterns/production-status';
import { referenceTime as now } from '@/design/example';
import { figmaDesign } from '@/design/figma';
import { azure, endpoint, exampleRemote, live } from '@/design/remote';
import { checkoutExamples } from '@/design/repositories';
import { withAccountAccess } from '@/domain/provider-accounts';
import type { RemoteConnections, RemoteState } from '@/domain/remote';

const meta = { title: 'Patterns/Provider accounts' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const connections: RemoteConnections = {
  github: true,
  githubOwners: ['example'],
  githubNames: [
    { owner: 'example', name: 'Studio North' },
    { owner: null, name: 'Personal' },
  ],
  azure: true,
  azureOwners: ['org'],
  azureNames: [
    { owner: 'org', name: 'Studio North' },
    { owner: null, name: 'Client' },
  ],
  vercel: true,
  vercelOwners: ['team_Example'],
  vercelNames: [
    { owner: 'team_Example', name: 'Hosting' },
    { owner: null, name: 'Personal' },
  ],
  endpoints: [endpoint],
};
const tracked = {
  ...live,
  config: { ...live.config, url: azure },
  git: {
    pr: { ...live.git.pr, url: azure + '/pullrequest/284' },
    ci: { ...live.git.ci, url: 'https://dev.azure.com/org/app/_build/results?buildId=24' },
  },
} satisfies RemoteState;
const original = { azureAccount: { owner: null }, vercelAccount: { owner: null } };
function design(id: string, story: string) {
  return { design: figmaDesign(id), docs: { description: { story } } };
}
function settings() {
  return (
    <div style={{ maxWidth: 644 }}>
      <Connections client={exampleRemote(undefined, connections)} />
    </div>
  );
}
function form(state: RemoteState = tracked) {
  return (
    <div style={{ maxWidth: 380 }}>
      <RemoteForm
        client={exampleRemote(undefined, connections)}
        item={checkoutExamples[0]}
        state={state}
        pending={false}
        save={async () => {}}
        cancel={() => {}}
      />
    </div>
  );
}
function evidence(state: RemoteState) {
  return (
    <div style={{ maxWidth: 380 }}>
      <RemoteEvidence
        state={withAccountAccess(connections, state)}
        now={now}
        busy={false}
        edit={() => {}}
      />
    </div>
  );
}

export const SavedAccounts: Story = {
  parameters: design(
    'ProviderAccounts',
    'Each provider has its own default. Use Manage to edit the display name or switch accounts.',
  ),
  render: settings,
  play: async ({ canvas }) => {
    for (const name of ['GitHub', 'Azure DevOps', 'Vercel']) {
      const section = within(await canvas.findByRole('group', { name }));
      await expect(section.getByText('Default')).toBeVisible();
      await expect(section.getByText('Configured')).toBeVisible();
    }
  },
};
export const AddOrganization: Story = {
  parameters: design(
    'AzureAdd',
    'Enter an Azure DevOps organization. Copy the generated command, enter the token in the terminal and refresh.',
  ),
  render: settings,
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Add organization' }));
    const field = canvas.getByRole('textbox', { name: 'Azure DevOps organization' });
    await expect(field).toHaveFocus();
    await userEvent.type(field, 'Studio-North');
    await expect(canvas.getByText('pnpm remote setup azure studio-north')).toBeVisible();
    await expect(
      canvas.getByRole('link', { name: 'Create a personal access token' }),
    ).toHaveAttribute('href', 'https://dev.azure.com/studio-north/_usersSettings/tokens');
  },
};
export const AddVercelAccount: Story = {
  parameters: design(
    'VercelAdd',
    'The team ID matches exactly, including capitalization. A personal key can be selected explicitly or as the default.',
  ),
  render: settings,
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Add account' }));
    const field = canvas.getByRole('textbox', { name: 'Vercel team ID or account key' });
    await userEvent.type(field, 'team_Example');
    await expect(canvas.getByRole('alert')).toHaveTextContent('already configured');
    await userEvent.clear(field);
    await userEvent.type(field, 'team_Studio');
    await expect(canvas.getByText('pnpm remote setup vercel team_Studio')).toBeVisible();
  },
};
export const ManageAzure: Story = {
  parameters: design(
    'AzureManage',
    'Press Enter to save a display name. The organization and setup command stay the same.',
  ),
  render: settings,
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Manage Azure DevOps Studio North · org' }),
    );
    const input = canvas.getByRole('textbox', { name: 'Display name' });
    await userEvent.clear(input);
    await userEvent.type(input, 'Team{Enter}');
    await expect(
      await canvas.findByRole('button', { name: 'Close Azure DevOps Team · org' }),
    ).toBeVisible();
    await userEvent.clear(input);
    await userEvent.type(input, 'Studio North{Enter}');
    await expect(canvas.getByText('pnpm remote remove azure org')).toBeVisible();
  },
};
export const ManageVercel: Story = {
  parameters: design(
    'VercelManage',
    'Make a team the default or restore the original token. The Azure DevOps default stays in place.',
  ),
  render: settings,
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Manage Vercel Hosting · team_Example' }),
    );
    const defaults = () => userEvent.click(canvas.getByRole('button', { name: 'Make default' }));
    await defaults();
    await expect(
      canvas.getByRole('button', { name: 'Close Vercel Hosting · team_Example' }),
    ).toHaveFocus();
    await userEvent.click(
      canvas.getByRole('button', { name: 'Manage Vercel Personal · Original token' }),
    );
    await defaults();
    await userEvent.click(
      canvas.getByRole('button', { name: 'Manage Vercel Hosting · team_Example' }),
    );
    await expect(canvas.getByText('pnpm remote remove vercel team_Example')).toBeVisible();
  },
};
export const Automatic: Story = {
  parameters: design(
    'ProviderAutomatic',
    'The repository URL and the Vercel Team ID control independent automatic previews.',
  ),
  render: () => form(),
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Next check · Studio North · org')).toBeVisible();
    const field = canvas.getByRole('textbox', { name: 'Team ID (optional)' });
    await userEvent.clear(field);
    await expect(
      canvas.getByText('Next check · Personal · Original token (default)'),
    ).toBeVisible();
    await userEvent.type(field, 'team_Example');
    await expect(canvas.getByText('Next check · Hosting · team_Example')).toBeVisible();
  },
};
export const ProjectOverrides: Story = {
  parameters: design(
    'ProviderOverride',
    'Choose a different connection for each provider. Both choices apply across this folder’s worktrees.',
  ),
  render: () => form(),
  play: async ({ canvas }) => {
    for (const [provider, name] of [
      ['Azure DevOps', 'Client'],
      ['Vercel', 'Personal'],
    ]) {
      const picker = await canvas.findByRole('button', { name: new RegExp(provider + ' account') });
      await userEvent.click(picker);
      await userEvent.click(
        await screen.findByRole('option', { name: name + ' · Original token' }),
      );
      await expect(picker).toHaveTextContent(name);
    }
    await expect(canvas.queryByText(/Next check/)).not.toBeInTheDocument();
  },
};
export const RemovedConnections: Story = {
  parameters: design(
    'ProviderUnavailable',
    'Replace a removed selection or use Automatic. Each unavailable connection must be resolved before saving.',
  ),
  render: () =>
    form({ ...tracked, azureAccount: { owner: 'legacy' }, vercelAccount: { owner: 'team_Old' } }),
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('button', { name: /Azure DevOps account/ }),
    ).toHaveTextContent('legacy (unavailable)');
    await expect(canvas.getByRole('button', { name: /Vercel account/ })).toHaveTextContent(
      'team_Old (unavailable)',
    );
    await expect(canvas.getByRole('button', { name: 'Save and check' })).toBeDisabled();
    await expect(canvas.getByRole('button', { name: 'Remove tracking' })).toBeEnabled();
  },
};
export const MatchedAccounts: Story = {
  parameters: design(
    'ProviderMatch',
    'Expand Deployment details to compare the Azure Repos organization and Vercel team.',
  ),
  render: () => evidence(tracked),
  play: async ({ canvas }) => {
    await expect(canvas.queryByText(/account ·/)).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole('button', { name: 'Deployment details' }));
    await expect(
      canvas.getByText('Azure Repos · Organization account · Studio North · org'),
    ).toBeVisible();
    await expect(canvas.getByText('Vercel · Team account · Hosting · team_Example')).toBeVisible();
  },
};
export const ProjectAccounts: Story = {
  parameters: design('ProviderProject', 'Explicit folder choices override both automatic matches.'),
  render: () => evidence({ ...tracked, ...original }),
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Deployment details' }));
    await expect(
      canvas.getByText('Azure Repos · Project account · Client · Original token'),
    ).toBeVisible();
    await expect(
      canvas.getByText('Vercel · Project account · Personal · Original token'),
    ).toBeVisible();
  },
};
export const DefaultAccounts: Story = {
  parameters: design(
    'ProviderDefault',
    'Without a matching organization or team, each provider uses its own default.',
  ),
  render: () =>
    evidence({
      ...tracked,
      config: {
        ...tracked.config,
        url: 'https://dev.azure.com/other/app/_git/api',
        deployment: { ...live.config.deployment, teamId: undefined },
      },
    }),
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Deployment details' }));
    await expect(
      canvas.getByText('Azure Repos · Default account · Client · Original token'),
    ).toBeVisible();
    await expect(
      canvas.getByText('Vercel · Default account · Personal · Original token'),
    ).toBeVisible();
  },
};
