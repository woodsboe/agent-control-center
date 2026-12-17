import { useState, type ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import { Badge, Button, type BadgeTone } from '@/components/ui';
import {
  remoteStaleMs,
  type AzureReleaseEvidence,
  type DeploymentEvidence,
  type RemoteConfig,
  type GitHubAccess,
  type Provider,
  type ProviderAccess,
  type ProductionSummary,
  type RemoteState,
} from '@/domain/remote';
import { GitDisclosure } from './git-disclosure';
import { TimeAgo } from './activity';
import s from './remote.module.css';

const states = {
  live: ['Live', 'success'],
  partial: ['Partially live', 'warning'],
  failed: ['Failed', 'danger'],
  rolled_back: ['Rolled back', 'danger'],
  unknown: ['Unknown', 'neutral'],
  staging: ['Staging', 'info'],
  deployed: ['Deployed', 'warning'],
  pending: ['Pending', 'warning'],
  deploying: ['Deploying', 'info'],
  excluded: ['Excluded', 'neutral'],
} satisfies Record<ProductionSummary['status'], [string, BadgeTone]>;

function Status({ status }: { status: ProductionSummary['status'] }) {
  const [label, tone] = states[status];
  return (
    <Badge dot tone={tone}>
      {label}
    </Badge>
  );
}

function expired(checkedAt: number | undefined, now: number) {
  // The pane clock ticks every 15 seconds. The server already rejects future checks.
  return checkedAt == null || now - checkedAt >= remoteStaleMs;
}

function expiredSummary(summary: ProductionSummary, now: number) {
  return (
    ((summary.live > 0 || summary.deployed || summary.status === 'deployed') &&
      expired(summary.checkedAt, now)) ||
    (summary.outstandingCheckedAt !== undefined && expired(summary.outstandingCheckedAt, now))
  );
}

export function productionLabel(summary: ProductionSummary, now: number) {
  if (expiredSummary(summary, now)) return 'Production unverified';
  if (summary.status === 'partial') return summary.live + '/' + summary.total + ' live';
  return 'Production · ' + states[summary.status][0];
}

export function ProductionStatus({
  summary,
  now,
  openPRs,
  refresh,
}: {
  summary: ProductionSummary;
  now: number;
  openPRs?: number;
  refresh?: ReactNode;
}) {
  const stale = expiredSummary(summary, now);
  const status = stale ? 'unknown' : summary.status;
  const deployed = summary.deployed ?? (status === 'deployed' ? summary.total : summary.live);
  const waiting =
    (status === 'pending' || status === 'partial' || status === 'staging') &&
    !!summary.outstandingCheckedAt;
  const complete = deployed === summary.total && deployed > 0 && !stale;
  const count = status === 'live' ? summary.live : deployed;
  const units = summary.total === 1 ? ' service' : ' services';
  return (
    <div className={[s.panel, s.inset, s.group].join(' ')}>
      <div className={s.heading}>
        <h3>Production</h3>
        {waiting ? (
          <Badge dot tone="warning">
            Awaiting deployment
          </Badge>
        ) : complete && status !== 'live' ? (
          <Badge dot tone="success">
            Deployed
          </Badge>
        ) : (
          <Status status={status} />
        )}
      </div>
      <div className={s.heading}>
        <span className={s.small}>
          {stale
            ? 'Verification expired'
            : status === 'excluded'
              ? 'No production deployment required.'
              : status === 'unknown'
                ? 'Verification incomplete'
                : count +
                  ' of ' +
                  summary.total +
                  units +
                  (status === 'live' ? ' live' : ' deployed')}
          {!stale && !!openPRs && ' · ' + openPRs + (openPRs === 1 ? ' open PR' : ' open PRs')}
        </span>
        {refresh}
      </div>
      {complete && status !== 'live' && (
        <span className={s.small}>
          Serving status unconfirmed for {deployed - summary.live}{' '}
          {deployed - summary.live === 1 ? 'service' : 'services'}.
        </span>
      )}
    </div>
  );
}

const reviews = {
  approved: 'Approved',
  pending: 'Review pending',
  changes: 'Changes requested',
  unknown: 'Review unknown',
};
const prStates = { draft: 'Draft', open: 'Open', merged: 'Merged', closed: 'Closed' };
const providers = {
  vercel: 'Vercel',
  'azure-releases': 'Azure DevOps Releases',
  custom: 'Version endpoint',
  none: 'Git only',
  unconfigured: 'Not configured',
};

function Link({ url, children }: { url: string; children: string }) {
  return (
    <a target="_blank" rel="noreferrer" href={url}>
      {children} <ExternalLink size={12} aria-hidden />
    </a>
  );
}

function ReleaseEnvironments({
  evidence,
  productionId,
}: {
  evidence: AzureReleaseEvidence;
  productionId: number;
}) {
  return evidence.environments.map((env) => (
    <section key={env.id} aria-label={env.name} className={s.group}>
      <div className={s.heading}>
        <div className={s.inline + ' ' + s.environment}>
          <span>{env.name}</span>
          {env.id === productionId && env.name.toLowerCase() !== 'production' && (
            <span className={s.small}>Production</span>
          )}
          {env.releaseUrl ? (
            <Link url={env.releaseUrl}>{env.releaseName || 'Release'}</Link>
          ) : (
            env.releaseName
          )}
        </div>
        {env.status === 'released' ? (
          <Badge dot tone="success">
            Released
          </Badge>
        ) : env.status === 'pending' ? (
          <Badge dot tone="warning">
            Outstanding
          </Badge>
        ) : (
          <Status status={env.status} />
        )}
      </div>
      {env.detail && <span className={s.small}>{env.detail}</span>}
    </section>
  ));
}

function ReleaseDetails({ evidence, now }: { evidence: AzureReleaseEvidence; now: number }) {
  return (
    <>
      <strong>{evidence.pipeline}</strong>
      {evidence.environments.map(
        (env) =>
          (env.buildUrl || env.sha || env.buildNumber) && (
            <div key={env.id} className={s.group}>
              <div className={s.inline + ' ' + s.environment}>
                <span>{env.name}</span>
                {env.buildUrl ? (
                  <Link url={env.buildUrl}>
                    {env.buildNumber ? 'Build ' + env.buildNumber : 'Build'}
                  </Link>
                ) : (
                  env.buildNumber
                )}
              </div>
              <div className={s.small}>
                {env.branch && env.branch + ' · '}
                {env.sha && <code title={env.sha}>{env.sha.slice(0, 7)}</code>}
                {env.deployedAt && (
                  <>
                    {' '}
                    · <TimeAgo time={env.deployedAt} now={now} />
                    {now - env.deployedAt >= 60000 && ' ago'}
                  </>
                )}
              </div>
            </div>
          ),
      )}
    </>
  );
}

function Environments({
  config,
  deployment,
  stale,
  awaitingCheck,
  prState,
}: {
  prState?: keyof typeof prStates;
  config: RemoteConfig;
  deployment?: DeploymentEvidence;
  stale: boolean;
  awaitingCheck: boolean;
}) {
  const target = config.deployment;
  if (target.provider === 'none')
    return <span className={s.small}>No production deployment required.</span>;
  if (target.provider === 'unconfigured')
    return <span className={s.small}>Choose Edit to configure production verification.</span>;
  if (awaitingCheck) return null;
  if (stale || !deployment)
    return (
      <div className={s.heading}>
        <span className={s.environment}>Production</span>
        <Status status="unknown" />
      </div>
    );
  if (target.provider === 'azure-releases' && deployment.azureRelease)
    return (
      <ReleaseEnvironments
        evidence={deployment.azureRelease}
        productionId={target.productionEnvironmentId}
      />
    );

  const { status, deploymentUrl, productionUrl, targetSha } = deployment;
  let detail = deployment.detail;
  if (target.provider === 'azure-releases' && !targetSha && status === 'pending') {
    if (prState === 'closed')
      detail =
        'This PR was closed without merging. Choose a branch snapshot or specific commit to check a build.';
    if (prState === 'draft' || prState === 'open')
      detail = 'Waiting for the PR to merge. To check a branch build now, choose Branch snapshot.';
  }
  const staging = status === 'staging';
  const outstanding = !!targetSha && (staging || status === 'pending');
  return (
    <>
      {staging && (
        <div className={s.heading}>
          <div className={s.inline + ' ' + s.environment}>
            <span>Non-production</span>
            {deploymentUrl && (
              <Link url={deploymentUrl}>
                {target.provider === 'custom' ? 'Version endpoint' : 'Deployment'}
              </Link>
            )}
          </div>
          <Badge dot tone="success">
            Deployed
          </Badge>
        </div>
      )}
      <div className={s.heading}>
        <div className={s.inline + ' ' + s.environment}>
          <span>Production</span>
          {!staging && productionUrl && <Link url={productionUrl}>Production site</Link>}
        </div>
        {outstanding ? (
          <Badge dot tone="warning">
            Outstanding
          </Badge>
        ) : (
          <Status status={staging ? 'unknown' : status} />
        )}
      </div>
      {!staging && status !== 'live' && <span className={s.small}>{detail}</span>}
    </>
  );
}

const matches = { github: 'Owner account', azure: 'Organization account', vercel: 'Team account' };
const providerNames = { github: 'GitHub', azure: 'Azure DevOps', vercel: 'Vercel' };

export function AccountLine({
  provider,
  access,
  preview = false,
  release = false,
}: {
  provider: Provider;
  access?: GitHubAccess | ProviderAccess;
  preview?: boolean;
  release?: boolean;
}) {
  if (!access) return null;
  const accountProvider =
    provider === 'azure' && !release ? 'Azure Repos' : providerNames[provider];
  if (!('owner' in access)) {
    if (access.source === 'unknown')
      return <span className={s.error}>{providerNames[provider]} account unavailable</span>;
    if (access.source === 'none')
      return (
        <span className={s.small}>
          {preview && 'Next check · '}
          {providerNames[provider]} · No matching account or default
        </span>
      );
    return (
      <span className={s.small}>
        {preview ? 'Next check · Public access' : 'GitHub · Public access · No account'}
      </span>
    );
  }
  const identity =
    access.owner === null ? 'Original token' : (provider === 'github' ? '@' : '') + access.owner;
  const source =
    access.source === 'owner'
      ? matches[provider]
      : access.source === 'project'
        ? 'Project account'
        : 'Default account';
  return (
    <span className={access.unavailable ? s.error : s.small}>
      {preview ? 'Next check · ' : accountProvider + ' · '}
      {source} · {access.name && access.name + ' · '}
      {identity}
      {access.unavailable && ' (unavailable)'}
    </span>
  );
}

export function RemoteEvidence({
  state,
  now,
  edit,
  busy,
  title,
  local = false,
}: {
  state: RemoteState;
  now: number;
  edit: () => void;
  busy: boolean;
  title?: string;
  local?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const { config, git, deployment, checkedAt } = state;
  if (!config) return null;
  const pr = git?.ambiguous ? undefined : git?.pr;
  const provider = config.url.startsWith('https://github.com/') ? 'github' : 'azure';
  const deploy = config.deployment.provider;
  const awaitingCheck = !checkedAt && !state.error;
  const stale = !!state.stale || !!state.error || expired(checkedAt, now);
  const verified = stale ? undefined : deployment;
  const tracked = verified?.targetSha ?? pr?.mergeCommit ?? pr?.head ?? config.commit;
  const branchHead =
    pr?.state === 'open' && config.pr === pr.number && verified?.targetSha === pr.head;
  const revision = tracked && (
    <code title={tracked}>
      {branchHead ? 'Branch head' : 'Tracked'} · {tracked.slice(0, 7)}
    </code>
  );
  const repositoryLink = <Link url={config.url}>{providerNames[provider]}</Link>;
  const checkTime = (
    <span className={s.small}>
      {checkedAt ? (
        <>
          {stale ? 'Last checked' : 'Checked'} <TimeAgo time={checkedAt} now={now} />
          {!stale && now - checkedAt >= 60000 && ' ago'}
        </>
      ) : awaitingCheck ? (
        'Awaiting verification'
      ) : (
        'Check failed'
      )}
    </span>
  );

  return (
    <div className={s.panel}>
      <div className={s.group}>
        <div className={s.heading}>
          {local ? revision : title ? <h4 className={s.repository}>{title}</h4> : repositoryLink}
          <Button size="sm" variant="ghost" onPress={edit} isDisabled={busy}>
            Edit
          </Button>
        </div>
        <div className={s.heading}>
          {pr ? (
            <div className={s.inline}>
              <Link url={pr.url}>{'PR #' + pr.number + ' · ' + prStates[pr.state]}</Link>
              <span className={s.review}>{reviews[pr.review]}</span>
            </div>
          ) : config.trackBranch ? (
            <code title={config.commit ?? undefined}>
              Branch · {config.branch}
              {config.commit && ' · ' + config.commit.slice(0, 7)}
            </code>
          ) : (
            <span className={s.small}>
              {config.pr
                ? 'PR #' + config.pr + (awaitingCheck ? '' : ' unavailable')
                : git?.ambiguous
                  ? 'Could not match this revision. Enter a pull request number.'
                  : git?.branchCommit && git.branchCommit === config.commit
                    ? 'Pushed · ' + config.branch
                    : config.branch
                      ? 'Tracking ' + config.branch
                      : 'Tracking a specific commit'}
            </span>
          )}
          {title && !local && <span className={s.repositoryLink}>{repositoryLink}</span>}
        </div>
        {git?.ci && !git.ambiguous && (
          <Link url={git.ci.url}>
            {'Latest ' + (provider === 'github' ? 'workflow' : 'pipeline') + ' · ' + git.ci.state}
          </Link>
        )}
      </div>
      {!local && (
        <div className={s.group + ' ' + s.environments}>
          <div className={s.heading}>
            <span className={s.provider}>{providers[deploy]}</span>
            {checkTime}
          </div>
          <Environments {...{ config, deployment, stale, awaitingCheck }} prState={pr?.state} />
        </div>
      )}
      {stale && !awaitingCheck && (
        <span className={s.error} role="alert">
          {state.error || 'Verification expired. Refresh to check again.'}
          {git && ' Showing cached Git details.'}
        </span>
      )}
      <GitDisclosure
        label="Deployment details"
        expanded={expanded}
        toggle={() => setExpanded(!expanded)}
      />
      {expanded && (
        <div className={s.group + ' ' + s.details}>
          {local && (
            <>
              {repositoryLink}
              {checkTime}
              <span className={s.small}>No deployment target configured for this revision.</span>
            </>
          )}
          {state.detectedPr && <span className={s.small}>Detected from a deliverable</span>}
          {pr?.branch && <code>Branch · {pr.branch}</code>}
          {!config.trackBranch && !local && revision}
          <AccountLine
            provider={provider}
            access={provider === 'github' ? state.githubAccess : state.azureAccess}
          />
          {state.reuseDeployment && <span className={s.small}>Using project folder settings</span>}
          {deploy === 'vercel' && <AccountLine provider="vercel" access={state.vercelAccess} />}
          {deploy === 'azure-releases' && (
            <AccountLine provider="azure" release access={state.azureReleaseAccess} />
          )}
          {verified?.azureRelease && <ReleaseDetails evidence={verified.azureRelease} now={now} />}
          {verified && !verified.azureRelease && !local && (
            <>
              {verified.releaseSha && (
                <code title={verified.releaseSha}>Release · {verified.releaseSha.slice(0, 7)}</code>
              )}
              {verified.deployedAt && (
                <span className={s.small}>
                  Deployed <TimeAgo time={verified.deployedAt} now={now} />
                  {now - verified.deployedAt >= 60000 && ' ago'}
                </span>
              )}
              {verified.status === 'staging' && verified.productionUrl && (
                <Link url={verified.productionUrl}>Production site</Link>
              )}
              {verified.status !== 'staging' && verified.deploymentUrl && (
                <Link url={verified.deploymentUrl}>
                  {deploy === 'custom' ? 'Version endpoint' : 'Deployment'}
                </Link>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
