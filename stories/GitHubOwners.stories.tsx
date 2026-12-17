import { expect, screen, userEvent } from 'storybook/test';
import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Connections, RemoteForm } from '@/components/patterns/remote-settings';
import { figmaDesign } from '@/design/figma';
import { exampleRemote, live } from '@/design/remote';
import { checkoutExamples } from '@/design/repositories';
import type { GitHubAccount, RemoteClient, RemoteConnections } from '@/domain/remote';

const meta = { title: 'Patterns/GitHub owners' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;
const owners = ['example', 'jules'];
const studio = { owner: 'example', name: 'Studio North' };
const personal = { owner: null, name: 'Personal' };
type Names = RemoteConnections['githubNames'];

function client(
  githubOwners: string[],
  github = false,
  githubNames?: Names,
  githubDefaultOwner?: string,
): RemoteClient {
  return exampleRemote(undefined, {
    githubOwners,
    github,
    githubNames,
    githubDefaultOwner,
    azure: false,
    vercel: false,
  });
}

function design(name: string, story: string) {
  return { design: figmaDesign('GitHub' + name), docs: { description: { story } } };
}
function settings(
  list = owners,
  legacy = false,
  width = 644,
  names?: Names,
  defaultOwner?: string,
) {
  return (
    <div style={{ maxWidth: width }}>
      <Connections client={client(list, legacy, names, defaultOwner)} />
    </div>
  );
}
function form(list: string[], legacy = false, names?: Names, defaultOwner?: string) {
  return (
    <div style={{ maxWidth: 380 }}>
      <RemoteForm
        client={client(list, legacy, names, defaultOwner)}
        item={checkoutExamples[0]}
        state={live}
        pending={false}
        save={async () => {}}
        cancel={() => {}}
      />
    </div>
  );
}

export const Owners: Story = {
  parameters: design(
    'Owners',
    'One Keychain connection per GitHub username or organization. Use Manage to inspect commands for a single owner.',
  ),
  render: () => settings([...owners, 'studio-north']),
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('@studio-north')).toBeVisible();
    await expect(canvas.queryByText('Public only')).not.toBeInTheDocument();
    await expect(canvas.queryByText('Default token')).not.toBeInTheDocument();
  },
};
export const AddOwner: Story = {
  parameters: design(
    'AddOwner',
    'Enter a resource owner, generate a read-only token on GitHub, then run the setup command in a terminal and refresh.',
  ),
  render: () => settings(),
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Add owner' }));
    const input = canvas.getByRole('textbox', { name: 'GitHub username or organization' });
    await expect(input).toHaveFocus();
    await userEvent.type(input, '@Studio-North');
    const href = canvas
      .getByRole('link', { name: 'Create a fine-grained token' })
      .getAttribute('href')!;
    const link = new URL(href);
    await expect(link.origin + link.pathname).toBe(
      'https://github.com/settings/personal-access-tokens/new',
    );
    await expect(Object.fromEntries(link.searchParams)).toMatchObject({
      target_name: 'studio-north',
      contents: 'read',
      pull_requests: 'read',
      actions: 'read',
      metadata: 'read',
    });
    await expect(canvas.getByText('pnpm remote setup github studio-north')).toBeVisible();
  },
};
export const ManageToken: Story = {
  parameters: design(
    'Manage',
    'Rotate or remove only the selected token. Local removal leaves tokens on GitHub unchanged.',
  ),
  render: () => settings(owners, true),
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Manage @example' }));
    await expect(canvas.getByText('pnpm remote setup github example')).toBeVisible();
    await expect(canvas.getByText('pnpm remote remove github example')).toBeVisible();
    await expect(canvas.queryByText('pnpm remote remove github jules')).not.toBeInTheDocument();
  },
};
export const ExistingDefault: Story = {
  parameters: design(
    'Legacy',
    'Existing installations keep their unscoped token. It applies only when no owner has been configured for a repository.',
  ),
  render: () => settings([], true),
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Manage Default token' }));
    await expect(canvas.getByText('pnpm remote remove github')).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'Close Default token' }));
  },
};
export const DuplicateOwner: Story = {
  parameters: design(
    'Duplicate',
    'GitHub owner names match regardless of case. Invalid and duplicate names never generate a setup command.',
  ),
  render: () => settings(),
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Add owner' }));
    const input = canvas.getByRole('textbox', { name: 'GitHub username or organization' });
    await userEvent.type(input, 'example/shop');
    await expect(await canvas.findByRole('alert')).toHaveTextContent('Enter a GitHub username');
    await userEvent.clear(input);
    await userEvent.type(input, 'Example');
    await expect(await canvas.findByRole('alert')).toHaveTextContent(
      '@example is already configured',
    );
    await expect(
      canvas.queryByRole('link', { name: 'Create a fine-grained token' }),
    ).not.toBeInTheDocument();
  },
};
export const MobileDark: Story = {
  globals: { theme: 'dark' },
  parameters: design(
    'Mobile',
    'Commands wrap at narrow widths. Only the owner name is entered in the dashboard.',
  ),
  render: () => settings(owners, false, 360),
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Add owner' }));
    await userEvent.keyboard('studio-north');
    await expect(
      canvas.getByRole('button', { name: 'Copy setup command for @studio-north' }),
    ).toBeVisible();
  },
};
export const OwnerMatched: Story = {
  parameters: design(
    'OwnerMatch',
    'A matching owner takes priority over the shared default for the next check. Change the repository URL to preview a different owner.',
  ),
  render: () => form(owners, true),
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Next check · @example token')).toBeVisible();
    const input = canvas.getByRole('textbox', { name: 'Repository URL' });
    await userEvent.clear(input);
    await userEvent.type(input, 'https://github.com/Jules/shop.git');
    await expect(canvas.getByText('Next check · @jules token')).toBeVisible();
    await userEvent.clear(input);
    await userEvent.type(input, live.config.url);
  },
};
export const DefaultMatched: Story = {
  parameters: design(
    'DefaultMatch',
    'An owner without an individual connection uses the original default when present.',
  ),
  render: () => form(['jules'], true),
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Next check · Default GitHub token')).toBeVisible();
  },
};
export const PublicAccess: Story = {
  parameters: design(
    'Public',
    'A repository outside the configured owners uses anonymous access when the default is absent.',
  ),
  render: () => form(['jules']),
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Next check · Public access')).toBeVisible();
  },
};

