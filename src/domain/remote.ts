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

export type AzureReleaseConfig = {
  provider: 'azure-releases';
  organization: string;
  project: string;
  definitionId: number;
  artifactAlias: string;
  productionEnvironmentId: number;
};
export type AzureReleaseQuery = {
  organization: string;
  project: string;
  definitionId?: number;
  azureAccount?: ProviderAccount | null;
};
export type AzureReleaseOptions = {
  pipelines?: { id: number; name: string }[];
  environments?: { id: number; name: string }[];
  artifacts?: string[];
};
export type AzureEnvironment = {
  id: number;
  name: string;
  status: 'released' | 'pending' | 'deploying' | 'failed' | 'unknown' | 'rolled_back';
  releaseName?: string;
  lastReleased?: string;
  releaseUrl?: string;
  buildNumber?: string;
  buildUrl?: string;
  sha?: string;
  branch?: string;
  deployedAt?: number;
  detail?: string;
};
export type AzureReleaseEvidence = {
  pipeline: string;
  environments: AzureEnvironment[];
};

export type DeploymentConfig =
  | AzureReleaseConfig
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
  azureRelease?: AzureReleaseEvidence;
  detail: string;
};

export type ProductionSummary = {
  status: DeploymentStatus | 'partial';
  live: number;
  /** Services deployed to production, including those verified live. */
  deployed?: number;
  total: number;
  checkedAt?: number;
  /** Latest check confirming that a required revision still needs deployment. */
  outstandingCheckedAt?: number;
};

export type RemoteConfig = {
  url: string;
  branch: string | null;
  commit: string | null;
  // Resolve the remote branch on save, then keep checking that exact revision.
  trackBranch?: boolean;
  pr?: number;
  deployment: DeploymentConfig;
};

export type AccountProvider = Exclude<Provider, 'github'>;
// A null owner selects the provider's original unscoped token.
export type ProviderAccount = { owner: string | null };
export type GitHubAccount = ProviderAccount;

type SelectedAccount = {
  source: 'project' | 'owner' | 'default';
  owner: string | null;
  name?: string;
  unavailable?: boolean;
};
export type GitHubAccess = SelectedAccount | { source: 'public' | 'unknown' };
export type ProviderAccess = SelectedAccount | { source: 'none' | 'unknown' };

// Omission preserves a saved folder preference. Null restores automatic selection.
export type AccountChanges = Partial<Record<`${Provider}Account`, ProviderAccount | null>>;

export type RemoteState = {
  /** Matched to an assignment deliverable by repository origin. */
  detectedPr?: boolean;
  prChoices?: number[];
  folderDeployment?: DeploymentConfig;
  reuseDeployment?: boolean;
  githubAccount?: GitHubAccount;
  githubAccess?: GitHubAccess;
  azureAccount?: ProviderAccount;
  vercelAccount?: ProviderAccount;
  azureAccess?: ProviderAccess;
  azureReleaseAccess?: ProviderAccess;
  vercelAccess?: ProviderAccess;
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
  azureOwners?: string[];
  azureDefaultOwner?: string;
  azureNames?: Array<{ owner: string | null; name: string }>;
  vercelOwners?: string[];
  vercelDefaultOwner?: string;
  vercelNames?: Array<{ owner: string | null; name: string }>;
  endpoints: string[];
};
export type RemoteAction =
  | { action: 'details' | 'refresh' }
  | ({
      action: 'configure';
      id: string;
      config: RemoteConfig;
      reuseDeployment?: boolean;
    } & AccountChanges)
  | { action: 'remove'; id: string };

export type RemoteClient = {
  azureReleaseOptions(query: AzureReleaseQuery, signal: AbortSignal): Promise<AzureReleaseOptions>;
  request(taskId: string, change: RemoteAction, signal: AbortSignal): Promise<RemoteDetails>;
  connections(signal: AbortSignal): Promise<RemoteConnections>;
  renameGithub(owner: string | null, name: string | null): Promise<RemoteConnections>;
  setGithubDefault(owner: string | null): Promise<RemoteConnections>;
  renameProvider(
    provider: AccountProvider,
    owner: string | null,
    name: string | null,
  ): Promise<RemoteConnections>;
  setProviderDefault(provider: AccountProvider, owner: string | null): Promise<RemoteConnections>;
};
