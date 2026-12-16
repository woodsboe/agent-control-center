import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { within, expect, userEvent } from 'storybook/test';
import { useGlobals } from 'storybook/preview-api';
import { Workspace, Loading } from '@/components/patterns/workspace';
import { example, referenceTime } from '@/design/example';
import { figmaDesign } from '@/design/figma';
const data = example();
const meta = {
  title: 'Screens/Workspace',
  component: Workspace,
  parameters: { layout: 'fullscreen', design: figmaDesign('Dashboard') },
  args: { data, now: referenceTime, connected: true, dark: false, toggleTheme: () => {} },
  render: function Preview(args) {
    const [{ theme }, set] = useGlobals();
    return (
      <Workspace
        {...args}
        dark={theme === 'dark'}
        toggleTheme={() => set({ theme: theme === 'dark' ? 'light' : 'dark' })}
      />
    );
  },
} satisfies Meta<typeof Workspace>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Dashboard: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const search = canvas.getByRole('searchbox');
    await userEvent.type(search, 'MON-142');
    await expect(
      canvas.queryByRole('button', { name: /VER-204.*Migrate price summary/ }),
    ).not.toBeInTheDocument();
    await userEvent.clear(search);
    const trigger = canvas.getByRole('button', {
      name: /MON-142.*Improve product variation picker/,
    });
    await userEvent.click(trigger);
    const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', {
      name: 'Assignment details',
    });
    await userEvent.click(within(dialog).getByRole('tab', { name: 'History' }));
    await expect(within(dialog).getByText('Updated the picker controls')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect(trigger).toHaveFocus();
  },
};
export const Dark: Story = {
  globals: { theme: 'dark' },
  parameters: { design: figmaDesign('Overview · Dark') },
};
export const Assignments: Story = { args: { initialView: 'Assignments' } };
export const Agents: Story = { args: { initialView: 'Agents' } };
export const NeedsAttention: Story = { args: { initialView: 'Needs attention' } };
export const Activity: Story = { args: { initialView: 'Activity' } };
export const Settings: Story = { args: { initialView: 'Settings' } };
export const Disconnected: Story = {
  args: {
    connected: false,
    data: { ...data, jira: { ...data.jira, error: 'Jira is unavailable. Showing cached issues.' } },
  },
  parameters: { design: figmaDesign('Workspace · error') },
};
export const Empty: Story = {
  args: {
    data: {
      ...data,
      assignments: [],
      attention: [],
      sessions: [],
      runs: [],
      deliverables: [],
      events: [],
      tracking: { ...data.tracking, mcpInstalled: false, hooksInstalled: false },
    },
  },
  parameters: { design: figmaDesign('Workspace · empty') },
};
export const Connecting: Story = {
  render: () => <Loading />,
  parameters: { design: figmaDesign('Workspace · loading') },
};
export const Mobile: Story = {
  globals: { viewport: { value: 'mobile1' } },
  parameters: { design: figmaDesign('Mobile') },
};