export const RenameOwner: Story = {
  parameters: design(
    'RenameOwner',
    'Open Manage to enter a local display name. The owner and Keychain commands remain unchanged.',
  ),
  render: () => settings(owners, true),
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Manage @example' }));
    await userEvent.type(canvas.getByRole('textbox', { name: 'Display name' }), studio.name);
    await expect(canvas.getByRole('button', { name: 'Save name' })).toBeEnabled();
    await expect(canvas.getByText('pnpm remote setup github example')).toBeVisible();
  },
};
export const RenameDefault: Story = {
  parameters: design(
    'RenameDefault',
    'Give the fallback connection a local name without assigning it to a particular owner.',
  ),
  render: () => settings(['example'], true, 644, [studio]),
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Manage Default token' }));
    await userEvent.type(canvas.getByRole('textbox', { name: 'Display name' }), personal.name);
    await expect(canvas.getByRole('button', { name: 'Save name' })).toBeEnabled();
  },
};
export const DisplayNames: Story = {
  parameters: design(
    'DisplayNames',
    'The original GitHub owner or Default token stays visible under a saved name. Clear the field and save to restore the original label.',
  ),
  render: () => settings(['example'], true),
  play: async ({ canvas }) => {
    for (const [identity, name] of [
      ['@example', studio.name],
      ['Default token', personal.name],
    ]) {
      await userEvent.click(await canvas.findByRole('button', { name: 'Manage ' + identity }));
      await userEvent.type(canvas.getByRole('textbox', { name: 'Display name' }), name + '{Enter}');
      await expect(await canvas.findByText('Name saved.')).toBeVisible();
      await userEvent.click(
        canvas.getByRole('button', { name: 'Close ' + name + ' · ' + identity }),
      );
    }
    await userEvent.click(canvas.getByRole('button', { name: 'Refresh' }));
    for (const label of ['@example', 'Default token', studio.name, personal.name]) {
      await expect(await canvas.findByText(label)).toBeVisible();
    }
  },
};
export const RenameFailed: Story = {
  parameters: design(
    'RenameFailed',
    'A failed save preserves the typed name for retry and the original connection label.',
  ),
  render: () => (
    <div style={{ maxWidth: 644 }}>
      <Connections
        client={{
          ...client(['example'], true, [studio]),
          async renameGithub() {
            throw new Error('Could not save the display name. Try again.');
          },
        }}
      />
    </div>
  ),
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Manage Default token' }));
    const input = canvas.getByRole('textbox', { name: 'Display name' });
    await userEvent.type(input, personal.name);
    await userEvent.click(canvas.getByRole('button', { name: 'Save name' }));
    await expect(await canvas.findByRole('alert')).toHaveTextContent(
      'Could not save the display name.',
    );
    await expect(input).toHaveValue(personal.name);
    await expect(canvas.getByRole('button', { name: 'Close Default token' })).toBeVisible();
  },
};
export const RenameMobile: Story = {
  globals: { theme: 'dark' },
  parameters: design(
    'RenameMobile',
    'The save action wraps below the display name on narrow screens.',
  ),
  render: () => settings(['example'], true, 360, [studio]),
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Manage Default token' }));
    await userEvent.type(canvas.getByRole('textbox', { name: 'Display name' }), personal.name);
  },
};
export const NamedOwnerPreview: Story = {
  parameters: design(
    'NamedOwner',
    'Preview both the connection name and the exact repository owner.',
  ),
  render: () => form(['example'], true, [studio, personal]),
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Next check · Studio North · @example')).toBeVisible();
  },
};
export const NamedDefaultPreview: Story = {
  parameters: design(
    'NamedDefault',
    'Unmatched owners use the same fallback token after it has a display name.',
  ),
  render: () => form(['jules'], true, [personal]),
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Next check · Personal · Default token')).toBeVisible();
  },
};

