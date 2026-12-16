import type { Snapshot } from './types';
import type { TrackingStatus } from '../../packages/codex-hooks/config';

export interface JiraStatus {
  site?: string;
  lastAttempt?: number;
  error?: string;
  refreshing?: boolean;
}
export interface Workspace extends Snapshot {
  tracking: TrackingStatus;
  jira: JiraStatus;
  retentionDays: number;
}
