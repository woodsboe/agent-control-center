import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { eq } from 'drizzle-orm';
import type { DeploymentConfig } from '../../src/domain/remote';
import type { Db } from './database';
import { remotes, repositoryLinks, settings } from './schema';

// Worktrees use the main checkout's absolute path. A replacement origin in the
// same directory must never inherit the previous repository's production target.
function key(mainPath: string, url: string) {
  return 'deployment:' + JSON.stringify([mainPath, url.toLowerCase()]);
}

export function reusable(config: DeploymentConfig) {
  return config.provider !== 'none' && config.provider !== 'unconfigured';
}

function siblings(db: Db, mainPath: string, url: string) {
  return db
    .select({ id: remotes.id, state: remotes.state })
    .from(remotes)
    .innerJoin(repositoryLinks, eq(repositoryLinks.id, remotes.id))
    .where(eq(repositoryLinks.mainPath, mainPath))
    .all()
    .filter(({ state }) => state.config.url.toLowerCase() === url.toLowerCase());
}

export function folderDeployment(
  db: Db,
  mainPath: string,
  url: string,
): DeploymentConfig | undefined {
  const saved = db
    .select()
    .from(settings)
    .where(eq(settings.name, key(mainPath, url)))
    .get();
  if (saved) return JSON.parse(saved.value);

  // A pre-existing mapping can be reused only when every applicable checkout
  // agrees. Don't pick a pipeline based on whichever PR was checked last.
  let candidate: DeploymentConfig | undefined;
  for (const { state } of siblings(db, mainPath, url)) {
    const deployment = state.config.deployment;
    if (state.reuseDeployment !== undefined || !reusable(deployment)) continue;
    if (candidate && !isDeepStrictEqual(candidate, deployment)) return;
    candidate = deployment;
  }
  return candidate;
}

export function saveFolderDeployment(
  db: Db,
  mainPath: string,
  url: string,
  deployment: DeploymentConfig,
  sourceId: string,
) {
  const name = key(mainPath, url);
  const value = JSON.stringify(deployment);
  db.insert(settings)
    .values({ name, value })
    .onConflictDoUpdate({ target: settings.name, set: { value } })
    .run();

  // Replace only inherited targets and fill in detected PRs still awaiting
  // setup. Invalidate in-flight checks as well as all previous release evidence.
  for (const { id, state } of siblings(db, mainPath, url)) {
    if (id === sourceId || state.reuseDeployment === false) continue;
    const waiting = state.detectedPr && state.config.deployment.provider === 'unconfigured';
    if (!waiting && !state.reuseDeployment) continue;
    if (isDeepStrictEqual(state.config.deployment, deployment)) continue;
    db.update(remotes)
      .set({
        version: randomUUID(),
        state: {
          config: { ...state.config, deployment },
          detectedPr: state.detectedPr,
          reuseDeployment: true,
        },
      })
      .where(eq(remotes.id, id))
      .run();
  }
}
