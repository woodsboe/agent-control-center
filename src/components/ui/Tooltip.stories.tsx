import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, screen } from 'storybook/test';
import { Button } from './actions';
import { figmaDesign } from '@/design/figma';
import { Tooltip } from './actions';

const meta = {
  title: 'Components/Tooltip',
  component: Tooltip,
  parameters: { design: figmaDesign('Tooltip') },
  args: {
    content: 'Refreshed 2 minutes ago',
    children: <Button variant="secondary">Jira status</Button>,
  },
} satisfies Meta<typeof Tooltip>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Keyboard: Story = {
  play: async ({ userEvent }) => {
    await userEvent.tab();
    await expect(await screen.findByRole('tooltip')).toHaveTextContent('Refreshed 2 minutes ago');
    await userEvent.keyboard('{Escape}');
  },
};