export const MakeDefault: Story = {
  parameters: design(
    'MakeDefault',
    'Open Manage, then use Tab to reach Make default. Enter or Space selects the account for repositories without a matching owner.',
  ),
  render: () => settings(owners, true),
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Manage @example' }));
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'Make default' })).toHaveFocus();
    await expect(canvas.getByText('Use this token when no owner matches.')).toBeVisible();
  },
};

export const DefaultSelected: Story = {
  parameters: design(
    'DefaultSelected',
    'A single Default badge follows the selected account. The original token and both display names stay available.',
  ),
  render: () => settings(['example'], true, 644, [studio, personal]),
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Manage Studio North · @example' }),
    );
    await userEvent.tab();
    await userEvent.keyboard('{Enter}');
    await expect(
      await canvas.findByRole('button', { name: 'Manage Personal · Original token' }),
    ).toBeVisible();
    await expect(canvas.queryByRole('button', { name: 'Make default' })).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole('button', { name: 'Refresh' }));
    await expect(await canvas.findByText('Original token')).toBeVisible();
    await expect(canvas.getByText('Default')).toBeVisible();
  },
};

export const RestoreOriginal: Story = {
  globals: { theme: 'dark' },
  parameters: design(
    'RestoreOriginal',
    'Choose Make default on the original connection to switch back. Editing its display name is independent of this choice.',
  ),
  render: () => settings(['example'], true, 360, [studio], 'example'),
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Manage Original token' }));
    await userEvent.type(canvas.getByRole('textbox', { name: 'Display name' }), personal.name);
    await expect(canvas.getByRole('button', { name: 'Make default' })).toBeEnabled();
  },
};

export const ClearDefault: Story = {
  parameters: design(
    'ClearDefault',
    'With no original token, Clear default restores public access for unmatched owners. The selected owner keeps its own token.',
  ),
  render: () => settings(owners, false, 644, undefined, 'example'),
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Manage @example' }));
    await userEvent.click(canvas.getByRole('button', { name: 'Clear default' }));
    await expect(await canvas.findByRole('button', { name: 'Make default' })).toBeEnabled();
    await expect(canvas.queryByText('Default')).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole('button', { name: 'Make default' }));
    await expect(await canvas.findByRole('button', { name: 'Clear default' })).toBeEnabled();
  },
};

export const DefaultChangeFailed: Story = {
  parameters: design(
    'DefaultFailed',
    'An unsuccessful change leaves the previous default selected and allows a retry.',
  ),
  render: () => (
    <div style={{ maxWidth: 644 }}>
      <Connections
        client={{
          ...client(owners, true),
          async setGithubDefault() {
            throw new Error('Could not change the default account. Try again.');
          },
        }}
      />
    </div>
  ),
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Manage @example' }));
    await userEvent.click(canvas.getByRole('button', { name: 'Make default' }));
    await expect(await canvas.findByRole('alert')).toHaveTextContent(
      'Could not change the default account.',
    );
    await expect(canvas.getByRole('button', { name: 'Manage Default token' })).toBeVisible();
    await expect(canvas.getByRole('button', { name: 'Make default' })).toBeEnabled();
  },
};

export const ChosenDefaultPreview: Story = {
  parameters: design(
    'ChosenDefault',
    'The preview marks a fallback match. A matching repository owner takes priority even when a different account is the default.',
  ),
  render: () => form(['jules', 'other'], true, [{ owner: 'jules', name: 'Personal' }], 'jules'),
  play: async ({ canvas }) => {
    const preview = 'Next check · Personal · @jules (default)';
    await expect(await canvas.findByText(preview)).toBeVisible();
    const input = canvas.getByRole('textbox', { name: 'Repository URL' });
    await userEvent.clear(input);
    await userEvent.type(input, 'https://github.com/Other/shop');
    await expect(canvas.getByText('Next check · @other token')).toBeVisible();
    await userEvent.clear(input);
    await userEvent.type(input, live.config.url);
    await expect(canvas.getByText(preview)).toBeVisible();
  },
};

