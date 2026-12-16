import type { Workspace } from '@/domain/workspace';
import type { Execution, Stage } from '@/domain/types';
const cases = [
  [
    'MON-142',
    'Improve product variation picker',
    'Montana',
    'Implementing',
    'Running',
    '2 agents',
    'now',
  ],
  ['VER-218', 'Review checkout validation', 'Verdo', 'Reviewing', 'Review', 'Codex', '3m'],
  ['MON-157', 'Update dealer locator filters', 'Montana', 'Planning', 'Waiting', 'Codex', '8m'],
  [
    'Standalone',
    'Audit component accessibility',
    'Personal',
    'Validating',
    'Running',
    'Codex',
    '12m',
  ],
  ['VER-204', 'Migrate price summary', 'Verdo', 'Implementing', 'Idle', 'Codex', '18m'],
  [
    'MON-163',
    'Investigate missing translations',
    'Montana',
    'Investigating',
    'Stale',
    'Codex',
    '32m',
  ],
  ['Standalone', 'Organize migration notes', 'Personal', 'Planning', 'Idle', 'Codex', '1h'],
];
export const referenceTime = Date.UTC(2026, 11, 15, 12);

/** Simulate a dashboard confirmation without writing to the local tracker. */
export function completeExample(data: Workspace, taskId: string): Workspace {
  const now = referenceTime;
  return {
    ...data,
    assignments: data.assignments.map((task) =>
      task.id === taskId ? { ...task, completedAt: now, updatedAt: now } : task,
    ),
    runs: data.runs.map((run) =>
      run.taskId === taskId
        ? { ...run, stage: 'completed', activity: undefined, nextStep: undefined, updatedAt: now }
        : run,
    ),
    attention: data.attention.filter(
      (item) => item.taskId !== taskId || item.kind === 'permission',
    ),
    events: [
      {
        id: (data.events[0]?.id ?? 0) + 1,
        taskId,
        message: 'Marked assignment complete',
        createdAt: now,
      },
      ...data.events,
    ],
  };
}

export function example(now = referenceTime): Workspace {
  const data: Workspace = {
    assignments: [],
    attention: [],
    runs: [],
    deliverables: [],
    sessions: [],
    events: [],
    tracking: {
      hooksEnabled: true,
      hooksInstalled: true,
      instructionsInstalled: true,
      mcpInstalled: true,
    },
    retentionDays: 90,
    jira: { site: 'https://example.atlassian.net', lastAttempt: now },
  };
  cases.forEach(([key, title, project, stage, state], i) => {
    const taskId = 'a' + i,
      sessionId = 'example-' + i,
      runId = 'r' + i,
      updatedAt = now - [0, 3, 8, 12, 18, 32, 60][i] * 60000;
    const jiraKey = key === 'Standalone' ? undefined : key;
    data.assignments.push({
      id: taskId,
      title,
      project,
      jiraKey,
      updatedAt,
      jira: jiraKey
        ? {
            key,
            summary: title,
            status: 'In progress',
            project,
            priority: 'Medium',
            updatedAt,
            url: data.jira.site + '/browse/' + key,
          }
        : undefined,
    });
    data.sessions.push({
      id: sessionId,
      threadId: sessionId,
      name: 'Codex',
      project,
      updatedAt,
      state: (state === 'Review' ? 'idle' : state.toLowerCase()) as Execution,
    });
    data.runs.push({
      id: runId,
      taskId,
      sessionId,
      updatedAt,
      stage: i === 1 ? 'awaiting_approval' : (stage.toLowerCase() as Stage),
      ...(i === 0
        ? {
            activity: 'Updating the picker controls',
            summary: 'Connected the color options to the product form.',
            nextStep: 'Check keyboard navigation',
            checklist: { completed: 3, total: 5 },
          }
        : {}),
    });
    data.events.push({
      id: 10 - i,
      taskId,
      sessionId,
      runId,
      createdAt: updatedAt,
      message: [
        'Updated the picker controls',
        'Submitted for review',
        'Requested input',
        'Started validation',
        'Finished a turn',
        'Investigated translations',
        'Updated plan',
      ][i],
    });
  });
  data.sessions.push({
    ...data.sessions[0],
    id: 'example-0:test',
    name: 'Test agent',
    parentId: 'example-0',
  });
  data.runs.push({
    ...data.runs[0],
    id: 'r7',
    sessionId: 'example-0:test',
    activity: 'Running keyboard navigation tests',
    summary: undefined,
    nextStep: undefined,
  });
  data.attention.push(
    {
      id: 'b1',
      taskId: 'a2',
      runId: 'r2',
      sessionId: 'example-2',
      message: 'Confirm the default search radius',
      kind: 'question',
      createdAt: now - 480000,
    },
    {
      id: 'b2',
      taskId: 'a1',
      sessionId: 'example-1',
      runId: 'r1',
      kind: 'review',
      message: 'Review checkout validation',
      createdAt: now - 180000,
    },
  );
  data.deliverables.push({
    id: 'd1',
    runId: 'r0',
    title: 'Pull request #341',
    url: 'https://example.org/pull/341',
  });
  return data;
}
