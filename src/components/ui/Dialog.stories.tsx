import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, screen, waitFor } from 'storybook/test';
import { useState } from 'react';
import { Button } from './actions';
import { figmaDesign } from '@/design/figma';
import { Dialog } from './overlays';

const meta = {
  title: 'Components/Dialog',
  component: Dialog,
  parameters: { design: figmaDesign('Dialog') },
  args: {
    isOpen: false,
    onOpenChange: fn(),
    title: 'Assignment details',
    children: 'Two agents are validating the latest changes.',
  },
  render: function Example(args) {
    const [isOpen, setOpen] = useState(args.isOpen);
    return (
      <>
        <Button onPress={() => setOpen(true)}>View details</Button>
        <Dialog
          {...args}
          isOpen={isOpen}
          onOpenChange={(open) => {
            setOpen(open);
            args.onOpenChange(open);
          }}
        />
      </>
    );
  },
  argTypes: { isOpen: { control: false }, onOpenChange: { control: false } },
} satisfies Meta<typeof Dialog>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvas, userEvent }) => {
    const trigger = canvas.getByRole('button', { name: 'View details' });
    await userEvent.click(trigger);
    await expect(await screen.findByRole('dialog', { name: 'Assignment details' })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(trigger).toHaveFocus());
  },
};
export const Drawer: Story = { args: { size: 'drawer' } };
