import { z } from 'zod';
import { publicHostname, validProductionEndpoint } from '../domain/production';
import type { DeploymentConfig, DeploymentEvidence } from '../domain/remote';
import { vercelDeployments } from './vercel-deployments';
import { readVersionEndpoint } from './version-endpoint';

export class DeploymentError extends Error {}

export const deploymentConfigSchema = z.discriminatedUnion('provider', [
  z.strictObject({
    provider: z.literal('vercel'),
    projectId: z.string().regex(/^prj_[a-zA-Z0-9_-]{1,128}$/),
    teamId: z
      .string()
      .regex(/^team_[a-zA-Z0-9_-]{1,128}$/)
      .optional(),
    domain: z.string().toLowerCase().refine(publicHostname),
  }),
  z.strictObject({
    provider: z.literal('custom'),
    endpoint: z.string().refine(validProductionEndpoint),
  }),
  z.strictObject({ provider: z.literal('none') }),
  z.strictObject({ provider: z.literal('unconfigured') }),
]);

const sha = z
  .string()
  .regex(/^[0-9a-f]{40}$/i)
  .toLowerCase();
const version = z.object({
  repository: z.string(),
  sha,
  environment: z.enum(['production', 'staging']),
  status: z.enum(['live', 'deployed', 'failed', 'deploying', 'rolled_back']),
  enabled: z.boolean().optional(),
  deployedAt: z.int().positive().optional(),
});

type Evidence = Omit<DeploymentEvidence, 'checkedAt' | 'targetSha'>;
type Verification = {
  config: DeploymentConfig;
  repository: string;
  repositoryId?: string;
  targetSha?: string;
  token?: string;
  previous?: DeploymentEvidence;
  contains: (ancestor: string, head: string) => Promise<boolean | undefined>;
  signal?: AbortSignal;
};

async function customVersion(
  endpoint: string,
  repository: string,
  signal: AbortSignal,
): Promise<Evidence> {
  const data = version.parse(await readVersionEndpoint(endpoint, signal));
  if (data.repository !== repository)
    return { status: 'unknown', detail: 'The version endpoint reports a different repository.' };
  const info = { releaseSha: data.sha, deployedAt: data.deployedAt, deploymentUrl: endpoint };
  if (data.environment === 'staging')
    return { ...info, status: 'staging', detail: 'The version endpoint reports staging only.' };
  if (data.enabled === false && data.status === 'live')
    return {
      ...info,
      status: 'deployed',
      detail: 'Deployed to production with the feature disabled.',
    };
  const messages = {
    live: 'The version endpoint confirms this revision in production.',
    deployed: 'Deployed to production. Serving status unconfirmed.',
    failed: 'The production deployment failed.',
    deploying: 'Production deployment in progress.',
    rolled_back: 'The version endpoint reports a rollback.',
  };
  return { ...info, status: data.status, detail: messages[data.status] };
}

// Keep provider response bodies and network diagnostics out of persisted errors.
async function providerRead<T>(request: Promise<T>, provider: DeploymentConfig['provider']) {
  try {
    return await request;
  } catch {
    throw new DeploymentError(
      provider === 'vercel'
        ? 'Could not verify Vercel. Check project, domain and token access.'
        : 'Could not verify the version endpoint. Check the allowlist and response.',
    );
  }
}

export async function verifyDeployment(input: Verification): Promise<DeploymentEvidence> {
  const { repository, repositoryId, previous, token, contains } = input;
  const parsed = deploymentConfigSchema.safeParse(input.config);
  if (!parsed.success) throw new DeploymentError('Check the production verification settings.');
  const config = parsed.data;
  const targetSha = sha.safeParse(input.targetSha).data;
  const result = (evidence: Evidence): DeploymentEvidence => ({
    ...evidence,
    targetSha,
    checkedAt: Date.now(),
  });
  if (config.provider === 'none')
    return result({ status: 'excluded', detail: 'No production deployment required.' });
  if (config.provider === 'unconfigured')
    return result({ status: 'unknown', detail: 'Choose a production verification method.' });
  if (!targetSha)
    return result({ status: 'pending', detail: 'Waiting for a verified assignment revision.' });
  const timeout = AbortSignal.timeout(12_000);
  const signal = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout;
  let release: Evidence;
  let vercel: ReturnType<typeof vercelDeployments> | undefined;
  if (config.provider === 'custom') {
    release = await providerRead(customVersion(config.endpoint, repository, signal), 'custom');
  } else {
    if (!token) throw new DeploymentError('Connect Vercel in Settings to verify production.');
    vercel = vercelDeployments(config, token, signal, repository, repositoryId);
    release = await providerRead(vercel.current(targetSha), 'vercel');
  }
  const current = release.releaseSha;
  if (!current || release.status === 'unknown') return result(release);

  const includes = current === targetSha || (await contains(targetSha, current));
  if (includes === undefined)
    return result({ status: 'unknown', detail: 'Could not verify the release commit history.' });
  if (includes) {
    if (vercel && release.status === 'live' && (await providerRead(vercel.rolling(), 'vercel')))
      return result({
        ...release,
        status: 'deploying',
        detail: 'A rolling release is splitting production traffic.',
      });
    return result(release);
  }

  // Only infer a rollback after the same tracked revision was verified live
  // and production has moved back to an ancestor. Diverged histories don't qualify.
  if (
    release.status === 'live' &&
    previous?.targetSha === targetSha &&
    (previous.status === 'live' || previous.status === 'rolled_back') &&
    (await contains(current, targetSha))
  ) {
    if (vercel && (await providerRead(vercel.rolling(), 'vercel')))
      return result({
        status: 'unknown',
        detail: 'A rolling release is splitting production traffic.',
      });
    return result({
      ...release,
      status: 'rolled_back',
      detail: 'Production returned to an earlier revision.',
    });
  }
  const attempt = vercel && (await providerRead(vercel.history(targetSha), 'vercel'));
  if (attempt) return result({ ...attempt, productionUrl: release.productionUrl });
  return result({
    ...release,
    status: 'pending',
    detail: 'The reported revision does not include this change.',
  });
}
