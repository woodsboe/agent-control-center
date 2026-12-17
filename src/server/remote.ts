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
import type { AccountProvider, RemoteConnections, RemoteDetails } from '../domain/remote';
import { isLocal } from './api';
import { deploymentConfigSchema } from './deployments';
import { editConnections, getConnections, isAllowedEndpoint } from './remote-connections';
import { branchSchema, localRemote, parseRemote, shaSchema } from './remote-git';
import { refreshRemotes } from './remote-sync';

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
    pr: z.int().positive().optional(),
    deployment: deploymentConfigSchema,
  })
  .refine((value) => value.pr || value.commit);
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

// Omitted fields keep their folder preferences. Validate only the providers
// used by this mapping, before changing any of the shared preferences.
function checkAccounts(
  db: Tracker,
  action: Extract<z.infer<typeof requestSchema>, { action: 'configure' }>,
) {
  const { id, config, githubAccount, azureAccount, vercelAccount } = action;
  const github = githubRepositoryOwner(config.url);
  const azure = azureOrganization(config.url);
  const vercel = config.deployment.provider === 'vercel';
  if (!github && githubAccount !== undefined)
    return fail(400, 'Project GitHub accounts require a GitHub repository.');
  if (!azure && azureAccount !== undefined)
    return fail(400, 'Project Azure DevOps accounts require an Azure DevOps repository.');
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
      'Check the repository URL, PR number or full commit SHA and production settings.',
    );
  const action = input.data;
  try {
    req.signal.throwIfAborted();
    if (action.action === 'connections') return json({ connections: getConnections() });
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
