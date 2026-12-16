import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { RefreshCw } from 'lucide-react';
import { figmaDesign } from '@/design/figma';
import { IconButton } from './actions';

const meta = {
  title: 'Components/IconButton',
  component: IconButton,
  parameters: { design: figmaDesign('IconButton') },
  args: { 'aria-label': 'Refresh issues', children: <RefreshCw size={15} /> },
} satisfies Meta<typeof IconButton>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const WithTooltip: Story = {
  args: { tooltip: 'Refresh linked Jira issues', variant: 'secondary' },
};
export const Disabled: Story = { args: { isDisabled: true, size: 'sm' } };
