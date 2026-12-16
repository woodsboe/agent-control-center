export const remoteStaleMs = 10 * 60_000;
export const providers = ['github', 'azure', 'vercel'] as const;
export type Provider = (typeof providers)[number];
export type GitRemote = { provider: 'github' | 'azure'; url: string };
export type RemoteGit = {
  repositoryId?: string;
  branchCommit?: string;
  pr?: {
    number: number;
    url: string;
    state: 'draft' | 'open' | 'merged' | 'closed';
    review: 'approved' | 'changes' | 'pending' | 'unknown';
    branch?: string;
    head: string;
    mergeCommit?: string;
  };
  ci?: { state: 'running' | 'failed' | 'passed' | 'unknown'; url: string };
  ambiguous?: boolean;
};

export type DeploymentConfig =
  | { provider: 'vercel'; projectId: string; domain: string; teamId?: string }
  | { provider: 'custom'; endpoint: string }
  | { provider: 'none' }
  | { provider: 'unconfigured' };

export type DeploymentStatus =
  | 'live'
  | 'staging'
  | 'deploying'
  | 'deployed'
  | 'failed'
  | 'pending'
  | 'unknown'
  | 'rolled_back'
  | 'excluded';

export type DeploymentEvidence = {
  status: DeploymentStatus;
  checkedAt: number;
  targetSha?: string;
  releaseSha?: string;
  deployedAt?: number;
  productionUrl?: string;
  deploymentUrl?: string;
  detail: string;
};

export type ProductionSummary = {
  status: DeploymentStatus | 'partial';
  live: number;
  total: number;
  checkedAt?: number;
};

export type RemoteConfig = {
  url: string;
  branch: string | null;
  commit: string | null;
  pr?: number;
  deployment: DeploymentConfig;
};

// A null owner selects the original unscoped GitHub token.
export type GitHubAccount = { owner: string | null };

export type GitHubAccess =
  | {
      source: 'project' | 'owner' | 'default';
      owner: string | null;
      name?: string;
      unavailable?: boolean;
    }
  | { source: 'public' | 'unknown' };

export type RemoteState = {
  githubAccount?: GitHubAccount;
  githubAccess?: GitHubAccess;
  suggestion?: GitRemote;
  config?: RemoteConfig;
  git?: RemoteGit;
  deployment?: DeploymentEvidence;
  checkedAt?: number;
  attemptedAt?: number;
  error?: string;
  stale?: boolean;
};

export type RemoteDetails = { remotes: Record<string, RemoteState>; summary?: ProductionSummary };
export type RemoteConnections = Record<Provider, boolean> & {
  // The github flag describes the original unscoped Keychain entry.
  githubOwners?: string[];
  // An owner reference changes the fallback without moving either token.
  githubDefaultOwner?: string;
  // A null owner names the unscoped token, separate from an owner called "default".
  githubNames?: Array<{ owner: string | null; name: string }>;
  endpoints: string[];
};
export type RemoteAction =
  | { action: 'details' | 'refresh' }
  // Omit to keep the project preference. Null restores automatic selection.
  | { action: 'configure'; id: string; config: RemoteConfig; githubAccount?: GitHubAccount | null }
  | { action: 'remove'; id: string };

export type RemoteClient = {
  request(taskId: string, change: RemoteAction, signal: AbortSignal): Promise<RemoteDetails>;
  connections(signal: AbortSignal): Promise<RemoteConnections>;
  renameGithub(owner: string | null, name: string | null): Promise<RemoteConnections>;
  setGithubDefault(owner: string | null): Promise<RemoteConnections>;
};
