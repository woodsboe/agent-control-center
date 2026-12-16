import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn } from 'storybook/test';
import { ExternalLink } from 'lucide-react';
import { figmaDesign } from '@/design/figma';
import { Button } from './actions';

const meta = {
  title: 'Components/Button',
  component: Button,
  parameters: { design: figmaDesign('Button') },
  args: { children: 'Open conversation', onPress: fn() },
} satisfies Meta<typeof Button>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Primary: Story = {
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'Open conversation' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect(args.onPress).toHaveBeenCalledOnce();
  },
};
export const Secondary: Story = {
  args: {
    variant: 'secondary',
    children: (
      <>
        View in Jira <ExternalLink size={14} />
      </>
    ),
  },
};
export const Compact: Story = { args: { size: 'sm', children: 'Details' } };
export const Ghost: Story = { args: { variant: 'ghost', children: 'Cancel' } };
export const Danger: Story = { args: { variant: 'danger', children: 'Disconnect' } };
export const Disabled: Story = { args: { isDisabled: true } };
export const Pending: Story = { args: { isPending: true, children: 'Connecting…' } };

/** Text-only actions inside lists and compound controls inherit surrounding typography. */
export const Plain: Story = { args: { variant: 'plain', children: 'View assignment' } };
