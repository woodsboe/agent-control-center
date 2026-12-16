import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { useState } from 'react';
import { expect, fn, screen, waitFor } from 'storybook/test';
import { AddJiraIssueDialog } from '@/components/patterns/add-jira-issue';
import { Button } from '@/components/ui';
import { example } from '@/design/example';
import { figmaDesign } from '@/design/figma';

const data = example();
const meta = {
  title: 'Patterns/Add Jira issue',
  component: AddJiraIssueDialog,
  parameters: {
    design: figmaDesign('AddJiraIssue'),
    docs: {
      description: {
        component:
          'Accept a key or link from the connected Jira site. Existing issues open directly. Use the workspace story to try a successful import. These examples use local fixtures.',
      },
    },
  },
  args: {
    site: data.jira.site,
    assignments: data.assignments,
    addIssue: fn(async () => {
      throw new Error('Issue unavailable. Check the key and your access.');
    }),
    onSelect: fn(),
    onSettings: fn(),
    onClose: fn(),
  },
  render: function Preview(args) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <Button onPress={() => setOpen(true)}>Add Jira issue</Button>
        {open && (
          <AddJiraIssueDialog
            {...args}
            onClose={() => {
              setOpen(false);
              args.onClose();
            }}
            onSelect={(task) => {
              setOpen(false);
              args.onSelect(task);
            }}
            onSettings={() => {
              setOpen(false);
              args.onSettings();
            }}
          />
        )}
      </>
    );
  },
} satisfies Meta<typeof AddJiraIssueDialog>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Input: Story = {
  parameters: { design: figmaDesign('AddJiraIssueInput') },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Add Jira issue' }));
    await expect(await screen.findByRole('textbox')).toHaveFocus();
    await expect(screen.getByRole('button', { name: 'Add issue' })).toBeDisabled();
  },
};

export const AlreadyAdded: Story = {
  parameters: { design: figmaDesign('AddJiraIssueAlreadyAdded') },
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.click(canvas.getByRole('button'));
    await userEvent.type(await screen.findByRole('textbox'), 'mon-142');
    await expect(screen.getByText('Already in this workspace')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Open assignment' }));
    await expect(args.addIssue).not.toHaveBeenCalled();
    await expect(args.onSelect).toHaveBeenCalledWith(data.assignments[0]);
  },
};

export const Validation: Story = {
  parameters: { design: figmaDesign('AddJiraIssueInvalid') },
  play: async ({ canvas, userEvent, args }) => {
    const trigger = canvas.getByRole('button');
    await userEvent.click(trigger);
    const input = await screen.findByRole('textbox');
    await userEvent.type(input, 'broken{Enter}');
    await expect(await screen.findByText(/Enter an issue URL/)).toBeVisible();
    await userEvent.clear(input);
    await userEvent.paste('https://other.atlassian.net/browse/MON-142');
    await userEvent.keyboard('{Enter}');
    await expect(await screen.findByText(/Use a link from example.atlassian.net/)).toBeVisible();
    await expect(args.addIssue).not.toHaveBeenCalled();
    await userEvent.clear(input);
    await userEvent.type(input, 'abc-20{Enter}');
    await expect(await screen.findByText(/Issue unavailable/)).toBeVisible();
    await expect(input).toHaveValue('abc-20');
    await expect(args.addIssue).toHaveBeenCalledWith('ABC-20', expect.any(AbortSignal));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(trigger).toHaveFocus());
  },
};

export const NotConnected: Story = {
  parameters: { design: figmaDesign('AddJiraIssueDisconnected') },
  args: { site: undefined },
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.click(canvas.getByRole('button'));
    await userEvent.click(await screen.findByRole('button', { name: 'Open settings' }));
    await expect(args.onSettings).toHaveBeenCalledOnce();
    await expect(args.addIssue).not.toHaveBeenCalled();
  },
};
