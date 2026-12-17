import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { useState } from 'react';
import { fn, expect, screen, within, userEvent } from 'storybook/test';
import { completeExample, example, referenceTime } from '@/design/example';
import { figmaDesign } from '@/design/figma';
import { exampleDeveloperTools } from '@/design/repositories';
import { codexDraft } from '@/domain/codex-draft';
import { collect, filterWork, initialFilter, executionStates } from '@/domain/view';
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
function jiraAssignments() {
  const sample = example();
  const [, staging, active, standalone, deployed, unsynced] = sample.assignments;
  for (const [item, status] of [
    [staging, 'staging'],
    [deployed, 'deployed'],
  ] as const) {
    item.jira!.status = 'Release Candidate';
    item.git = { repositories: 1, worktrees: 0 };
    item.production = {
      status,
      live: 0,
      total: 1,
      ...(status === 'staging'
        ? { outstandingCheckedAt: referenceTime }
        : { checkedAt: referenceTime }),
    };
  }
  active.jira!.status = 'I gang';
  unsynced.jira = undefined;
  return collect({ ...sample, assignments: [staging, active, standalone, deployed, unsynced] });
}
function JiraRows({ width }: { width: number }) {
  return (
    <ul style={{ containerType: 'inline-size', maxWidth: width, listStyle: 'none', padding: 0 }}>
      {jiraAssignments().map((item) => (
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
    return (
      <Filters
        agents={data.sessions}
        value={value}
        onChange={set}
        resultCount={filterWork(jiraAssignments(), value, referenceTime).length}
      />
    );
  },
};

function ReleaseList({ compact = false, deployedOnly = false }) {
  const items = jiraAssignments().filter((item) =>
    deployedOnly ? item.production?.status === 'deployed' : !!item.jira,
  );
  return (
    <div style={{ maxWidth: compact ? 358 : 1032 }}>
      <AssignmentList items={items} agents={data.sessions} now={referenceTime} open={open} />
    </div>
  );
}
const filterName = 'Release candidates awaiting production';
export const ReleaseFilter: Story = {
  parameters: pattern(
    'ReleaseFilter',
    'Use the checkbox below the search and sorting controls to narrow the current list. It starts unchecked.',
  ),
  render: () => <ReleaseList />,
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('checkbox', { name: filterName })).not.toBeChecked();
    await expect(canvas.getAllByRole('listitem')).toHaveLength(3);
  },
};
export const AwaitingProduction: Story = {
  parameters: pattern(
    'AwaitingProduction',
    'Press Space to filter for Jira Release Candidates with a recent check confirming at least one outstanding deployment. Deployed and live services do not qualify.',
  ),
  render: () => <ReleaseList />,
  play: async ({ canvas }) => {
    const filter = canvas.getByRole('checkbox', { name: filterName });
    filter.focus();
    await userEvent.keyboard(' ');
    await expect(filter).toBeChecked();
    await expect(canvas.getByText('1 match')).toBeVisible();
    await expect(canvas.getByText(/Production · Staging/)).toBeVisible();
    await expect(canvas.queryByText(/Production · Deployed/)).not.toBeInTheDocument();
  },
};
export const AwaitingProductionCompact: Story = {
  parameters: pattern(
    'AwaitingProductionCompact',
    'The filter and result count stay readable in a narrow assignment list.',
  ),
  render: () => <ReleaseList compact />,
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByText(filterName));
    await expect(canvas.getByText('1 match')).toBeVisible();
    const list = canvas.getByRole('list');
    await expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth);
  },
};
export const NoPendingReleases: Story = {
  parameters: pattern(
    'NoPendingReleases',
    'No matches means there is no verified outstanding deployment in the current selection. Clear filters restores the list.',
  ),
  render: () => <ReleaseList deployedOnly />,
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByText(filterName));
    await expect(canvas.getByText('0 matches')).toBeVisible();
    await expect(canvas.getByText('Unverified deployments are hidden.')).toBeVisible();
    await expect(canvas.getByRole('button', { name: 'Clear filters' })).toBeVisible();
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

export const LinkedConversation: Story = {
  ...AssignmentDetails,
  parameters: pattern(
    'LinkedConversation',
    'Each linked session keeps its own Open in Codex link. The header menu offers a new draft for the same assignment.',
  ),
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Inspect assignment' }));
    const details = within(await screen.findByRole('dialog', { name: 'Assignment details' }));
    await expect(details.getByRole('button', { name: 'Codex actions' })).toBeVisible();
    await expect(details.getAllByRole('link', { name: /Open in Codex/ })).toHaveLength(2);
    await expect(details.queryByText('Copy prompt')).not.toBeInTheDocument();
    await expect(details.queryByText(/Opens a draft/)).not.toBeInTheDocument();
  },
};

export const CodexActionsMenu: Story = {
  ...AssignmentDetails,
  parameters: {
    design: [
      { ...figmaDesign('CodexActionsMenu'), name: 'Menu' },
      { ...figmaDesign('CodexPromptCopied'), name: 'Prompt copied' },
      { ...figmaDesign('CodexManualCopy'), name: 'Manual copy' },
    ],
  },
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Inspect assignment' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Codex actions' }));
    const menu = within(await screen.findByRole('menu', { name: 'Codex actions' }));
    await expect(menu.getByRole('menuitem', { name: 'Start in Codex' })).toHaveAttribute(
      'href',
      codexDraft(task)!.href,
    );
    await expect(menu.getByRole('menuitem', { name: 'Copy prompt' })).toBeVisible();
  },
};
