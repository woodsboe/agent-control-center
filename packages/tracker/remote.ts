import { randomUUID } from 'node:crypto';
import { and, eq, exists, isNull, like, sql } from 'drizzle-orm';
import {
  remoteStaleMs,
  type AccountProvider,
  type DeploymentStatus,
  type GitHubAccount,
  type ProviderAccount,
  type RemoteConfig,
  type RemoteState,
} from '../../src/domain/remote';
import { summarizeProduction } from '../../src/domain/production';
import type { Db } from './database';
import { folderDeployment, reusable, saveFolderDeployment } from './project-deployments';
import {
  deliverables,
  githubProjectAccounts as accounts,
  providerProjectAccounts as providers,
  remotes,
  repositoryLinks,
  runs,
  settings,
} from './schema';

export type SavedRemote = typeof remotes.$inferSelect;

// Keep the evidence for the next comparison but never present an old release as current.
export function displayRemote(state: SavedRemote['state'], now: number): RemoteState {
  const { checkedAt, deployment, config } = state;
  if (!state.error && checkedAt && checkedAt <= now && now - checkedAt < remoteStaleMs)
    return state;
  return {
    ...state,
    stale: !!checkedAt,
    deployment:
      deployment && config.deployment.provider !== 'none'
        ? {
            checkedAt: deployment.checkedAt,
            targetSha: deployment.targetSha,
            status: 'unknown',
            detail: 'Refresh to verify the current release.',
          }
        : deployment,
  };
}

function mappings(db: Db, taskId?: string) {
  return db
    .select({
      taskId: repositoryLinks.taskId,
      mainPath: repositoryLinks.mainPath,
      remote: remotes,
    })
    .from(remotes)
    .innerJoin(repositoryLinks, eq(repositoryLinks.id, remotes.id))
    .where(taskId ? eq(repositoryLinks.taskId, taskId) : undefined)
    .all();
}

type Mapping = ReturnType<typeof mappings>[number];

export function productionSummary(rows: Mapping[], repositoryCount: number, now: number) {
  if (!rows.length) return;
  type Service = { revisions: DeploymentStatus[]; checkedAt?: number };
  const services = new Map<string, Service>();
  const identity = (row: Mapping) =>
    JSON.stringify([row.mainPath, row.remote.state.config.url.toLowerCase()]);
  const targeted = new Set(
    rows.filter(({ remote }) => reusable(remote.state.config.deployment)).map(identity),
  );
  let oldestEvidence: number | undefined;
  let outstandingCheckedAt: number | undefined;
  for (const row of rows) {
    const { state } = row.remote;
    const { url, deployment: config } = state.config;
    // A Git-only placeholder on a second checkout is not another production
    // service. Keep every explicitly mapped target and its required revisions.
    if (config.provider === 'unconfigured' && targeted.has(identity(row))) continue;
    const target =
      config.provider === 'vercel'
        ? config.domain
        : config.provider === 'custom'
          ? config.endpoint
          : config.provider === 'azure-releases'
            ? [
                config.organization.toLowerCase(),
                config.project.toLowerCase(),
                config.definitionId,
                config.artifactAlias,
                config.productionEnvironmentId,
              ]
            : '';
    const key = JSON.stringify([url.toLowerCase(), config.provider, target]);
    const deployment = displayRemote(state, now).deployment;
    const status = config.provider === 'none' ? 'excluded' : (deployment?.status ?? 'unknown');
    // A mixed Live + Deployed summary can be partial, and a PR with no
    // verified merge commit can be pending. Check each revision directly.
    if (
      deployment?.targetSha &&
      state.checkedAt &&
      config.provider !== 'unconfigured' &&
      (status === 'pending' ||
        status === 'staging' ||
        status === 'deploying' ||
        status === 'failed' ||
        status === 'rolled_back')
    )
      outstandingCheckedAt = Math.max(outstandingCheckedAt ?? 0, state.checkedAt);
    const group: Service = services.get(key) ?? { revisions: [] };
    group.revisions.push(status);
    if (state.checkedAt)
      group.checkedAt = Math.min(group.checkedAt ?? state.checkedAt, state.checkedAt);
    services.set(key, group);
  }

  // Worktrees of the same service count once. All their required revisions must be present.
  const statuses: DeploymentStatus[] = [];
  for (const { revisions, checkedAt } of services.values()) {
    const missing = revisions.filter((s) => s !== 'live');
    const status = missing.length ? summarizeProduction(missing).status : 'live';
    statuses.push(status === 'partial' ? 'unknown' : status);
    if ((status === 'live' || status === 'deployed') && checkedAt)
      oldestEvidence = Math.min(oldestEvidence ?? checkedAt, checkedAt);
  }
  const configured = new Set(rows.map((r) => r.mainPath));
  for (let i = configured.size; i < repositoryCount; i++) statuses.push('unknown');
  const summary = summarizeProduction(statuses);
  if (summary.deployed) summary.checkedAt = oldestEvidence;
  if (outstandingCheckedAt) summary.outstandingCheckedAt = outstandingCheckedAt;
  return summary;
}

