import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { useState } from 'react';
import { within, expect, userEvent, waitFor, screen } from 'storybook/test';
import { useGlobals } from 'storybook/preview-api';
import { Workspace, Loading, type WorkspaceProps } from '@/components/patterns/workspace';
import { completeExample, example, referenceTime } from '@/design/example';
import { figmaDesign } from '@/design/figma';
import { exampleDeveloperTools } from '@/design/repositories';
import { parseJiraReference } from '@/domain/jira-reference';
import type { Assignment } from '@/domain/types';
const data = example();
function exampleIssue(input: string): Assignment {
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
  const [preview, setPreview] = useState(props.data);
  const [tools] = useState(exampleDeveloperTools);
  const [preference, change] = useState(tools.preference);
  return (
    <Workspace
      {...props}
      developerTools={{ ...tools, preference, change }}
      data={preview}
      addIssue={async (input, signal) => {
        const task = await props.addIssue(input, signal);
        if (!signal.aborted)
          setPreview((state) => ({ ...state, assignments: [task, ...state.assignments] }));
        return task;
      }}
      completeAssignment={async (id, updatedAt) => {
        await props.completeAssignment(id, updatedAt);
        setPreview((state) => completeExample(state, id));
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
    addIssue: async (input: string) => exampleIssue(input),
    completeAssignment: async () => {},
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

const picker = /MON-142.*Improve product variation picker/;
async function openConfirmation(name = picker) {
  await userEvent.click(screen.getByRole('button', { name }));
  const drawer = await screen.findByRole('dialog', { name: 'Assignment details' });
  const trigger = within(drawer).getByRole('button', { name: 'Mark complete' });
  await userEvent.click(trigger);
  const dialog = await screen.findByRole('dialog', { name: 'Mark assignment complete?' });
  return {
    trigger,
    dialog,
    confirm: within(dialog).getByRole('button', { name: 'Mark complete' }),
  };
}

export const ConfirmCompletion: Story = {
  parameters: {
    design: figmaDesign('ConfirmCompletion'),
    docs: {
      description: {
        story:
          'Cancel gets focus first. Escape returns to the drawer without changing the assignment.',
      },
    },
  },
  play: async () => {
    const { trigger, dialog } = await openConfirmation();
    await expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(trigger).toHaveFocus());
    await userEvent.keyboard('{Enter}');
    await expect(
      await screen.findByRole('dialog', { name: 'Mark assignment complete?' }),
    ).toBeVisible();
  },
};

export const SavingCompletion: Story = {
  args: { completeAssignment: () => new Promise<void>(() => {}) },
  parameters: { design: figmaDesign('SavingCompletion') },
  play: async () => {
    const { confirm, dialog } = await openConfirmation();
    await userEvent.click(confirm);
    await expect(confirm).toHaveTextContent('Completing…');
    await expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled();
  },
};

export const CompleteImportedIssue: Story = {
  args: { data: { ...data, assignments: [exampleIssue('MON-123'), ...data.assignments] } },
  parameters: { design: figmaDesign('CompleteImportedIssue') },
  play: async () => {
    const { dialog } = await openConfirmation(/MON-123.*Update the product catalogue/);
    await expect(within(dialog).getByText(/Jira stays unchanged/)).toBeVisible();
  },
};

export const CompletionConflict: Story = {
  parameters: { design: figmaDesign('CompletionConflict') },
  render: function Preview(args) {
    const [preview, setPreview] = useState(args.data);
    return (
      <Workspace
        {...args}
        data={preview}
        completeAssignment={async (id) => {
          setPreview({
            ...preview,
            assignments: preview.assignments.map((task) =>
              task.id === id ? { ...task, updatedAt: task.updatedAt + 1 } : task,
            ),
          });
          throw new Error('This assignment changed.');
        }}
      />
    );
  },
  play: async () => {
    const { confirm, dialog } = await openConfirmation();
    await userEvent.click(confirm);
    await expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'review the latest details',
    );
    await expect(confirm).toBeDisabled();
  },
};

export const CompletionError: Story = {
  args: {
    completeAssignment: async () => {
      throw new Error('Could not complete the assignment. Try again.');
    },
  },
  parameters: { design: figmaDesign('CompletionError') },
  play: async () => {
    const { confirm, dialog } = await openConfirmation();
    await userEvent.click(confirm);
    await expect(await within(dialog).findByRole('alert')).toHaveTextContent('Try again.');
    await expect(confirm).toBeEnabled();
  },
};

export const CompleteAssignment: Story = {
  parameters: {
    design: figmaDesign('CompleteAssignment'),
    docs: {
      description: {
        story:
          'Confirm to complete all runs locally. The assignment leaves Overview and stays accessible under Assignments. Jira and Codex sessions are unaffected.',
      },
    },
  },
  play: async ({ canvas }) => {
    const { confirm } = await openConfirmation();
    await userEvent.click(confirm);
    const details = within(await screen.findByRole('dialog', { name: 'Assignment details' }));
    const completed = details.getByRole('status', { name: 'Assignment status' });
    await expect(completed).toHaveTextContent('Completed');
    await waitFor(() => expect(completed).toHaveFocus());
    await expect(details.getAllByText('Running')).toHaveLength(2);
    await userEvent.click(details.getByRole('tab', { name: 'History' }));
    await expect(details.getByText('Marked assignment complete')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(canvas.getByRole('heading', { level: 1 })).toHaveFocus());
    await expect(canvas.queryByRole('button', { name: picker })).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole('button', { name: 'Assignments' }));
    await expect(canvas.getByRole('button', { name: picker })).toBeVisible();
  },
};

export const CompletedAssignment: Story = {
  args: { initialView: 'Assignments', data: completeExample(data, data.assignments[0].id) },
  parameters: { design: figmaDesign('CompletedAssignment') },
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: picker }));
    const details = within(await screen.findByRole('dialog', { name: 'Assignment details' }));
    await expect(details.queryByRole('button', { name: 'Mark complete' })).not.toBeInTheDocument();
    await expect(details.getByRole('link', { name: 'Jira · In progress' })).toBeVisible();
  },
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
