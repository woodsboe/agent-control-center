import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { SearchX } from 'lucide-react';
import { Button } from './actions';
import { figmaDesign } from '@/design/figma';
import { EmptyState } from './feedback';

const meta = {
  title: 'Components/EmptyState',
  component: EmptyState,
  parameters: { design: figmaDesign('EmptyState') },
  args: {
    title: 'No assignments found',
    description: 'Try a different search or clear the current filters.',
    icon: <SearchX size={24} />,
  },
} satisfies Meta<typeof EmptyState>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const WithAction: Story = {
  args: { children: <Button variant="secondary">Clear filters</Button> },
};
