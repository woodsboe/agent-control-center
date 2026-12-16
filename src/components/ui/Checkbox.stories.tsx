import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect } from 'storybook/test';
import { figmaDesign } from '@/design/figma';
import { Checkbox } from './fields';

const meta = {
  title: 'Components/Checkbox',
  component: Checkbox,
  parameters: { design: figmaDesign('Checkbox') },
  args: { children: 'Include ended sessions' },
} satisfies Meta<typeof Checkbox>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvas, userEvent }) => {
    const checkbox = canvas.getByRole('checkbox', { name: 'Include ended sessions' });
    await userEvent.click(checkbox);
    await expect(checkbox).toBeChecked();
  },
};
export const Selected: Story = { args: { defaultSelected: true } };
export const Mixed: Story = { args: { children: 'All projects', isIndeterminate: true } };
export const Disabled: Story = { args: { isDisabled: true } };
