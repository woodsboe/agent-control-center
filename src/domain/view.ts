import { assignmentProject } from './projects';
import { remoteStaleMs } from './remote';
import type { AgentSession, Assignment, Run, Snapshot, Execution } from './types';
export type Contribution = Run & { agent?: AgentSession };
export interface Work extends Assignment {
  contributions: Contribution[];
  agentCount: number;
  primaryRun?: Contribution;
  complete: boolean;
}
export const label = (s: string) => s[0].toUpperCase() + s.slice(1).replaceAll('_', ' ');
export function collect(data: Snapshot): Work[] {
  const sessions = new Map(data.sessions.map((s) => [s.id, s]));
  const groups = new Map<string, Contribution[]>();
  for (const run of data.runs) {
    const group = groups.get(run.taskId) ?? [];
    group.push({ ...run, agent: run.sessionId ? sessions.get(run.sessionId) : undefined });
    groups.set(run.taskId, group);
  }
  return data.assignments.map((task) => {
    const contributions = groups.get(task.id) ?? [];
    const linked = contributions.filter((run) => run.agent);
    const candidates = linked.length ? linked : contributions;
    return {
      ...task,
      title: task.jira?.summary || task.title,
      project: assignmentProject(task, data.projectSettings),
      contributions,
      agentCount: new Set(linked.map((run) => run.sessionId)).size,
      primaryRun: candidates.find((run) => run.stage !== 'completed') ?? candidates[0],
      complete: contributions.length
        ? contributions.every((r) => r.stage === 'completed')
        : task.completedAt != null,
    };
  });
}
export function elapsed(time: number, now: number) {
  const d = Math.max(0, now - time);
  if (d < 60000) return 'now';
  if (d < 3600000) return Math.floor(d / 60000) + 'm';
  if (d < 86400000) return Math.floor(d / 3600000) + 'h';
  return Math.floor(d / 86400000) + 'd';
}
export const executionStates: Execution[] = [
  'running',
  'idle',
  'waiting',
  'interrupted',
  'failed',
  'stale',
  'ended',
  'unknown',
];
export const initialFilter = {
  query: '',
  awaitingProduction: false,
  stage: 'all',
  state: 'all',
  agent: 'all',
  source: 'all',
  sort: 'recent',
};
export type Filters = typeof initialFilter;
export function isReleaseCandidate(task: Assignment) {
  return task.jira?.status === 'Release Candidate';
}

function awaitingProduction(task: Assignment, now: number) {
  // The live feed may disconnect while the assignment list remains open.
  const checkedAt = task.production?.outstandingCheckedAt;
  return (
    isReleaseCandidate(task) &&
    checkedAt !== undefined &&
    checkedAt <= now &&
    now - checkedAt < remoteStaleMs
  );
}

export function filterWork(items: Work[], f: Filters, now = Date.now()) {
  const filtersRuns = f.agent !== 'all' || f.state !== 'all';
  return items
    .filter(
      (t) =>
        (!f.awaitingProduction || awaitingProduction(t, now)) &&
        (f.source === 'all' || (f.source === 'jira') === !!t.jiraKey) &&
        [
          t.title,
          t.jiraKey,
          t.project,
          ...t.contributions.map((r) => r.agent?.name),
          t.jira?.key,
          t.jira?.status,
        ]
          .join(' ')
          .toLowerCase()
          .includes(f.query.trim().toLowerCase()) &&
        ((!filtersRuns && (f.stage === 'all' || (f.stage === 'completed' && t.complete))) ||
          t.contributions.some(
            (r) =>
              (f.stage === 'all' || r.stage === f.stage) &&
              (f.agent === 'all' || r.sessionId === f.agent) &&
              (f.state === 'all' || (r.agent?.state ?? 'unknown') === f.state),
          )),
    )
    .sort((a, b) =>
      f.sort === 'title'
        ? a.title.localeCompare(b.title)
        : f.sort === 'oldest'
          ? a.updatedAt - b.updatedAt
          : b.updatedAt - a.updatedAt,
    );
}
export function sessionLabel(session: AgentSession) {
  return session.name + ' · ' + session.id.slice(-6);
}
