import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, screen } from 'storybook/test';
import { Button } from './actions';
import { Switch } from './fields';
import { figmaDesign } from '@/design/figma';
import { Popover } from './overlays';

const meta = {
  title: 'Components/Popover',
  component: Popover,
  parameters: { design: figmaDesign('Popover') },
  args: {
    label: 'Display preferences',
    trigger: <Button variant="secondary">Display</Button>,
    children: <Switch>Show inactive agents</Switch>,
  },
} satisfies Meta<typeof Popover>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Display' }));
    await expect(await screen.findByRole('dialog', { name: 'Display preferences' })).toBeVisible();
    await userEvent.keyboard('{Escape}');
  },
};
