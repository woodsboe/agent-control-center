import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, screen } from 'storybook/test';
import { Copy, Ellipsis, ExternalLink } from 'lucide-react';
import { IconButton } from './actions';
import { figmaDesign } from '@/design/figma';
import { Menu } from './overlays';

const meta = {
  title: 'Components/Menu',
  component: Menu,
  parameters: { design: figmaDesign('Menu') },
  args: {
    label: 'Assignment actions',
    onAction: fn(),
    trigger: (
      <IconButton aria-label="Assignment actions">
        <Ellipsis size={16} />
      </IconButton>
    ),
    items: [
      { id: 'open', label: 'Open conversation', icon: <ExternalLink size={14} /> },
      { id: 'copy', label: 'Copy link', icon: <Copy size={14} /> },
    ],
  },
} satisfies Meta<typeof Menu>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Assignment actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Copy link' }));
    await expect(args.onAction).toHaveBeenCalledWith('copy');
  },
};
