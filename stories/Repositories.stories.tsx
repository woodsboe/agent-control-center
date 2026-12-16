import { useState } from 'react';
import { expect, screen, userEvent, within } from 'storybook/test';
import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { DeveloperTools } from '@/components/patterns/developer-tools';
import { Repositories } from '@/components/patterns/repositories';
import { AssignmentRow } from '@/components/patterns/assignments';
import { example, referenceTime } from '@/design/example';
import { checkoutExamples, exampleRepositories } from '@/design/repositories';
import { figmaDesign } from '@/design/figma';
import { defaultTerminal, type Checkout } from '@/domain/repositories';
import { collect } from '@/domain/view';

const meta = { title: 'Patterns/Local Git' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;
const [task] = collect(example());
const [worktree] = checkoutExamples;
const changed: Checkout = {
  ...worktree,
  branch: 'main',
  commit: '23a10dc',
  upstream: 'origin/main',
  ahead: 0,
};
function design(name: string, story: string) {
  return { design: figmaDesign(name), docs: { description: { story } } };
}

function Git({ seed, width = 412 }: { seed?: Checkout[]; width?: number }) {
  const [client] = useState(() => exampleRepositories(seed));
  return (
    <div style={{ maxWidth: width }}>
      <Repositories task={task} client={client} preference={defaultTerminal} now={referenceTime} />
    </div>
  );
}

export const AssignmentSummary: Story = {
  parameters: design(
    'GitSummary',
    'Count each repository once and show the number of linked worktrees in the assignment row.',
  ),
  render: () => (
    <ul style={{ maxWidth: 820, padding: 0, listStyle: 'none' }}>
      <AssignmentRow
        task={{ ...task, git: { repositories: 2, worktrees: 1 } }}
        now={referenceTime}
        open={() => {}}
      />
    </ul>
  ),
};

export const MultipleRepositories: Story = {
  parameters: design(
    'GitDetails',
    'The Git tab shows one panel per repository. Upstream counts reflect the last local fetch. Tab to a checkout action and press Enter to use it.',
  ),
  render: () => <Git />,
  play: async ({ canvas }) => {
    const frontend = within(await canvas.findByRole('region', { name: 'montana.next' }));
    await expect(frontend.getByText('3 changed files')).toBeVisible();
    await expect(canvas.getByText('Clean')).toBeVisible();
    await userEvent.click(frontend.getByRole('button', { name: 'Open in Warp' }));
    await expect(await frontend.findByText('Sent the folder to Warp.')).toBeVisible();
  },
};
export const NoRepositories: Story = {
  parameters: design(
    'GitEmpty',
    'The first link can be added manually, including for an assignment with no agent runs.',
  ),
  render: () => <Git seed={[]} />,
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('No repositories linked')).toBeVisible();
  },
};
export const LinkRepository: Story = {
  parameters: design(
    'LinkRepository',
    'Enter a path and an optional label. Press Enter to verify the folder or cancel to return to the link button.',
  ),
  render: () => <Git seed={[]} />,
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Link repository' }));
    await expect(canvas.getByRole('textbox', { name: 'Local folder' })).toHaveFocus();
    await userEvent.keyboard('~/www/montana.next{Tab}Frontend');
  },
};
export const InvalidFolder: Story = {
  parameters: design(
    'InvalidFolder',
    'Keep the typed location available for correction when Git cannot verify it.',
  ),
  render: () => <Git seed={[]} />,
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Link repository' }));
    await userEvent.keyboard('~/missing{Enter}');
    await expect(await canvas.findByRole('alert')).toHaveTextContent(
      'Choose a folder inside a local Git repository.',
    );
  },
};
export const MissingWorktree: Story = {
  parameters: design(
    'MissingWorktree',
    'A removed worktree retains its last known details. Opening it is unavailable.',
  ),
  render: () => (
    <Git seed={[{ ...worktree, error: 'missing', checkedAt: referenceTime - 7200000 }]} />
  ),
  play: async ({ canvas }) => {
    await expect(await canvas.findByRole('alert')).toHaveTextContent('Folder missing.');
    await expect(canvas.queryByRole('button', { name: 'Open in Warp' })).not.toBeInTheDocument();
  },
};
export const CheckoutActions: Story = {
  parameters: design(
    'CheckoutActions',
    'Use More to open the folder in another terminal once, reveal it in Finder, or remove the link. Escape closes the menu.',
  ),
  render: () => <Git seed={[worktree]} />,
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'More…' }));
    await expect(await screen.findByRole('menuitem', { name: 'Open in iTerm2' })).toBeVisible();
  },
};
export const BranchChanged: Story = {
  parameters: design(
    'BranchChanged',
    'A new HEAD keeps the initially linked branch and revision visible.',
  ),
  render: () => <Git seed={[changed]} />,
  play: async ({ canvas }) => {
    await expect(await canvas.findByText(/When linked · feature\/MON-142/)).toBeVisible();
  },
};
export const UnlinkCheckout: Story = {
  parameters: design(
    'UnlinkCheckout',
    'Confirm before removing the local link. Files and worktrees are left untouched.',
  ),
  render: () => <Git seed={[changed]} />,
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'More…' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Unlink checkout' }));
    await expect(await canvas.findByRole('button', { name: 'Cancel' })).toBeVisible();
  },
};
export const MobileDark: Story = {
  globals: { theme: 'dark' },
  parameters: design('GitMobile', 'Allow long paths to wrap at narrow widths in both themes.'),
  render: () => <Git seed={[worktree]} width={328} />,
};
export const TerminalPreferences: Story = {
  parameters: design(
    'DeveloperTools',
    'Choose the default terminal. Warp supports a new tab or window. Test terminal opens the home folder. Storybook simulates all app launches.',
  ),
  render: function Settings() {
    const [client] = useState(() => exampleRepositories());
    const [preference, change] = useState(defaultTerminal);
    return (
      <div style={{ maxWidth: 568 }}>
        <h2>Developer tools</h2>
        <DeveloperTools {...{ client, preference, change }} />
      </div>
    );
  },
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: /Preferred terminal/ }));
    await userEvent.click(await screen.findByRole('option', { name: 'iTerm2' }));
    await expect(canvas.queryByText('Open in')).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole('button', { name: 'Test terminal' }));
    await expect(await canvas.findByText('Sent the home folder to iTerm2.')).toBeVisible();
  },
};
