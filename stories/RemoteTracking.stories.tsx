import { useState } from 'react';
import { expect, screen, userEvent, within } from 'storybook/test';
import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { AssignmentRow } from '@/components/patterns/assignments';
import { ProductionStatus, RemoteEvidence } from '@/components/patterns/production-status';
import { Connections } from '@/components/patterns/remote-settings';
import { Repositories } from '@/components/patterns/repositories';
import { example, referenceTime as now } from '@/design/example';
import { figmaDesign } from '@/design/figma';
import { exampleRemote, live, pending, unconfigured, endpoint } from '@/design/remote';
import { checkoutExamples, exampleRepositories } from '@/design/repositories';
import { GitHubAccountUnavailableError } from '@/domain/github';
import { withAccountAccess } from '@/domain/provider-accounts';
import { remoteStaleMs, type RemoteConnections, type RemoteState } from '@/domain/remote';
import { defaultTerminal } from '@/domain/repositories';
import { collect } from '@/domain/view';

const meta = { title: 'Patterns/Git & deployments' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;
const [task] = collect(example());
const partial = { status: 'partial', live: 1, total: 2, checkedAt: now } as const;
function design(name: string, story: string) {
  return { design: figmaDesign(name), docs: { description: { story } } };
}

const personal = { owner: 'jules', name: 'Personal' };
const studio = { owner: 'example', name: 'Studio North' };
const ownerSettings = { githubOwners: ['example', 'jules'], githubNames: [studio, personal] };

function Details({
  seed,
  settings,
}: {
  seed?: Record<string, RemoteState>;
  settings?: Partial<RemoteConnections>;
}) {
  const [client] = useState(() => ({
    ...exampleRepositories(checkoutExamples.filter((item) => !seed || item.id in seed)),
    remote: exampleRemote(seed, settings),
  }));
  return (
    <div style={{ maxWidth: 412 }}>
      <Repositories task={task} client={client} preference={defaultTerminal} now={now} />
    </div>
  );
}
function Evidence({
  state,
  settings,
}: {
  state: RemoteState;
  settings?: Partial<RemoteConnections>;
}) {
  const resolved = withAccountAccess(
    { github: false, azure: true, vercel: true, endpoints: [], ...settings },
    state,
  );
  return (
    <div style={{ maxWidth: 380 }}>
      <RemoteEvidence state={resolved} now={now} busy={false} edit={() => {}} />
    </div>
  );
}
export const MultipleServices: Story = {
  parameters: design(
    'RemoteDetails',
    'Track frontend and backend independently. Each service needs a verified release for the assignment to be live.',
  ),
  render: () => <Details settings={ownerSettings} />,
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Partially live')).toBeVisible();
    const frontend = within(canvas.getByRole('region', { name: 'montana.next' }));
    const backend = within(canvas.getByRole('region', { name: 'montana.api' }));
    await expect(canvas.queryByText(/account ·/)).not.toBeInTheDocument();
    await userEvent.click(frontend.getByRole('button', { name: 'Deployment details' }));
    await expect(
      frontend.getByText('GitHub · Owner account · Studio North · @example'),
    ).toBeVisible();
    await expect(frontend.getByText('Vercel · Default account · Original token')).toBeVisible();
    await userEvent.click(backend.getByRole('button', { name: 'Deployment details' }));
    await expect(backend.getByText('Azure Repos · Default account · Original token')).toBeVisible();
    await expect(frontend.getByRole('link', { name: 'PR #284 · Merged' })).toHaveAttribute(
      'href',
      live.git.pr.url,
    );
    await expect(frontend.getByRole('link', { name: 'Production site' })).toHaveAttribute(
      'href',
      live.deployment.productionUrl,
    );
    await expect(canvas.getByText('Pending')).toBeVisible();
    await expect(canvas.getByRole('link', { name: 'Latest pipeline · running' })).toBeVisible();
  },
};
export const ProjectAccount: Story = {
  parameters: design(
    'GitHubProjectSummary',
    'Expand Deployment details to see the account shared by the main project folder and its linked worktrees.',
  ),
  render: () => (
    <Evidence state={{ ...live, githubAccount: { owner: 'jules' } }} settings={ownerSettings} />
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('link', { name: 'GitHub' })).toHaveAttribute(
      'href',
      live.config.url,
    );
    await expect(canvas.queryByText(/@jules/)).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole('button', { name: 'Deployment details' }));
    await expect(canvas.getByText('GitHub · Project account · Personal · @jules')).toBeVisible();
    await expect(canvas.queryByRole('textbox', { name: 'Repository URL' })).not.toBeInTheDocument();
  },
};
export const OwnerAccount: Story = {
  parameters: design(
    'GitHubOwnerSummary',
    'The repository owner has a matching token. Its name and GitHub handle appear together.',
  ),
  render: () => (
    <Evidence state={live} settings={{ ...ownerSettings, githubDefaultOwner: 'jules' }} />
  ),
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Deployment details' }));
    await expect(
      canvas.getByText('GitHub · Owner account · Studio North · @example'),
    ).toBeVisible();
  },
};
export const DefaultAccount: Story = {
  parameters: design(
    'GitHubDefaultSummary',
    'A repository without a matching owner uses the chosen default.',
  ),
  render: () => (
    <Evidence
      state={live}
      settings={{ githubOwners: ['jules'], githubDefaultOwner: 'jules', githubNames: [personal] }}
    />
  ),
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Deployment details' }));
    await expect(canvas.getByText('GitHub · Default account · Personal · @jules')).toBeVisible();
  },
};
export const OriginalToken: Story = {
  parameters: design(
    'GitHubOriginalSummary',
    'The original token has no associated GitHub owner. Show its local identity without inferring a username.',
  ),
  render: () => <Evidence state={live} settings={{ github: true }} />,
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Deployment details' }));
    await expect(canvas.getByText('GitHub · Default account · Original token')).toBeVisible();
  },
};
export const PublicGitHubAccess: Story = {
  parameters: design('GitHubPublicSummary', 'Public access uses no account.'),
  render: () => <Evidence state={live} />,
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Deployment details' }));
    await expect(canvas.getByText('GitHub · Public access · No account')).toBeVisible();
  },
};
export const UnavailableAccount: Story = {
  parameters: design(
    'GitHubUnavailableSummary',
    'The warning and Edit action stay visible. Open Deployment details to identify the removed project account.',
  ),
  render: () => (
    <Evidence
      state={{
        ...live,
        githubAccount: { owner: 'jules' },
        error: new GitHubAccountUnavailableError().message,
        checkedAt: now - remoteStaleMs,
      }}
      settings={{ github: true }}
    />
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('alert')).toHaveTextContent(
      new GitHubAccountUnavailableError().message,
    );
    await expect(canvas.getByRole('button', { name: 'Edit' })).toBeEnabled();
    await expect(canvas.queryByText(/@jules/)).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole('button', { name: 'Deployment details' }));
    await expect(canvas.getByText('GitHub · Project account · @jules (unavailable)')).toBeVisible();
    await expect(canvas.queryByText(/^GitHub · Default account/)).not.toBeInTheDocument();
  },
};
export const VercelSetup: Story = {
  parameters: design(
    'VercelSetup',
    'Follow a pull request through merge. Verify its revision against the production domain on the specified project.',
  ),
  render: () => <Details seed={{ frontend: live }} />,
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Edit' }));
    await expect(canvas.getByRole('textbox', { name: 'Repository URL' })).toHaveFocus();
    await expect(canvas.getByRole('textbox', { name: 'Production domain' })).toHaveValue(
      'shop.example.com',
    );
  },
};
export const VersionEndpoint: Story = {
  parameters: design(
    'EndpointSetup',
    'A commit stays pinned when the local checkout changes. Only locally approved version endpoints can be selected.',
  ),
  render: () => <Details seed={{ backend: pending }} />,
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Edit' }));
    await expect(await canvas.findByText(endpoint, { selector: 'span' })).toBeVisible();
  },
};
export const ProviderConnections: Story = {
  parameters: design(
    'Connections',
    'Settings shows provider availability and local setup commands. Storybook uses simulated credentials and responses.',
  ),
  render: () => (
    <div style={{ maxWidth: 644 }}>
      <Connections client={exampleRemote()} />
    </div>
  ),
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Public only')).toBeVisible();
    await expect(canvas.getByText('1 allowed')).toBeVisible();
  },
};
export const StartTracking: Story = {
  parameters: design(
    'StartTracking',
    'Confirm the suggested repository before contacting the remote. Remove tracking without unlinking local Git.',
  ),
  render: () => <Details seed={{ frontend: unconfigured }} />,
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Next check · Public access')).toBeVisible();
    await userEvent.click(await canvas.findByRole('button', { name: 'Track remote' }));
    await userEvent.click(canvas.getByRole('button', { name: /Specific commit/ }));
    await userEvent.click(await screen.findByRole('option', { name: 'Pull request' }));
    await userEvent.click(canvas.getByRole('button', { name: 'Save and check' }));
    await expect(canvas.getByRole('alert')).toHaveTextContent('Enter the pull request number.');
    await userEvent.type(canvas.getByRole('textbox', { name: 'Pull request number' }), '284');
    await userEvent.click(canvas.getByRole('button', { name: /Set up later/ }));
    await userEvent.click(await screen.findByRole('option', { name: 'No deployment required' }));
    await userEvent.click(canvas.getByRole('button', { name: 'Save and check' }));
    await expect(await canvas.findByText('Git only')).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'Edit' }));
    await userEvent.click(canvas.getByRole('button', { name: 'Remove tracking' }));
    await userEvent.click(canvas.getByRole('button', { name: 'Remove tracking' }));
    await expect(await canvas.findByRole('button', { name: 'Track remote' })).toBeVisible();
    await expect(canvas.getByText('Linked worktree')).toBeVisible();
  },
};
export const AssignmentSummary: Story = {
  parameters: design(
    'ProductionRow',
    'Assignment rows show the production summary without exposing provider URLs or local paths.',
  ),
  render: () => (
    <ul style={{ maxWidth: 820, padding: 0, listStyle: 'none' }}>
      <AssignmentRow
        task={{ ...task, git: { repositories: 2, worktrees: 1 }, production: partial }}
        now={now}
        open={() => {}}
      />
    </ul>
  ),
};
export const AllServicesLive: Story = {
  parameters: design('AllLive', 'All required services have current evidence.'),
  render: () => (
    <div style={{ maxWidth: 412 }}>
      <ProductionStatus summary={{ ...partial, status: 'live', live: 2 }} now={now} />
    </div>
  ),
};
export const Unverified: Story = {
  parameters: design(
    'Unverified',
    'Keep the live count visible while another required service is missing proof.',
  ),
  render: () => (
    <div style={{ maxWidth: 412 }}>
      <ProductionStatus summary={{ ...partial, status: 'unknown' }} now={now} />
    </div>
  ),
};
export const Expired: Story = {
  parameters: design(
    'VerificationExpired',
    'Cached details lose their live status and release links after ten minutes, even when the dashboard is disconnected.',
  ),
  render: () => <Evidence state={{ ...live, checkedAt: now - remoteStaleMs }} />,
  play: async ({ canvas }) => {
    await expect(canvas.getByText('Unknown')).toBeVisible();
    await expect(canvas.queryByText('Live')).not.toBeInTheDocument();
    await expect(canvas.queryByText('Production site')).not.toBeInTheDocument();
  },
};
export const RolledBack: Story = {
  parameters: design(
    'RolledBack',
    'An earlier production revision replaced one that was previously verified live.',
  ),
  render: () => (
    <Evidence
      state={{
        ...live,
        deployment: {
          ...live.deployment,
          status: 'rolled_back',
          releaseSha: 'c252bf9'.padEnd(40, '0'),
          detail: 'Production returned to an earlier revision.',
        },
      }}
    />
  ),
};
export const Failed: Story = {
  parameters: design(
    'DeploymentFailed',
    'The production provider reports a failed deployment for the merged change.',
  ),
  render: () => (
    <Evidence
      state={{
        ...pending,
        git: {
          pr: {
            ...pending.git.pr,
            state: 'merged',
            review: 'approved',
            mergeCommit: pending.git.pr.head,
          },
          ci: { ...pending.git.ci, state: 'failed' },
        },
        deployment: {
          ...pending.deployment,
          status: 'failed',
          detail: 'The production deployment failed.',
          deploymentUrl: endpoint,
        },
      }}
    />
  ),
};
export const Staging: Story = {
  parameters: design('Staging', 'A verified staging release is distinct from production.'),
  render: () => (
    <Evidence
      state={{
        ...live,
        config: { ...live.config, deployment: pending.config.deployment },
        deployment: {
          ...pending.deployment,
          status: 'staging',
          releaseSha: live.deployment.releaseSha,
          detail: 'The version endpoint reports staging only.',
          deploymentUrl: endpoint,
        },
      }}
    />
  ),
};
export const Excluded: Story = {
  parameters: design('Excluded', 'Use Git only for a repository that does not require deployment.'),
  render: () => (
    <Evidence
      state={{
        ...live,
        config: { ...live.config, deployment: { provider: 'none' } },
        deployment: {
          ...pending.deployment,
          status: 'excluded',
          detail: 'No production deployment required.',
        },
      }}
    />
  ),
};
export const Deployed: Story = {
  parameters: design(
    'Deployed',
    'A ready build stays Deployed until the production domain is verified.',
  ),
  render: () => (
    <Evidence
      state={{
        ...live,
        deployment: {
          ...live.deployment,
          status: 'deployed',
          detail: 'Production build ready. Domain promotion unverified.',
        },
      }}
    />
  ),
};
export const MobileDark: Story = {
  globals: { theme: 'dark' },
  parameters: design('RemoteMobile', 'Review checks and release links in a narrow dark drawer.'),
  render: () => (
    <div style={{ maxWidth: 328, display: 'grid', gap: 'var(--spacing-md)' }}>
      <ProductionStatus summary={partial} now={now} />
      <Evidence state={{ ...live, githubAccount: { owner: 'jules' } }} settings={ownerSettings} />
    </div>
  ),
};
export const RemoveTracking: Story = {
  parameters: design(
    'RemoveTracking',
    'Cancel keeps the existing checks. Confirm to clear only the remote mapping and evidence for this checkout.',
  ),
  render: () => <Details seed={{ frontend: live }} />,
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Edit' }));
    await userEvent.click(canvas.getByRole('button', { name: 'Remove tracking' }));
    await expect(canvas.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  },
};
