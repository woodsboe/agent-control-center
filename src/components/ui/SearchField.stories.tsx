import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect } from 'storybook/test';
import { figmaDesign } from '@/design/figma';
import { SearchField } from './fields';

const meta = {
  title: 'Components/SearchField',
  component: SearchField,
  parameters: { design: figmaDesign('SearchField') },
  args: { label: 'Search assignments' },
} satisfies Meta<typeof SearchField>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvas, userEvent }) => {
    const input = canvas.getByRole('searchbox', { name: 'Search assignments' });
    await userEvent.type(input, 'APP-42');
    await expect(input).toHaveValue('APP-42');
    await userEvent.keyboard('{Escape}');
    await expect(input).toHaveValue('');
    await expect(input).toHaveFocus();
  },
};
export const Populated: Story = { args: { defaultValue: 'APP-42', hideLabel: false } };
export const Disabled: Story = { args: { isDisabled: true } };
