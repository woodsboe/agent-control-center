import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { useState } from 'react';
import { within, expect, userEvent, waitFor } from 'storybook/test';
import { useGlobals } from 'storybook/preview-api';
import { Workspace, Loading, type WorkspaceProps } from '@/components/patterns/workspace';
import { example, referenceTime } from '@/design/example';
import { figmaDesign } from '@/design/figma';
import { exampleDeveloperTools } from '@/design/repositories';
import { parseJiraReference } from '@/domain/jira-reference';
import type { Assignment } from '@/domain/types';
const data = example();
async function exampleIssue(input: string): Promise<Assignment> {
  const { key } = parseJiraReference(input)!;
  const jira = {
    ...data.assignments[0].jira!,
    key,
    summary: 'Update the product catalogue',
    status: 'Open',
    url: data.jira.site + '/browse/' + key,
  };
  return {
    id: key,
    title: key,
    project: jira.project,
    jiraKey: key,
    jira,
    updatedAt: referenceTime,
  };
}
function WorkspaceExample(props: WorkspaceProps) {
  const [tools] = useState(exampleDeveloperTools);
  const [preference, change] = useState(tools.preference);
  const [added, setAdded] = useState<Assignment[]>([]);
  return (
    <Workspace
      {...props}
      developerTools={{ ...tools, preference, change }}
      data={{ ...props.data, assignments: [...added, ...props.data.assignments] }}
      addIssue={async (input, signal) => {
        const task = await props.addIssue(input, signal);
        if (!signal.aborted) setAdded((tasks) => [task, ...tasks]);
        return task;
      }}
    />
  );
}
const meta = {
  title: 'Screens/Workspace',
  component: Workspace,
  parameters: { layout: 'fullscreen', design: figmaDesign('Dashboard') },
  args: {
    data,
    developerTools: exampleDeveloperTools(),
    now: referenceTime,
    connected: true,
    dark: false,
    toggleTheme: () => {},
    addIssue: exampleIssue,
  },
  render: function Preview(args) {
    const [{ theme }, set] = useGlobals();
    return (
      <WorkspaceExample
        {...args}
        dark={theme === 'dark'}
        toggleTheme={() => set({ theme: theme === 'dark' ? 'light' : 'dark' })}
      />
    );
  },
} satisfies Meta<typeof Workspace>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Dashboard: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const search = canvas.getByRole('searchbox');
    await userEvent.type(search, 'MON-142');
    await expect(
      canvas.queryByRole('button', { name: /VER-204.*Migrate price summary/ }),
    ).not.toBeInTheDocument();
    await userEvent.clear(search);
    const trigger = canvas.getByRole('button', {
      name: /MON-142.*Improve product variation picker/,
    });
    await userEvent.click(trigger);
    const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', {
      name: 'Assignment details',
    });
    await userEvent.click(within(dialog).getByRole('tab', { name: 'History' }));
    await expect(within(dialog).getByText('Updated the picker controls')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(trigger).toHaveFocus());
  },
};
export const Dark: Story = {
  globals: { theme: 'dark' },
  parameters: { design: figmaDesign('Overview · Dark') },
};
export const Assignments: Story = {
  args: { initialView: 'Assignments' },
  parameters: { design: figmaDesign('Assignments · Light') },
};
export const AddJiraIssue: Story = {
  args: { initialView: 'Assignments' },
  parameters: {
    design: figmaDesign('Assignments · Add Jira issue'),
    docs: {
      description: {
        story:
          'Add a local assignment by key or Jira link. The example uses simulated issue data. Adding the same key again opens the original assignment.',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(canvasElement.ownerDocument.body);
    const add = canvas.getByRole('button', { name: 'Add Jira issue' });
    await userEvent.click(add);
    const input = await page.findByRole('textbox', { name: 'Issue URL or key' });
    await expect(input).toHaveFocus();
    await userEvent.paste('https://example.atlassian.net/browse/MON-123?source=copy');
    await userEvent.click(page.getByRole('button', { name: 'Add issue' }));
    const details = await page.findByRole('dialog', { name: 'Assignment details' });
    await waitFor(() => expect(details).toHaveFocus());
    await expect(within(details).getByRole('link', { name: 'Jira · Open' })).toHaveAttribute(
      'href',
      'https://example.atlassian.net/browse/MON-123',
    );
    await expect(await within(details).findByText('No agent runs yet')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(add).toHaveFocus());
    await expect(
      canvas.getByRole('button', { name: /MON-123.*Update the product catalogue/ }),
    ).toBeVisible();
    await userEvent.click(add);
    await userEvent.type(await page.findByRole('textbox'), 'mon-123');
    await userEvent.click(page.getByRole('button', { name: 'Open assignment' }));
    const reopened = await page.findByRole('dialog', { name: 'Assignment details' });
    await expect(reopened).toBeVisible();
    await waitFor(() => expect(reopened).toHaveFocus());
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(add).toHaveFocus());
    await expect(
      canvas.getAllByRole('button', { name: /MON-123.*Update the product catalogue/ }),
    ).toHaveLength(1);
  },
};
export const Agents: Story = { args: { initialView: 'Agents' } };
export const NeedsAttention: Story = { args: { initialView: 'Needs attention' } };
export const Activity: Story = { args: { initialView: 'Activity' } };
export const Settings: Story = { args: { initialView: 'Settings' } };
export const Disconnected: Story = {
  args: {
    connected: false,
    data: { ...data, jira: { ...data.jira, error: 'Jira is unavailable. Showing cached issues.' } },
  },
  parameters: { design: figmaDesign('Workspace · error') },
};
export const Empty: Story = {
  args: {
    data: {
      ...data,
      assignments: [],
      attention: [],
      sessions: [],
      runs: [],
      deliverables: [],
      events: [],
      tracking: { ...data.tracking, mcpInstalled: false, hooksInstalled: false },
    },
  },
  parameters: { design: figmaDesign('Workspace · empty') },
};
export const Connecting: Story = {
  render: () => <Loading />,
  parameters: { design: figmaDesign('Workspace · loading') },
};
export const Mobile: Story = {
  globals: { viewport: { value: 'mobile1' } },
  parameters: { design: figmaDesign('Mobile') },
};
