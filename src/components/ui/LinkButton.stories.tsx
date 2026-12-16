import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect } from 'storybook/test';
import { ArrowUpRight } from 'lucide-react';
import { figmaDesign } from '@/design/figma';
import { LinkButton } from './actions';

const meta = {
  title: 'Components/LinkButton',
  component: LinkButton,
  parameters: { design: figmaDesign('LinkButton') },
  args: {
    href: '#assignment',
    children: (
      <>
        View assignment <ArrowUpRight aria-hidden size={15} />
      </>
    ),
  },
} satisfies Meta<typeof LinkButton>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Primary: Story = {
  play: async ({ canvas, userEvent }) => {
    const link = canvas.getByRole('link', { name: 'View assignment' });
    await expect(link).toHaveAttribute('href', '#assignment');
    await userEvent.tab();
    await expect(link).toHaveFocus();
  },
};
export const Compact: Story = {
  args: { size: 'sm', variant: 'secondary' },
  parameters: { design: figmaDesign('LinkButtonCompact') },
};
