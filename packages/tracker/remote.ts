import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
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
import {
  githubProjectAccounts as accounts,
  providerProjectAccounts as providers,
  remotes,
  repositoryLinks,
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
        ? { ...deployment, status: 'unknown', detail: 'Refresh to verify the current release.' }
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
  const services = new Map<string, DeploymentStatus[]>();
  let oldestLive: number | undefined;
  for (const {
    remote: { state },
  } of rows) {
    const { url, deployment: config } = state.config;
    const target =
      config.provider === 'vercel'
        ? config.domain
        : config.provider === 'custom'
          ? config.endpoint
          : '';
    const key = JSON.stringify([url, config.provider, target]);
    const status =
      config.provider === 'none'
        ? 'excluded'
        : (displayRemote(state, now).deployment?.status ?? 'unknown');
    const group = services.get(key) ?? [];
    group.push(status);
    services.set(key, group);
    if (status === 'live' && state.checkedAt)
      oldestLive = Math.min(oldestLive ?? state.checkedAt, state.checkedAt);
  }

  // Worktrees of the same service count once. All their required revisions must be present.
  const statuses: DeploymentStatus[] = [];
  for (const group of services.values()) {
    const missing = group.filter((s) => s !== 'live');
    const status = missing.length ? summarizeProduction(missing).status : 'live';
    statuses.push(status === 'partial' ? 'unknown' : status);
  }
  const configured = new Set(rows.map((r) => r.mainPath));
  for (let i = configured.size; i < repositoryCount; i++) statuses.push('unknown');
  const summary = summarizeProduction(statuses);
  return summary.live ? { ...summary, checkedAt: oldestLive } : summary;
}

export function productionByTask(db: Db, taskId?: string) {
  return Map.groupBy(mappings(db, taskId), (row) => row.taskId);
}

export function remoteStore(db: Db) {
  return {
    remoteMappings: (taskId?: string) => mappings(db, taskId),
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
    ) {
      return db.transaction(
        (tx) => {
          if (
            account !== undefined ||
            selections.azure !== undefined ||
            selections.vercel !== undefined
          ) {
            // Resolve the folder from the verified checkout, never from a browser-supplied path.
            const link = tx
              .select({ mainPath: repositoryLinks.mainPath })
              .from(repositoryLinks)
              .where(eq(repositoryLinks.id, id))
              .get();
            if (!link) throw new Error('Repository link not found.');
            const { mainPath } = link;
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
              .select({ id: remotes.id })
              .from(remotes)
              .innerJoin(repositoryLinks, eq(repositoryLinks.id, remotes.id))
              .where(eq(repositoryLinks.mainPath, mainPath))
              .all();
            for (const row of siblings)
              tx.update(remotes).set({ version: randomUUID() }).where(eq(remotes.id, row.id)).run();
          }
          const current = tx.select().from(remotes).where(eq(remotes.id, id)).get();
          if (current && JSON.stringify(current.state.config) === JSON.stringify(config))
            return current;
          const row = { id, version: randomUUID(), state: { config } };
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
      db.delete(remotes).where(eq(remotes.id, id)).run();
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
