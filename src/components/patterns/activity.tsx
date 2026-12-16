'use client';
import { Activity, ArrowUpRight, Bot, CircleAlert, CircleCheck, Inbox } from 'lucide-react';
import { Badge, Button, EmptyState, ProgressBar, type BadgeTone } from '@/components/ui';
import type {
  AgentSession,
  Execution,
  ActivityEvent,
  AttentionItem as Attention,
  Snapshot,
} from '@/domain/types';
import { elapsed, label, type Contribution } from '@/domain/view';
import s from './patterns.module.css';

export function StatusIndicator({ state }: { state: Execution }) {
  const tones: Partial<Record<Execution, BadgeTone>> = {
    running: 'success',
    waiting: 'warning',
    interrupted: 'warning',
    failed: 'danger',
  };
  return (
    <Badge tone={tones[state]} dot>
      {label(state)}
    </Badge>
  );
}
export function Handoff({
  session,
  compact = false,
}: {
  session?: AgentSession;
  compact?: boolean;
}) {
  if (!session) return <span className={s.muted}>No linked conversation</span>;
  return (
    <a
      className={s.handoff}
      aria-label={'Open in Codex · ' + session.id}
      href={'codex://threads/' + encodeURIComponent(session.threadId)}
    >
      {!compact && 'Open in Codex'}
      <ArrowUpRight size={15} />
    </a>
  );
}
export function AgentRun({ run, compact = false }: { run: Contribution; compact?: boolean }) {
  const { agent, checklist, summary, activity, nextStep, stage } = run;
  return (
    <div className={compact ? s.inlineRun : s.run}>
      <div className={s.runHead}>
        <Bot size={16} />
        <strong>{agent?.name ?? 'Unassigned'}</strong>
        {compact ? (
          <span className={s.action}>{activity || summary || label(stage)}</span>
        ) : (
          <code>{agent?.id.slice(-6)}</code>
        )}
        <StatusIndicator state={agent?.state ?? 'unknown'} />
        {compact && agent && <Handoff session={agent} compact />}
      </div>
      {!compact && (
        <>
          <div>
            <strong>{label(stage)}</strong>
            {activity && <p>{activity}</p>}
          </div>
          {summary && <p>{summary}</p>}
          {checklist && (
            <div>
              {checklist.completed} of {checklist.total} milestones
              <ProgressBar
                label="Milestones"
                value={checklist.completed}
                maxValue={checklist.total}
              />
            </div>
          )}
          {nextStep && <p>Next · {nextStep}</p>}
          <Handoff session={agent} />
        </>
      )}
    </div>
  );
}
export function AttentionItem({
  item,
  data,
  open,
}: {
  item: Attention;
  data: Snapshot;
  open?: (id: string) => void;
}) {
  const task = data.assignments.find((t) => t.id === item.taskId);
  const session = data.sessions.find((a) => a.id === item.sessionId);
  const review = item.kind === 'review';
  const Icon = review ? CircleCheck : CircleAlert;
  return (
    <article className={s.attention}>
      <div className={s.between}>
        <span className={review ? s.review : s.waiting}>
          <Icon size={16} />
          {
            {
              review: 'Ready for review',
              permission: 'Permission requested',
              blocker: 'Blocked',
              question: 'Waiting for input',
            }[item.kind]
          }
        </span>
        {task && open && (
          <Button variant="ghost" size="sm" onPress={() => open(task.id)}>
            <code>{task.jiraKey ?? 'Standalone'}</code>
          </Button>
        )}
      </div>
      <strong>{item.message}</strong>
      <Handoff session={session} />
    </article>
  );
}
export function AttentionQueue({
  data,
  items,
  open,
}: {
  data: Snapshot;
  items: Attention[];
  open?: (id: string) => void;
}) {
  return items.length ? (
    <div>
      {items.map((item) => (
        <AttentionItem key={item.id} {...{ data, item, open }} />
      ))}
    </div>
  ) : (
    <EmptyState
      title="All caught up"
      icon={<Inbox size={20} />}
      description="Questions and review requests will appear here."
    />
  );
}
export function TimeAgo({ time, now }: { time: number; now: number }) {
  const full = new Date(time).toLocaleString('en-GB');
  return (
    <time dateTime={new Date(time).toISOString()} title={full} aria-label={full} className={s.time}>
      {elapsed(time, now)}
    </time>
  );
}
export function ActivityTimeline({
  events,
  now,
  data,
  open,
}: {
  events: ActivityEvent[];
  now: number;
  data: Snapshot;
  open?: (id: string) => void;
}) {
  if (!events.length) return <EmptyState title="No activity yet" icon={<Activity size={18} />} />;
  return (
    <ol className={s.timeline}>
      {events.map((ev) => {
        const task = data.assignments.find((t) => t.id === ev.taskId);
        const session = data.sessions.find((a) => a.id === ev.sessionId);
        return (
          <li key={ev.id}>
            <Activity size={16} />
            <div>
              {ev.message}
              {task && open ? (
                <Button variant="plain" onPress={() => open(task.id)}>
                  {task.jiraKey ?? task.title}
                </Button>
              ) : (
                <code>{session?.name ?? task?.jiraKey ?? 'Tracker'}</code>
              )}
            </div>
            <TimeAgo time={ev.createdAt} now={now} />
          </li>
        );
      })}
    </ol>
  );
}
