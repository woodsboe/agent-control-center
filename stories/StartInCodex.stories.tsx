import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect } from 'storybook/test';
import { StartInCodex } from '@/components/patterns/start-in-codex';
import { example } from '@/design/example';
import { figmaDesign } from '@/design/figma';

const task = example().assignments[0];
const meta = {
  title: 'Patterns/Start in Codex',
  component: StartInCodex,
  args: { task },
  parameters: {
    design: figmaDesign('StartInCodex'),
    docs: {
      description: {
        component:
          'Open a draft for a Jira assignment. The desktop app lets the user choose a project and review the prompt before sending. Copy prompt offers a fallback when a browser blocks app links.',
      },
    },
  },
} satisfies Meta<typeof StartInCodex>;
export default meta;
type Story = StoryObj<typeof meta>;

export const IssueDetails: Story = {
  parameters: { design: figmaDesign('StartInCodexDraft') },
  play: async ({ canvas }) => {
    const link = canvas.getByRole('link', { name: /Start in Codex · MON-142/ });
    const prompt = new URL(link.getAttribute('href')!).searchParams.get('prompt');
    await expect(prompt).toContain(task.jira!.summary);
    await expect(prompt).toContain(task.jira!.url);
    await expect(canvas.getByRole('button', { name: 'Copy prompt' })).toBeVisible();
  },
};
export const AssignmentRow: Story = {
  args: { compact: true },
  parameters: { design: figmaDesign('LinkButtonCompact') },
};
export const KeyOnly: Story = { args: { task: { ...task, jira: undefined } } };
