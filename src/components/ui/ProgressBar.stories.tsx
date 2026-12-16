import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect } from 'storybook/test';
import { figmaDesign } from '@/design/figma';
import { ProgressBar } from './feedback';

const meta = {
  title: 'Components/ProgressBar',
  component: ProgressBar,
  parameters: { design: figmaDesign('ProgressBar') },
  args: { label: 'Validation checklist', value: 3, maxValue: 5, showValue: true },
} satisfies Meta<typeof ProgressBar>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Checklist: Story = {
  play: async ({ canvas }) => {
    const bar = canvas.getByRole('progressbar', { name: 'Validation checklist' });
    await expect(bar).toHaveAttribute('aria-valuenow', '3');
    await expect(bar).toHaveAttribute('aria-valuemax', '5');
    await expect(bar).toHaveTextContent('60%');
  },
};
export const Complete: Story = { args: { value: 5 } };
export const Indeterminate: Story = { args: { label: 'Loading issue details', value: undefined } };
