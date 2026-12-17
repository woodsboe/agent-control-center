import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { useState } from 'react';
import { fn, expect, within, userEvent } from 'storybook/test';
import { completeExample, example, referenceTime } from '@/design/example';
import { figmaDesign } from '@/design/figma';
import { exampleDeveloperTools } from '@/design/repositories';
import { collect, initialFilter, executionStates } from '@/domain/view';
import {
  AssignmentDetails as Details,
  AssignmentList,
  AssignmentRow as Assignment,
  FilterBar as Filters,
} from '@/components/patterns/assignments';
import {
  StatusIndicator as Indicator,
  AgentRun as Run,
  AttentionItem as Request,
  ActivityTimeline as Timeline,
} from '@/components/patterns/activity';
const data = example();
const [task] = collect(data);
const open = fn();
const meta = {
  title: 'Patterns/Assignment tracking',
  parameters: { design: figmaDesign('Patterns') },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;
function pattern(name: string, description: string) {
  return { design: figmaDesign(name), docs: { description: { story: description } } };
}
export const AssignmentRow: Story = {
  parameters: pattern(
    'AssignmentRow',
    'One assignment can have several independent runs. Expand it to compare their activity. The title opens the full inspector.',
  ),
  render: () => (
    <ul style={{ maxWidth: 820, listStyle: 'none', padding: 0 }}>
      <Assignment task={task} open={open} now={referenceTime} />
    </ul>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('2 agents')).toBeVisible();
    const button = canvas.getByRole('button', { name: /Expand Improve/ });
    await userEvent.click(button);
    await expect(canvas.getByText('Running keyboard navigation tests')).toBeVisible();
    await expect(canvas.getAllByRole('link')).toHaveLength(2);
    await userEvent.click(button);
    await expect(canvas.queryByText('Running keyboard navigation tests')).not.toBeInTheDocument();
  },
};
function JiraRows({ width }: { width: number }) {
  const sample = example();
  const [, staging, active, standalone, deployed, unsynced] = sample.assignments;
  for (const [item, status] of [
    [staging, 'staging'],
    [deployed, 'deployed'],
  ] as const) {
    item.jira!.status = 'Release Candidate';
    item.git = { repositories: 1, worktrees: 0 };
    item.production = { status, live: 0, total: 1, checkedAt: referenceTime };
  }
  active.jira!.status = 'I gang';
  unsynced.jira = undefined;
  sample.assignments = [staging, active, standalone, deployed, unsynced];
  return (
    <ul style={{ containerType: 'inline-size', maxWidth: width, listStyle: 'none', padding: 0 }}>
      {collect(sample).map((item) => (
        <Assignment key={item.id} task={item} open={open} now={referenceTime} />
      ))}
    </ul>
  );
}

export const JiraStatus: Story = {
  parameters: pattern(
    'JiraStatus',
    'Only Release Candidate is highlighted. Jira workflow, agent stage and production evidence are independent. Press Enter on the assignment to open its details.',
  ),
  render: () => <JiraRows width={1080} />,
  play: async ({ canvas }) => {
    const candidates = canvas.getAllByText('Jira · Release Candidate');
    await expect(candidates).toHaveLength(2);
    for (const badge of candidates) await expect(badge).toHaveAttribute('data-tone', 'accent');
    await expect(canvas.getByText('Jira · I gang')).toHaveAttribute('data-tone', 'neutral');
    await expect(canvas.getByText('Jira · Not synced')).toHaveAttribute('data-tone', 'neutral');
    await expect(canvas.getByRole('button', { name: /Standalone/ })).not.toHaveTextContent('Jira');
    await expect(canvas.getByText(/Production · Staging/)).toBeVisible();
    await expect(canvas.getByText(/Production · Deployed/)).toBeVisible();
  },
};

export const JiraStatusCompact: Story = {
  parameters: pattern(
    'JiraStatusCompact',
    'Jira status wraps with the issue metadata on narrow screens. The badge is part of the assignment button and adds no tab stop.',
  ),
  render: () => <JiraRows width={358} />,
  play: async ({ canvas }) => {
    for (const row of canvas.getAllByRole('listitem')) {
      await expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
    }
    await expect(canvas.getAllByText('Jira · Release Candidate')[0]).toBeVisible();
  },
};

export const OneAgentWithUnassignedRegistration: Story = {
  parameters: pattern(
    'OneAgentWithUnassignedRegistration',
    'The row names the linked agent. Expand it to see every run, including registrations without a conversation.',
  ),
  render: () => {
    const [linked] = data.runs;
    const items = collect({
      ...data,
      assignments: [data.assignments[0]],
      runs: [
        { id: 'unassigned', taskId: linked.taskId, stage: 'registered', updatedAt: referenceTime },
        linked,
      ],
    });
    return <AssignmentList items={items} agents={data.sessions} open={open} now={referenceTime} />;
  },
  play: async ({ canvas }) => {
    const row = within(canvas.getByRole('listitem'));
    await expect(row.getByText('Codex')).toBeVisible();
    await expect(row.getByText('Running')).toBeVisible();
    await userEvent.click(row.getByRole('button', { name: /Expand Improve/ }));
    await expect(row.getByText('Unassigned')).toBeVisible();
    await expect(row.getAllByRole('link', { name: /Open in Codex/ })).toHaveLength(1);
  },
};
export const AgentRun: Story = {
  parameters: pattern(
    'AgentRun',
    'Use a fixed checklist total only when the agent reports measurable progress.',
  ),
  render: () => <Run run={task.contributions[0]} />,
};
export const StatusIndicator: Story = {
  parameters: pattern(
    'StatusIndicator',
    'Execution states describe a session independently of the stage of its work.',
  ),
  render: () => (
    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
      {executionStates.map((state) => (
        <Indicator state={state} key={state} />
      ))}
    </div>
  ),
};
export const AttentionItem: Story = {
  parameters: pattern(
    'AttentionItem',
    'Show the question and link back to its originating conversation. Decisions stay in Codex.',
  ),
  render: () => (
    <div style={{ maxWidth: 320 }}>
      {data.attention.map((item) => (
        <Request key={item.id} {...{ data, item, open }} />
      ))}
    </div>
  ),
};
export const ActivityTimeline: Story = {
  parameters: pattern(
    'ActivityTimeline',
    'List recent events newest first. Relative times expose their full date on hover.',
  ),
  render: () => <Timeline events={data.events} now={referenceTime} {...{ data, open }} />,
};
export const FilterBar: Story = {
  parameters: pattern(
    'FilterBar',
    'Combine search, stage, source, agent and execution filters. Sort by date or title.',
  ),
  render: function Preview() {
    const [value, set] = useState(initialFilter);
    return <Filters agents={data.sessions} value={value} onChange={set} />;
  },
};
export const AssignmentDetails: Story = {
  parameters: pattern(
    'AssignmentDetails',
    'Inspect runs and history or mark the whole assignment complete. Escape dismisses the confirmation first, then the drawer.',
  ),
  render: function Preview() {
    const [visible, set] = useState(false);
    const [preview, setPreview] = useState(data);
    return (
      <>
        <button onClick={() => set(true)}>Inspect assignment</button>
        {visible && (
          <Details
            developerTools={exampleDeveloperTools()}
            data={preview}
            task={collect(preview)[0]}
            now={referenceTime}
            completeAssignment={async (id) => setPreview(completeExample(preview, id))}
            close={() => set(false)}
          />
        )}
      </>
    );
  },
};
