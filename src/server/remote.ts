import { z } from 'zod';
import { openTracker, type Tracker } from '../../packages/tracker';
import { displayRemote, productionSummary } from '../../packages/tracker/remote';
import {
  GitHubAccountUnavailableError,
  githubRepositoryOwner,
  hasGitHubConnection,
  isGitHubDisplayName,
  normalizeGitHubOwner,
  withGitHubDefault,
  withGitHubName,
} from '../domain/github';
import {
  ProviderAccountUnavailableError,
  azureOrganization,
  hasProviderConnection,
  isProviderDisplayName,
  normalizeProviderOwner,
  withAccountAccess,
  withProviderDefault,
  withProviderName,
} from '../domain/provider-accounts';
import type {
  AccountProvider,
  AzureReleaseQuery,
  RemoteConnections,
  RemoteDetails,
} from '../domain/remote';
import { isLocal } from './api';
import { azureReleaseOptions } from './azure-releases';
import { azureReleaseProject, deploymentConfigSchema } from './deployments';
import {
  editConnections,
  getConnections,
  isAllowedEndpoint,
  readRemoteToken,
} from './remote-connections';
import { branchSchema, localRemote, parseRemote, RemoteGitError, shaSchema } from './remote-git';
import { pinRemoteBranch, refreshRemotes } from './remote-sync';

// Origin suggestions are sanitized separately. Reject credentials, query strings
// and fragments in manually entered URLs before storing the canonical remote.
const repositoryUrl = z
  .string()
  .max(2048)
  .regex(/^https:\/\/[^@/?#\\]+\/[^?#]+$/i)
  .transform((value) => parseRemote(value)?.url)
  .pipe(z.string());
const config = z
  .strictObject({
    url: repositoryUrl,
    branch: branchSchema.nullable(),
    commit: shaSchema.nullable(),
    trackBranch: z.boolean().optional(),
    pr: z.int().positive().optional(),
    deployment: deploymentConfigSchema,
  })
  .refine((value) => (value.trackBranch ? value.branch && !value.pr : value.pr || value.commit));
const taskId = z.uuid();
const id = z.uuid();
const githubOwner = z.string().transform(normalizeGitHubOwner).pipe(z.string()).nullable();
const accountProvider = z.enum(['azure', 'vercel']);
const providerAccount = (key: AccountProvider) =>
  z
    .strictObject({
      owner: z
        .string()
        .transform((value) => normalizeProviderOwner(key, value))
        .pipe(z.string())
        .nullable(),
    })
    .nullish();
// Reject line breaks and controls before removing surrounding spaces.
const displayName = (valid: (value: string) => boolean) =>
  z
    .string()
    .regex(/^[^\p{Cc}\p{Zl}\p{Zp}]*$/u)
    .trim()
    .refine(valid)
    .nullable();
const requestSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('connections') }),
  azureReleaseProject.extend({
    action: z.literal('azureReleaseOptions'),
    definitionId: z.int().positive().optional(),
    azureAccount: providerAccount('azure'),
  }),
  z.strictObject({ action: z.literal('setGithubDefault'), owner: githubOwner }),
  z.strictObject({
    action: z.literal('renameGithub'),
    owner: githubOwner,
    name: displayName(isGitHubDisplayName),
  }),
  z.strictObject({
    action: z.literal('setProviderDefault'),
    provider: accountProvider,
    owner: z.string().nullable(),
  }),
  z.strictObject({
    action: z.literal('renameProvider'),
    provider: accountProvider,
    owner: z.string().nullable(),
    name: displayName(isProviderDisplayName),
  }),
  z.strictObject({ action: z.literal('details'), taskId }),
  z.strictObject({ action: z.literal('refresh'), taskId }),
  z.strictObject({
    action: z.literal('configure'),
    taskId,
    id,
    config,
    githubAccount: z.strictObject({ owner: githubOwner }).nullish(),
    azureAccount: providerAccount('azure'),
    vercelAccount: providerAccount('vercel'),
  }),
  z.strictObject({ action: z.literal('remove'), taskId, id }),
]);

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const fail = (status: number, error: string) => json({ error }, status);
type Configure = Extract<z.infer<typeof requestSchema>, { action: 'configure' }>;

async function releaseOptions(query: AzureReleaseQuery, signal: AbortSignal) {
  try {
    const token = await readRemoteToken(
      'azure',
      query.organization,
      query.azureAccount ?? undefined,
    );
    if (!token) return fail(400, 'Choose an Azure DevOps account to load release pipelines.');
    const options = await azureReleaseOptions(
      query,
      token,
      AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    );
    return json(options);
  } catch (error) {
    if (error instanceof ProviderAccountUnavailableError) return fail(400, error.message);
    return fail(
      502,
      'Could not load Azure DevOps Releases. Check the organization, project and Releases read access.',
    );
  }
}

