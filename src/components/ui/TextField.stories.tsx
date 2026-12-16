import type { Meta, StoryObj } from '@storybook/nextjs-vite';

import { figmaDesign } from '@/design/figma';
import { TextField } from './fields';

const meta = {
  title: 'Components/TextField',
  component: TextField,
  parameters: { design: figmaDesign('TextField') },
  args: {
    label: 'Jira site',
    placeholder: 'team.atlassian.net',
    description: 'Enter the hostname of your Jira Cloud site.',
  },
} satisfies Meta<typeof TextField>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Invalid: Story = {
  args: { defaultValue: 'jira', errorMessage: 'Enter a full hostname.' },
};
export const ReadOnly: Story = { args: { defaultValue: 'team.atlassian.net', isReadOnly: true } };
