import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, screen } from 'storybook/test';
import { figmaDesign } from '@/design/figma';
import { Select } from './fields';

const meta = {
  title: 'Components/Select',
  component: Select,
  parameters: { design: figmaDesign('Select') },
  args: {
    label: 'Agent status',
    defaultValue: 'all',
    onChange: fn(),
    options: [
      { id: 'all', label: 'All statuses' },
      { id: 'running', label: 'Running' },
      { id: 'idle', label: 'Idle' },
      { id: 'failed', label: 'Failed', isDisabled: true },
    ],
  },
} satisfies Meta<typeof Select>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvas, userEvent, args }) => {
    const trigger = canvas.getByRole('button', { name: /Agent status/ });
    await userEvent.tab();
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('listbox');
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await expect(trigger).toHaveTextContent('Running');
    await expect(args.onChange).toHaveBeenCalledWith('running');
  },
};
export const WithLabel: Story = { args: { hideLabel: false } };
export const Disabled: Story = { args: { isDisabled: true } };