async function pinBranch(db: Tracker, action: Configure, signal: AbortSignal) {
  const { config, id, taskId } = action;
  const mapping = () => db.remoteMappings(taskId).find(({ remote }) => remote.id === id)?.remote;
  const before = mapping();
  // Edits can preserve a previously resolved pin. Only the server can create one.
  if (config.commit) {
    const saved = before?.state.config;
    if (
      !saved?.trackBranch ||
      saved.url !== config.url ||
      saved.branch !== config.branch ||
      saved.commit !== config.commit
    )
      return fail(400, 'Use the latest tip to pin this branch.');
    return;
  }
  const github = githubRepositoryOwner(config.url);
  const choice = github ? action.githubAccount : action.azureAccount;
  const account =
    choice === undefined
      ? github
        ? db.githubAccount(id)
        : db.providerAccounts(id).azure
      : (choice ?? undefined);
  try {
    config.commit = await pinRemoteBranch(config.url, config.branch!, account, signal);
    signal.throwIfAborted();
  } catch (error) {
    if (
      error instanceof RemoteGitError ||
      error instanceof GitHubAccountUnavailableError ||
      error instanceof ProviderAccountUnavailableError
    )
      return fail(400, error.message);
    return fail(502, 'Could not pin this branch. Check the Git connection and try again.');
  }
  if (db.repository(id)?.taskId !== taskId || mapping()?.version !== before?.version)
    return fail(409, 'Tracking changed while checking the branch. Refresh and try again.');
}

// Omitted fields keep their folder preferences. Validate only the providers
// used by this mapping, before changing any of the shared preferences.
function checkAccounts(db: Tracker, action: Configure) {
  const { id, config, githubAccount, azureAccount, vercelAccount } = action;
  const github = githubRepositoryOwner(config.url);
  const azure = azureOrganization(config.url) || config.deployment.provider === 'azure-releases';
  const vercel = config.deployment.provider === 'vercel';
  if (!github && githubAccount !== undefined)
    return fail(400, 'Project GitHub accounts require a GitHub repository.');
  if (!azure && azureAccount !== undefined)
    return fail(400, 'Project Azure DevOps accounts require Azure Repos or Azure DevOps Releases.');
  if (!vercel && vercelAccount !== undefined)
    return fail(400, 'Project Vercel accounts require Vercel verification.');

  let settings: RemoteConnections | undefined;
  const connections = () => (settings ??= getConnections());
  if (github) {
    const account = githubAccount === undefined ? db.githubAccount(id) : githubAccount;
    if (account && !hasGitHubConnection(connections(), account.owner))
      return fail(400, new GitHubAccountUnavailableError().message);
  }
  if (!azure && !vercel) return;
  const saved = db.providerAccounts(id);
  const organization = azureAccount === undefined ? saved.azure : azureAccount;
  const team = vercelAccount === undefined ? saved.vercel : vercelAccount;
  if (azure && organization && !hasProviderConnection(connections(), 'azure', organization.owner))
    return fail(400, new ProviderAccountUnavailableError('azure').message);
  if (vercel && team && !hasProviderConnection(connections(), 'vercel', team.owner))
    return fail(400, new ProviderAccountUnavailableError('vercel').message);
}

async function details(db: Tracker, taskId: string, signal: AbortSignal): Promise<RemoteDetails> {
  const configured = new Set(db.remoteMappings(taskId).map(({ remote }) => remote.id));
  const links = db.repositories(taskId).filter((link) => !configured.has(link.id));
  const remotes: RemoteDetails['remotes'] = {};
  for (let i = 0; i < links.length; i += 4) {
    signal.throwIfAborted();
    await Promise.all(
      links.slice(i, i + 4).map(async (link) => {
        remotes[link.id] = { suggestion: await localRemote(link.path) };
      }),
    );
  }
  // Another tab can unlink or configure a checkout while Git is running.
  const current = db.repositories(taskId);
  const rows = db.remoteMappings(taskId);
  const now = Date.now();
  for (const { remote } of rows) remotes[remote.id] = displayRemote(remote.state, now);
  const count = new Set(current.map((link) => link.mainPath)).size;
  let settings: RemoteConnections | undefined;
  try {
    if (current.length) settings = getConnections();
  } catch {
    // Keep checkout and release evidence visible if account labels cannot be read.
  }
  return {
    remotes: Object.fromEntries(
      current.map(({ id }) => {
        const { azure, vercel } = db.providerAccounts(id);
        const state = {
          ...remotes[id],
          githubAccount: db.githubAccount(id),
          azureAccount: azure,
          vercelAccount: vercel,
        };
        return [id, withAccountAccess(settings, state)];
      }),
    ),
    summary: productionSummary(rows, count, now),
  };
}