function projectForm(settings: Partial<RemoteConnections>, githubAccount?: GitHubAccount) {
  return (
    <div style={{ maxWidth: 380 }}>
      <RemoteForm
        client={exampleRemote(undefined, settings)}
        item={checkoutExamples[0]}
        state={{ ...live, githubAccount }}
        pending={false}
        save={async () => {}}
        cancel={() => {}}
      />
    </div>
  );
}
const projectSettings = {
  githubOwners: owners,
  githubNames: [studio, { owner: 'jules', name: 'Personal' }],
};
const accountButton = { name: /GitHub account/ };

export const ProjectAutomatic: Story = {
  parameters: design(
    'ProjectAutomatic',
    'Automatic follows the repository owner, then the default, then public access. The project path is the main checkout even when working in a linked worktree.',
  ),
  render: () => projectForm(projectSettings),
  play: async ({ canvas }) => {
    await expect(await canvas.findByRole('button', accountButton)).toHaveTextContent('Automatic');
    await expect(canvas.getByText('Next check · Studio North · @example')).toBeVisible();
    await expect(
      canvas.getAllByText('Applies to /Users/demo/www/montana.next and its worktrees.'),
    ).toHaveLength(2);
  },
};

export const ProjectOverride: Story = {
  parameters: design(
    'ProjectOverride',
    'Select an account to override even an exact owner match. Save and check stores it for the project folder across assignments.',
  ),
  render: () => projectForm(projectSettings),
  play: async ({ canvas }) => {
    const picker = await canvas.findByRole('button', accountButton);
    await userEvent.click(picker);
    await userEvent.click(await screen.findByRole('option', { name: 'Personal · @jules' }));
    await expect(picker).toHaveTextContent('Personal · @jules');
    await expect(canvas.queryByText(/Next check · Studio North/)).not.toBeInTheDocument();
  },
};

export const ProjectOriginalToken: Story = {
  parameters: design(
    'ProjectOriginal',
    'Explicitly choosing the original token keeps using it when the global default changes. A GitHub owner named original is a separate choice.',
  ),
  render: () =>
    projectForm(
      {
        github: true,
        githubOwners: ['example', 'original'],
        githubDefaultOwner: 'example',
        githubNames: [studio, personal],
      },
      { owner: null },
    ),
  play: async ({ canvas }) => {
    const picker = await canvas.findByRole('button', accountButton);
    await expect(picker).toHaveTextContent('Personal · Original token');
    await userEvent.click(picker);
    await expect(await screen.findByRole('option', { name: '@original' })).toBeVisible();
    await userEvent.keyboard('{Escape}');
  },
};

export const ProjectAccountUnavailable: Story = {
  parameters: design(
    'ProjectUnavailable',
    'A removed connection stays visible and blocks Save and check until you choose another account or Automatic. Cancel and Remove tracking stay available.',
  ),
  render: () => projectForm({ githubOwners: ['example'] }, { owner: 'jules' }),
  play: async ({ canvas }) => {
    await expect(await canvas.findByRole('button', accountButton)).toHaveTextContent(
      '@jules (unavailable)',
    );
    await expect(canvas.getByRole('alert')).toHaveTextContent(
      'Choose another account or Automatic',
    );
    await expect(canvas.getByRole('button', { name: 'Save and check' })).toBeDisabled();
    await expect(canvas.getByRole('button', { name: 'Remove tracking' })).toBeEnabled();
  },
};

export const ResetProjectAccount: Story = {
  parameters: design(
    'ProjectReset',
    'Open the account picker and press Home then Enter to restore Automatic. The preview shows what the next check will use.',
  ),
  render: () =>
    projectForm(
      {
        ...projectSettings,
        github: true,
        githubOwners: ['jules'],
        githubDefaultOwner: 'jules',
        githubNames: [{ owner: 'jules', name: 'Personal' }],
      },
      { owner: null },
    ),
  play: async ({ canvas }) => {
    const picker = await canvas.findByRole('button', accountButton);
    await userEvent.click(picker);
    await userEvent.keyboard('{Home}{Enter}');
    await expect(picker).toHaveTextContent('Automatic');
    await expect(canvas.getByText('Next check · Personal · @jules (default)')).toBeVisible();
  },
};
