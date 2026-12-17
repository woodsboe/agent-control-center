import type { GitInfo } from './git';
import type { ProjectSettings } from './projects';
import type { ProductionSummary } from './remote';

export const stages = [
  'registered',
  'investigating',
  'planning',
  'implementing',
  'validating',
  'reviewing',
  'awaiting_approval',
  'completed',
] as const;
export type Stage = (typeof stages)[number];
export type Execution =
  'running' | 'idle' | 'waiting' | 'interrupted' | 'failed' | 'stale' | 'ended' | 'unknown';
// Times in the tracker and browser contract are Unix milliseconds.
export type JiraIssue = {
  key: string;
  summary: string;
  status: string;
  priority: string;
  project: string;
  url: string;
  assignee?: string;
  updatedAt: number;
};
export type Assignment = {
  id: string;
  title: string;
  project: string;
  jiraKey?: string;
  jira?: JiraIssue;
  git?: { repositories: number; worktrees: number };
  production?: ProductionSummary;
  updatedAt: number;
  completedAt?: number | null;
};
export type RepositoryLink = GitInfo & {
  id: string;
  taskId: string;
  runId?: string;
  role?: string;
  originalBranch: string | null;
  originalCommit: string | null;
  checkedAt: number;
};
export type AgentSession = {
  id: string;
  threadId: string;
  parentId?: string;
  name: string;
  project: string;
  /** Exact local working directory when reported. The project field is a legacy display label. */
  cwd?: string;
  state: Execution;
  updatedAt: number;
};
export type Run = {
  id: string;
  taskId: string;
  sessionId?: string;
  stage: Stage;
  summary?: string;
  activity?: string;
  nextStep?: string;
  checklist?: { completed: number; total: number };
  updatedAt: number;
};
export type AttentionItem = {
  id: string;
  taskId?: string;
  runId?: string;
  sessionId?: string;
  kind: 'blocker' | 'review' | 'permission' | 'question';
  message: string;
  createdAt: number;
};
export type Deliverable = { id: string; runId: string; title: string; url: string };
export type ActivityEvent = {
  id: number;
  message: string;
  taskId?: string;
  sessionId?: string;
  runId?: string;
  createdAt: number;
};
export type Snapshot = {
  projectSettings?: ProjectSettings;
  assignments: Assignment[];
  sessions: AgentSession[];
  runs: Run[];
  attention: AttentionItem[];
  deliverables: Deliverable[];
  events: ActivityEvent[];
};
