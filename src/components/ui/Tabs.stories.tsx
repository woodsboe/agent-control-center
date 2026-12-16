import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect } from 'storybook/test';
import { figmaDesign } from '@/design/figma';
import { Tabs } from './data';

const meta = {
  title: 'Components/Tabs',
  component: Tabs,
  parameters: { design: figmaDesign('Tabs') },
  args: {
    label: 'Assignment details',
    items: [
      { id: 'overview', label: 'Overview', content: 'Two agents running' },
      { id: 'history', label: 'History', content: 'Validation started' },
      { id: 'files', label: 'Files', content: 'No files yet', isDisabled: true },
    ],
  },
} satisfies Meta<typeof Tabs>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    await userEvent.keyboard('{ArrowRight}');
    await expect(canvas.getByRole('tab', { name: 'History' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(canvas.getByRole('tabpanel')).toHaveTextContent('Validation started');
  },
};
