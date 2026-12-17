'use client';
import {
  ArrowDownWideNarrow,
  Bot,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  ListTodo,
  SlidersHorizontal,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  Badge,
  Button,
  Checkbox,
  IconButton,
  SearchField,
  Select,
  Dialog,
  type DialogProps,
  EmptyState,
  Popover,
  Menu,
  Tabs,
} from '@/components/ui';
import { stages, type AgentSession, type Snapshot } from '@/domain/types';
import {
  label,
  executionStates,
  sessionLabel,
  initialFilter,
  filterWork,
  isReleaseCandidate,
  type Work,
  type Filters,
} from '@/domain/view';
import { ActivityTimeline, AgentRun, AttentionQueue, StatusIndicator, TimeAgo } from './activity';
import { AssignmentCompletion, type CompleteAssignment } from './assignment-completion';
import { StartInCodex } from './start-in-codex';
import { repositoryCount } from '@/domain/repositories';
import type { DeveloperToolsProps } from './developer-tools';
import { Repositories } from './repositories';
import { productionLabel } from './production-status';
import s from './patterns.module.css';

type FilterProps = {
  value: Filters;
  onChange: (f: Filters) => void;
  agents: AgentSession[];
  resultCount: number;
};
export function FilterBar({ value, onChange, agents, resultCount }: FilterProps) {
  const change =
    <K extends keyof Filters>(key: K) =>
    (v: Filters[K]) =>
      onChange({ ...value, [key]: v });
  const choices = (all: string, values: readonly string[]) => [
    { id: 'all', label: all },
    ...values.map((id) => ({ id, label: label(id) })),
  ];
  const active = value.state !== 'all' || value.source !== 'all';
  return (
    <div className={s.filters}>
      <SearchField label="Search assignments" value={value.query} onChange={change('query')} />
      <Select
        label="Stage"
        options={choices('All stages', stages)}
        value={value.stage}
        onChange={change('stage')}
      />
      <Select
        label="Agent"
        options={[
          { id: 'all', label: 'All agents' },
          ...agents.map((a) => ({ id: a.id, label: sessionLabel(a) })),
        ]}
        value={value.agent}
        onChange={change('agent')}
      />
      <Popover
        label="More filters"
        trigger={
          <IconButton
            variant="secondary"
            aria-label="More filters"
            className={active ? s.highlight : ''}
          >
            <SlidersHorizontal size={15} />
          </IconButton>
        }
      >
        <div className={s.filterPanel}>
          <Select
            label="Execution state"
            hideLabel={false}
            options={choices('All states', executionStates)}
            value={value.state}
            onChange={change('state')}
          />
          <Select
            label="Source"
            hideLabel={false}
            options={choices('All sources', ['jira', 'standalone'])}
            value={value.source}
            onChange={change('source')}
          />
          <Button variant="secondary" onPress={() => onChange(initialFilter)}>
            Reset filters
          </Button>
        </div>
      </Popover>
      <Menu
        label="Sort by"
        trigger={
          <IconButton aria-label="Sort assignments" variant="secondary">
            <ArrowDownWideNarrow size={16} />
          </IconButton>
        }
        items={[
          { id: 'recent', label: 'Newest first' },
          { id: 'oldest', label: 'Oldest first' },
          { id: 'title', label: 'Title A–Z' },
        ].map((i) => ({ ...i, label: (i.id === value.sort ? '✓ ' : '') + i.label }))}
        onAction={change('sort')}
      />
      <div className={s.releaseFilter}>
        <Checkbox isSelected={value.awaitingProduction} onChange={change('awaitingProduction')}>
          Release candidates awaiting production
        </Checkbox>
        <span role="status">
          {value.awaitingProduction && (resultCount === 1 ? '1 match' : resultCount + ' matches')}
        </span>
      </div>
    </div>
  );
}
export function AssignmentRow({
  task,
  now,
  open,
  defaultExpanded = false,
}: {
  task: Work;
  now: number;
  open: (id: string) => void;
  defaultExpanded?: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const { contributions: runs, primaryRun: main, agentCount } = task;
  const jiraKey = task.jira?.key ?? task.jiraKey;
  const jiraStatus = task.jira?.status;
  const candidate = isReleaseCandidate(task);
  const canStart =
    !task.complete &&
    task.jiraKey &&
    (!main || (runs.length === 1 && !main.sessionId && main.stage === 'registered'));
  const Chevron = expanded ? ChevronDown : ChevronRight;
  const name = agentCount > 1 ? agentCount + ' agents' : (main?.agent?.name ?? 'Unassigned');
  return (
    <li className={s.task}>
      <div className={s.gridRow}>
        {main && (
          <IconButton
            size="sm"
            aria-label={(expanded ? 'Collapse ' : 'Expand ') + task.title}
            aria-expanded={expanded}
            onPress={() => setExpanded(!expanded)}
          >
            <Chevron size={15} />
          </IconButton>
        )}
        <Button variant="plain" className={s.identity} onPress={() => open(task.id)}>
          <span>
            <code>{jiraKey ?? 'Standalone'}</code>
            <span>·</span>
            {task.project}
            {jiraKey && (
              <Badge
                className={s.jiraStatus}
                tone={candidate ? 'accent' : 'neutral'}
                dot={candidate}
              >
                Jira · {jiraStatus || 'Not synced'}
              </Badge>
            )}
            {task.git && (
              <span>
                · {repositoryCount(task.git.repositories)}
                {!!task.git.worktrees &&
                  ' · ' +
                    task.git.worktrees +
                    (task.git.worktrees === 1 ? ' worktree' : ' worktrees')}
                {task.production && ' · ' + productionLabel(task.production, now)}
              </span>
            )}
          </span>
          <strong>{task.title}</strong>
        </Button>
        {main || canStart || task.complete ? (
          <>
            <span className={s.who}>
              <Bot size={15} />
              {name}
            </span>
            <span className={s.stage}>
              {task.complete ? 'Completed' : main && label(main.stage)}
              {canStart ? (
                <StartInCodex task={task} variant="compact" />
              ) : (
                main && <StatusIndicator state={main.agent?.state ?? 'unknown'} />
              )}
            </span>
          </>
        ) : (
          <span className={s.noAgent}>
            <Bot size={15} />
            No agent runs yet
          </span>
        )}
        <TimeAgo time={task.updatedAt} now={now} />
      </div>
      {expanded && runs.map((run) => <AgentRun run={run} compact key={run.id} />)}
    </li>
  );
}
export function AssignmentList({
  items,
  agents,
  now,
  open,
  empty,
}: {
  items: Work[];
  agents: AgentSession[];
  now: number;
  open: (id: string) => void;
  empty?: React.ReactNode;
}) {
  const [filters, setFilters] = useState(initialFilter);
  const result = filterWork(items, filters, now);
  return (
    <div className={s.list}>
      <FilterBar
        value={filters}
        onChange={setFilters}
        agents={agents}
        resultCount={result.length}
      />
      {result.length ? (
        <div className={s.table}>
          <div className={s.gridRow} aria-hidden="true">
            <span />
            <span>Assignment</span>
            <span>Agent</span>
            <span>Stage / Status</span>
            <span>Latest</span>
          </div>
          <ul>
            {result.map((task, i) => (
              <AssignmentRow
                key={task.id}
                defaultExpanded={i === 0 && task.agentCount > 1}
                {...{ task, now, open }}
              />
            ))}
          </ul>
        </div>
      ) : items.length ? (
        <EmptyState
          title="No matching assignments"
          icon={<ListTodo size={22} />}
          description={
            filters.awaitingProduction ? 'Unverified deployments are hidden.' : undefined
          }
        >
          <Button variant="secondary" onPress={() => setFilters(initialFilter)}>
            Clear filters
          </Button>
        </EmptyState>
      ) : (
        (empty ?? <EmptyState title="No assignments yet" />)
      )}
    </div>
  );
}

export type LoadHistory = (taskId: string, signal: AbortSignal) => Promise<Snapshot['events']>;

export function AssignmentDetails({
  data,
  developerTools,
  task,
  now,
  close,
  completeAssignment,
  restoreFocus,
  loadHistory,
}: {
  data: Snapshot;
  developerTools: DeveloperToolsProps;
  task: Work;
  now: number;
  close: () => void;
  completeAssignment: CompleteAssignment;
  restoreFocus?: DialogProps['restoreFocus'];
  loadHistory?: LoadHistory;
}) {
  const issue = task.jira,
    pending = data.attention.filter((a) => a.taskId === task.id);
  const hasLinkedSession = task.agentCount > 0;
  const links = data.deliverables.filter((d) => task.contributions.some((r) => r.id === d.runId));
  // The live feed is capped across all assignments. Use it as an invalidation
  // signal and query the selected assignment's own window of retained history.
  const recent = data.events.filter((event) => event.taskId === task.id);
  const latestId = recent[0]?.id;
  const [history, setHistory] = useState<Snapshot['events'] | null>();
  useEffect(() => {
    if (!loadHistory) return;
    const request = new AbortController();
    loadHistory(task.id, request.signal)
      .then((events) => {
        if (!request.signal.aborted) setHistory(events);
      })
      .catch(() => {
        if (!request.signal.aborted) setHistory(null);
      });
    return () => request.abort();
  }, [loadHistory, task.id, task.updatedAt, latestId]);
  const events = loadHistory ? history : recent;
  return (
    <Dialog
      size="drawer"
      isOpen
      title="Assignment details"
      restoreFocus={restoreFocus}
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <div className={s.details}>
        <div className={s.assignmentHeader}>
          <code>
            {issue?.key ?? task.jiraKey ?? 'Standalone'} / {task.project}
          </code>
          <AssignmentCompletion task={task} completeAssignment={completeAssignment} />
          {task.jiraKey && hasLinkedSession && (
            <StartInCodex key={task.id} task={task} variant="menu" />
          )}
        </div>
        <h2>{task.title}</h2>
        {issue && (
          <div className={s.jira}>
            <a href={issue.url} target="_blank" rel="noreferrer">
              Jira · {issue.status} <ExternalLink size={12} />
            </a>
            <span>
              {issue.priority} priority · {issue.assignee ?? 'Unassigned'}
            </span>
            <span>
              Synced <TimeAgo time={issue.updatedAt} now={now} />
            </span>
          </div>
        )}
        {task.jiraKey && !hasLinkedSession && <StartInCodex key={task.id} task={task} />}
        <Tabs
          label="Assignment information"
          items={[
            {
              id: 'overview',
              label: 'Overview',
              content: (
                <div className={s.stack}>
                  {!!pending.length && <AttentionQueue data={data} items={pending} />}
                  {!task.contributions.length && (
                    <EmptyState
                      title="No agent runs yet"
                      icon={<Bot size={20} />}
                      description={
                        task.jiraKey &&
                        'The conversation appears here when Codex registers this assignment.'
                      }
                    />
                  )}
                  {task.contributions.map((run) => (
                    <AgentRun run={run} key={run.id} />
                  ))}
                  {!!links.length && (
                    <>
                      <h3>Deliverables</h3>
                      {links.map((d) => (
                        <a key={d.id} href={d.url} target="_blank" rel="noreferrer">
                          {d.title} <ExternalLink size={13} />
                        </a>
                      ))}
                    </>
                  )}
                </div>
              ),
            },
            {
              id: 'git',
              label: 'Git & deployments',
              content: (
                <Repositories
                  key={task.id}
                  task={task}
                  now={now}
                  client={developerTools.client}
                  preference={developerTools.preference}
                />
              ),
            },
            {
              id: 'history',
              label: 'History',
              content:
                events === undefined ? (
                  <p role="status">Loading assignment history…</p>
                ) : events === null ? (
                  <p role="alert">History unavailable. Reopen this assignment to retry.</p>
                ) : (
                  <ActivityTimeline events={events} data={data} now={now} />
                ),
            },
          ]}
        />
      </div>
    </Dialog>
  );
}
