import type { Meta, StoryObj } from '@storybook/nextjs-vite';

import { figmaDesign } from '@/design/figma';
import { Skeleton } from './feedback';

const meta = {
  title: 'Components/Skeleton',
  component: Skeleton,
  parameters: { design: figmaDesign('Skeleton') },
  args: { width: '60%' },
} satisfies Meta<typeof Skeleton>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const LoadingRow: Story = {
  render: () => (
    <div
      role="status"
      aria-label="Loading assignment"
      aria-busy="true"
      style={{ display: 'grid', gap: 'var(--spacing-xs)' }}
    >
      <Skeleton width="48%" />
      <Skeleton height={12} />
      <Skeleton width="72%" height={12} />
    </div>
  ),
};
