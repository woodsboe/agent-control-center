import type { Meta, StoryObj } from '@storybook/nextjs-vite';

import { figmaDesign } from '@/design/figma';
import { Badge } from './feedback';

const meta = {
  title: 'Components/Badge',
  component: Badge,
  parameters: { design: figmaDesign('Badge') },
  args: { children: 'Idle', dot: true },
} satisfies Meta<typeof Badge>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Neutral: Story = {};
export const Running: Story = { args: { tone: 'success', children: 'Running' } };
export const Blocked: Story = { args: { tone: 'warning', children: 'Blocked' } };
export const Review: Story = { args: { tone: 'info', children: 'In review' } };
export const Failed: Story = { args: { tone: 'danger', children: 'Failed' } };
export const Accent: Story = { args: { tone: 'accent', children: 'Jira', dot: false } };
