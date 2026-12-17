import { ExternalLink } from 'lucide-react';
import { Badge, Button, type BadgeTone } from '@/components/ui';
import {
  remoteStaleMs,
  type AzureReleaseEvidence,
  type GitHubAccess,
  type Provider,
  type ProviderAccess,
  type ProductionSummary,
  type RemoteState,
} from '@/domain/remote';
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
  return checkedAt == null || now - checkedAt >= remoteStaleMs;
}

function expiredSummary(summary: ProductionSummary, now: number) {
  return (summary.live > 0 || summary.status === 'deployed') && expired(summary.checkedAt, now);
}

export function productionLabel(summary: ProductionSummary, now: number) {
  if (expiredSummary(summary, now)) return 'Production unverified';
  if (summary.status === 'partial') return summary.live + '/' + summary.total + ' live';
  return 'Production · ' + states[summary.status][0];
}

export function ProductionStatus({ summary, now }: { summary: ProductionSummary; now: number }) {
  const stale = expiredSummary(summary, now);
  const status = stale ? 'unknown' : summary.status;
  return (
    <div className={s.panel}>
      <div className={s.heading}>
        <h3>Production</h3>
        <Status status={status} />
      </div>
      <div className={s.small}>
        {stale
          ? 'Verification expired. Refresh to check the current release.'
          : status === 'excluded'
            ? 'No production deployment required.'
            : status === 'deployed'
              ? 'Production deployment verified. Serving status unconfirmed.'
              : summary.live +
                ' of ' +
                summary.total +
                (summary.total === 1 ? ' service' : ' services') +
                ' live' +
                (status === 'unknown' ? ' · Verification incomplete' : '')}
      </div>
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
  unconfigured: 'Unconfigured',
};

function Link({ url, children }: { url: string; children: string }) {
  return (
    <a target="_blank" rel="noreferrer" href={url}>
      {children} <ExternalLink size={12} aria-hidden />
    </a>
  );
}

function ReleaseEnvironments({ evidence, now }: { evidence: AzureReleaseEvidence; now: number }) {
  return (
    <div className={s.grid}>
      <strong>{evidence.pipeline}</strong>
      {evidence.environments.map((env) => (
        <section key={env.id} aria-label={env.name} className={s.group}>
          <div className={s.heading}>
            <span>{env.name}</span>
            {env.status === 'released' ? (
              <Badge dot tone="success">
                Released
              </Badge>
            ) : (
              <Status status={env.status} />
            )}
          </div>
          {(env.releaseUrl || env.buildUrl) && (
            <div className={s.links}>
              {env.releaseUrl && <Link url={env.releaseUrl}>{env.releaseName || 'Release'}</Link>}
              {env.buildUrl && (
                <Link url={env.buildUrl}>
                  {env.buildNumber ? 'Build ' + env.buildNumber : 'Build'}
                </Link>
              )}
            </div>
          )}
          {env.sha && (
            <div className={s.small}>
              {env.branch && env.branch + ' · '}
              <code title={env.sha}>{env.sha.slice(0, 7)}</code>
              {env.deployedAt && (
                <>
                  {' '}
                  · <TimeAgo time={env.deployedAt} now={now} />
                  {now - env.deployedAt >= 60000 && ' ago'}
                </>
              )}
            </div>
          )}
          {env.detail ? (
            <span className={s.small}>{env.detail}</span>
          ) : (
            env.status === 'pending' &&
            !env.sha && <span className={s.small}>No matching release yet.</span>
          )}
        </section>
      ))}
    </div>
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
        {preview ? 'Next check · Public access' : 'Public access · No account'}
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
      {preview && 'Next check · '}
      {release && 'Azure DevOps · '}
      {provider === 'vercel' && 'Vercel · '}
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
}: {
  state: RemoteState;
  now: number;
  edit: () => void;
  busy: boolean;
}) {
  const { config, git, deployment, checkedAt } = state;
  if (!config) return null;
  const pr = git?.ambiguous ? undefined : git?.pr;
  const provider = config.url.startsWith('https://github.com/') ? 'GitHub' : 'Azure DevOps';
  const excluded = config.deployment.provider === 'none';
  const awaitingCheck = !checkedAt && !state.error;
  const needsSetup = state.detectedPr && config.deployment.provider === 'unconfigured';
  const stale = state.stale || !!state.error || expired(checkedAt, now);
  const status = excluded ? 'excluded' : stale ? 'unknown' : (deployment?.status ?? 'unknown');
  const release = deployment?.releaseSha;
  const tracked = deployment?.targetSha ?? pr?.mergeCommit ?? pr?.head ?? config.commit;
  const branchHead =
    pr?.state === 'open' && config.pr === pr.number && deployment?.targetSha === pr.head;
  const azure = config.deployment.provider === 'azure-releases';
  return (
    <div className={s.panel}>
      <div className={s.heading}>
        <Link url={config.url}>{provider}</Link>
        <Button size="sm" variant="ghost" onPress={edit} isDisabled={busy}>
          Edit
        </Button>
      </div>
      {provider === 'GitHub' ? (
        <AccountLine provider="github" access={state.githubAccess} />
      ) : (
        <AccountLine provider="azure" access={state.azureAccess} />
      )}
      {stale && !awaitingCheck && (
        <span className={s.error} role="alert">
          {state.error || 'Verification expired. Refresh to check again.'}
          {git && ' Showing cached Git details.'}
        </span>
      )}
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
        <div className={s.small}>
          {config.pr
            ? 'PR #' + config.pr + (awaitingCheck ? '' : ' unavailable')
            : git?.ambiguous
              ? 'Could not match this revision. Enter a pull request number.'
              : git?.branchCommit && git.branchCommit === config.commit
                ? 'Pushed · ' + config.branch
                : config.branch
                  ? 'Tracking ' + config.branch
                  : 'Tracking a specific commit'}
        </div>
      )}
      {state.detectedPr && <span className={s.small}>Detected from a deliverable</span>}
      {tracked && !config.trackBranch && (
        <code title={tracked}>
          {branchHead ? 'Branch head' : 'Tracked'} · {tracked.slice(0, 7)}
        </code>
      )}
      {git?.ci && !git.ambiguous && (
        <Link url={git.ci.url}>
          {'Latest ' + (provider === 'GitHub' ? 'workflow' : 'pipeline') + ' · ' + git.ci.state}
        </Link>
      )}
      <div className={s.heading}>
        {azure && status === 'deployed' ? (
          <Badge dot tone="success">
            Deployed
          </Badge>
        ) : (
          <Status status={status} />
        )}
        <span className={s.small} title={!stale ? release : undefined}>
          {providers[config.deployment.provider]}
          {!azure && !stale && release && ' · ' + release.slice(0, 7)}
        </span>
      </div>
      {state.reuseDeployment && <span className={s.small}>Using project folder settings</span>}
      {config.deployment.provider === 'vercel' && (
        <AccountLine provider="vercel" access={state.vercelAccess} />
      )}
      {azure && <AccountLine provider="azure" release access={state.azureReleaseAccess} />}
      {needsSetup && (
        <span className={s.small}>Edit to set up production verification for this folder.</span>
      )}
      {!needsSetup &&
        !stale &&
        deployment &&
        (azure && deployment.azureRelease ? (
          <ReleaseEnvironments evidence={deployment.azureRelease} now={now} />
        ) : (
          <span className={s.small}>
            {azure && !branchHead && (pr?.state === 'draft' || pr?.state === 'open')
              ? 'Waiting for the PR to merge. To check a branch build now, choose Branch snapshot.'
              : azure && pr?.state === 'closed'
                ? 'This PR was closed without merging. Choose a branch snapshot or specific commit to check a build.'
                : deployment.detail}
          </span>
        ))}
      {!azure && !stale && (deployment?.productionUrl || deployment?.deploymentUrl) && (
        <div className={s.links}>
          {deployment.productionUrl && <Link url={deployment.productionUrl}>Production site</Link>}
          {deployment.deploymentUrl && (
            <Link url={deployment.deploymentUrl}>
              {config.deployment.provider === 'custom' ? 'Version endpoint' : 'Deployment'}
            </Link>
          )}
        </div>
      )}
      <div className={s.small}>
        {!azure && !stale && deployment?.deployedAt && (
          <>
            Deployed <TimeAgo time={deployment.deployedAt} now={now} />
            {now - deployment.deployedAt >= 60000 && ' ago'} ·{' '}
          </>
        )}
        {checkedAt ? (
          <>
            {stale ? 'Last checked' : 'Checked'} <TimeAgo time={checkedAt} now={now} />
            {now - checkedAt >= 60000 && ' ago'}
          </>
        ) : (
          'Awaiting verification'
        )}
      </div>
    </div>
  );
}