export function productionByTask(db: Db, taskId?: string) {
  return Map.groupBy(mappings(db, taskId), (row) => row.taskId);
}

export function remoteStore(db: Db) {
  return {
    remoteMappings: (taskId?: string) => mappings(db, taskId),
    pullRequestLinks(taskId?: string) {
      // Avoid rescanning Git for assignments whose checkouts are all configured
      // or explicitly removed from remote tracking.
      const needsTracking = db
        .select({ id: repositoryLinks.id })
        .from(repositoryLinks)
        .leftJoin(remotes, eq(repositoryLinks.id, remotes.id))
        .leftJoin(settings, eq(settings.name, sql`'skipDetection:' || ${repositoryLinks.id}`))
        .where(
          and(eq(repositoryLinks.taskId, runs.taskId), isNull(remotes.id), isNull(settings.name)),
        );
      return db
        .select({ taskId: runs.taskId, runId: runs.id, url: deliverables.url })
        .from(deliverables)
        .innerJoin(runs, eq(runs.id, deliverables.runId))
        .where(
          and(
            like(deliverables.url, '%/pull%'),
            taskId ? eq(runs.taskId, taskId) : undefined,
            exists(needsTracking),
          ),
        )
        .all();
    },
    folderDeployment: (mainPath: string, url: string) => folderDeployment(db, mainPath, url),
    detectRemote(id: string, url: string, pr: number) {
      // Git inspection is asynchronous. A user may have edited, removed or
      // unlinked the checkout since discovery began. Never replace their choice.
      db.transaction(
        (tx) => {
          const link = tx.select().from(repositoryLinks).where(eq(repositoryLinks.id, id)).get();
          if (
            !link ||
            tx
              .select()
              .from(settings)
              .where(eq(settings.name, 'skipDetection:' + id))
              .get()
          )
            return;
          const deployment = folderDeployment(tx, link.mainPath, url);
          tx.insert(remotes)
            .values({
              id,
              version: randomUUID(),
              state: {
                config: {
                  url,
                  pr,
                  branch: null,
                  commit: null,
                  deployment: deployment ?? { provider: 'unconfigured' },
                },
                detectedPr: true,
                reuseDeployment: deployment ? true : undefined,
              },
            })
            .onConflictDoNothing()
            .run();
        },
        { behavior: 'immediate' },
      );
    },
    githubAccount(id: string): GitHubAccount | undefined {
      return db
        .select({ owner: accounts.owner })
        .from(accounts)
        .innerJoin(repositoryLinks, eq(repositoryLinks.mainPath, accounts.mainPath))
        .where(eq(repositoryLinks.id, id))
        .get();
    },
    providerAccounts(id: string) {
      const selected: Partial<Record<AccountProvider, ProviderAccount>> = {};
      const rows = db
        .select({ provider: providers.provider, owner: providers.owner })
        .from(providers)
        .innerJoin(repositoryLinks, eq(repositoryLinks.mainPath, providers.mainPath))
        .where(eq(repositoryLinks.id, id))
        .all();
      for (const { provider, owner } of rows) selected[provider] = { owner };
      return selected;
    },
    configureRemote(
      id: string,
      config: RemoteConfig,
      account?: GitHubAccount | null,
      selections: Partial<Record<AccountProvider, ProviderAccount | null>> = {},
      reuseDeployment?: boolean,
    ) {
      return db.transaction(
        (tx) => {
          // Resolve the folder from the verified checkout, never from a browser-supplied path.
          const link = tx
            .select({ mainPath: repositoryLinks.mainPath })
            .from(repositoryLinks)
            .where(eq(repositoryLinks.id, id))
            .get();
          if (!link) throw new Error('Repository link not found.');
          const { mainPath } = link;
          tx.delete(settings)
            .where(eq(settings.name, 'skipDetection:' + id))
            .run();
          if (
            account !== undefined ||
            selections.azure !== undefined ||
            selections.vercel !== undefined
          ) {
            const githubChanged =
              account !== undefined &&
              account?.owner !==
                tx
                  .select({ owner: accounts.owner })
                  .from(accounts)
                  .where(eq(accounts.mainPath, mainPath))
                  .get()?.owner;
            const azureChanged =
              selections.azure !== undefined &&
              selections.azure?.owner !==
                tx
                  .select({ owner: providers.owner })
                  .from(providers)
                  .where(and(eq(providers.mainPath, mainPath), eq(providers.provider, 'azure')))
                  .get()?.owner;
            if (account) {
              tx.insert(accounts)
                .values({ mainPath, owner: account.owner })
                .onConflictDoUpdate({ target: accounts.mainPath, set: { owner: account.owner } })
                .run();
            } else if (account === null) {
              tx.delete(accounts).where(eq(accounts.mainPath, mainPath)).run();
            }
            for (const provider of ['azure', 'vercel'] as const) {
              const choice = selections[provider];
              if (choice === undefined) continue;
              if (choice === null) {
                tx.delete(providers)
                  .where(and(eq(providers.mainPath, mainPath), eq(providers.provider, provider)))
                  .run();
              } else {
                tx.insert(providers)
                  .values({ mainPath, provider, owner: choice.owner })
                  .onConflictDoUpdate({
                    target: [providers.mainPath, providers.provider],
                    set: { owner: choice.owner },
                  })
                  .run();
              }
            }
            // An in-flight check with the old account must not overwrite a newer check.
            const siblings = tx
              .select({ id: remotes.id, state: remotes.state })
              .from(remotes)
              .innerJoin(repositoryLinks, eq(repositoryLinks.id, remotes.id))
              .where(eq(repositoryLinks.mainPath, mainPath))
              .all();
            for (const { id, state } of siblings) {
              // A new release account may see different pipelines. Invalidate
              // prior evidence on linked worktrees and let the next poll recheck.
              const invalidate =
                state.config.deployment.provider === 'azure-releases' &&
                (azureChanged ||
                  (githubChanged && state.config.url.startsWith('https://github.com/')));
              tx.update(remotes)
                .set({
                  version: randomUUID(),
                  state: invalidate
                    ? {
                        ...state,
                        deployment: undefined,
                        attemptedAt: undefined,
                        error: 'Project account changed. Refresh to verify releases.',
                      }
                    : undefined,
                })
                .where(eq(remotes.id, id))
                .run();
            }
          }
          const current = tx.select().from(remotes).where(eq(remotes.id, id)).get();
          const share = reusable(config.deployment) ? reuseDeployment : undefined;
          if (share) saveFolderDeployment(tx, mainPath, config.url, config.deployment, id);
          const same = current && JSON.stringify(current.state.config) === JSON.stringify(config);
          if (same && current.state.reuseDeployment === share) return current;
          const detectedPr =
            current?.state.detectedPr &&
            current.state.config.url === config.url &&
            current.state.config.pr === config.pr;
          const row = {
            id,
            version: randomUUID(),
            state: {
              ...(same ? current.state : {}),
              config,
              detectedPr: detectedPr || undefined,
              reuseDeployment: share,
            },
          };
          // A new mapping must never inherit evidence from an unrelated release.
          return tx
            .insert(remotes)
            .values(row)
            .onConflictDoUpdate({
              target: remotes.id,
              set: { version: row.version, state: row.state },
            })
            .returning()
            .get();
        },
        { behavior: 'immediate' },
      );
    },
    removeRemote(id: string) {
      db.transaction(
        (tx) => {
          tx.delete(remotes).where(eq(remotes.id, id)).run();
          tx.insert(settings)
            .values({ name: 'skipDetection:' + id, value: 'true' })
            .onConflictDoNothing()
            .run();
        },
        { behavior: 'immediate' },
      );
    },
    saveRemote(remote: SavedRemote, state: SavedRemote['state']) {
      // Ignore checks superseded by a faster refresh, reconfiguration, or unlink.
      return (
        db
          .update(remotes)
          .set({ state, version: randomUUID() })
          .where(and(eq(remotes.id, remote.id), eq(remotes.version, remote.version)))
          .run().changes > 0
      );
    },
  };
}