export async function remote(req: Request) {
  if (!isLocal(req)) return fail(403, 'Forbidden.');
  if (req.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
    return fail(415, 'Expected JSON.');
  const body = await req.json().catch(() => null);
  const input = requestSchema.safeParse(body);
  if (!input.success && body?.action === 'azureReleaseOptions')
    return fail(400, 'Check the Azure DevOps organization, project, pipeline and account.');
  if (!input.success && body?.action === 'setGithubDefault')
    return fail(400, 'Choose a configured GitHub account.');
  if (!input.success && body?.action === 'renameGithub')
    return fail(400, 'Check the GitHub owner and enter a single-line name of up to 64 characters.');
  if (!input.success && body?.action === 'setProviderDefault')
    return fail(400, 'Choose a configured account.');
  if (!input.success && body?.action === 'renameProvider')
    return fail(400, 'Check the account and enter a single-line name of up to 64 characters.');
  if (!input.success)
    return fail(
      400,
      'Check the repository URL, branch, PR number or full commit SHA and production settings.',
    );
  const action = input.data;
  try {
    req.signal.throwIfAborted();
    if (action.action === 'connections') return json({ connections: getConnections() });
    if (action.action === 'azureReleaseOptions') {
      const { organization, project, definitionId, azureAccount } = action;
      return releaseOptions({ organization, project, definitionId, azureAccount }, req.signal);
    }
    if (action.action === 'renameProvider' || action.action === 'setProviderDefault') {
      const { provider } = action;
      const owner = action.owner === null ? null : normalizeProviderOwner(provider, action.owner);
      if (owner === undefined) return fail(400, 'Choose a valid account.');
      const connections = editConnections((settings) => {
        const clearingDefault = action.action === 'setProviderDefault' && owner === null;
        if (!clearingDefault && !hasProviderConnection(settings, provider, owner)) return;
        return action.action === 'setProviderDefault'
          ? withProviderDefault(settings, provider, owner)
          : withProviderName(settings, provider, owner, action.name);
      });
      return connections ? json({ connections }) : fail(404, 'Connection not found.');
    }
    if (action.action === 'renameGithub' || action.action === 'setGithubDefault') {
      const connections = editConnections((settings) => {
        // Clearing the override restores the original token or public access.
        const clearingDefault = action.action === 'setGithubDefault' && action.owner === null;
        if (!clearingDefault && !hasGitHubConnection(settings, action.owner)) return;
        return action.action === 'setGithubDefault'
          ? withGitHubDefault(settings, action.owner)
          : withGitHubName(settings, action.owner, action.name);
      });
      return connections ? json({ connections }) : fail(404, 'GitHub connection not found.');
    }
    const db = openTracker();
    try {
      if (!db.hasAssignment(action.taskId)) return fail(404, 'Assignment not found.');
      if (action.action === 'configure' || action.action === 'remove') {
        if (db.repository(action.id)?.taskId !== action.taskId)
          return fail(404, 'Repository link not found.');
        if (action.action === 'configure') {
          const { deployment } = action.config;
          const invalid = checkAccounts(db, action);
          if (invalid) return invalid;
          if (deployment.provider === 'custom' && !isAllowedEndpoint(deployment.endpoint))
            return fail(400, 'Allow this production endpoint in your connection settings first.');
          if (action.config.trackBranch) {
            const failed = await pinBranch(db, action, req.signal);
            if (failed) return failed;
          }
          await refreshRemotes(db, [
            db.configureRemote(action.id, action.config, action.githubAccount, {
              azure: action.azureAccount,
              vercel: action.vercelAccount,
            }),
          ]);
        } else db.removeRemote(action.id);
      } else if (action.action === 'refresh') {
        await refreshRemotes(
          db,
          db.remoteMappings(action.taskId).map((row) => row.remote),
        );
      }
      return json(await details(db, action.taskId, req.signal));
    } finally {
      db.close();
    }
  } catch {
    if (action.action === 'setGithubDefault' || action.action === 'setProviderDefault')
      return fail(500, 'Could not change the default account. Try again.');
    if (action.action === 'renameGithub' || action.action === 'renameProvider')
      return fail(500, 'Could not save the display name. Try again.');
    return fail(
      500,
      'Could not load tracking details. Check your connection settings and try again.',
    );
  }
}
