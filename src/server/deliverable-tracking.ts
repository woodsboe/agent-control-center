import type { Tracker } from '../../packages/tracker';
import {
  matchDeliverablePr,
  parseDeliverablePr,
  type RegisteredPr,
} from '../domain/deliverable-pr';
import type { RemoteDetails } from '../domain/remote';
import { localRemote } from './remote-git';

export function deliverablePRs(db: Tracker, taskId?: string) {
  const links = db.pullRequestLinks(taskId).flatMap(({ taskId, runId, url }) => {
    const pr = parseDeliverablePr(url);
    return pr ? [{ ...pr, taskId, runId }] : [];
  });
  return Map.groupBy(links, (link) => link.taskId);
}

// No network or credentials here. Only a verified local origin can associate
// a deliverable with a checkout. Background checks use the normal provider path.
export async function discoverTracking(
  db: Tracker,
  taskId: string,
  candidates: RegisteredPr[],
  signal?: AbortSignal,
) {
  const configured = new Map(
    db.remoteMappings(taskId).map(({ remote }) => [remote.id, remote.state.config]),
  );
  const links = db.repositories(taskId);
  const missing = links.filter(({ id }) => !configured.has(id));
  const previews: RemoteDetails['remotes'] = {};
  for (let i = 0; i < missing.length; i += 4) {
    signal?.throwIfAborted();
    await Promise.all(
      missing.slice(i, i + 4).map(async ({ id, path, mainPath }) => {
        const suggestion = await localRemote(path);
        previews[id] = {
          suggestion,
          folderDeployment: suggestion && db.folderDeployment(mainPath, suggestion.url),
        };
      }),
    );
  }
  signal?.throwIfAborted();
  if (!candidates.length) return previews;

  // A checkout linked by the run that registered the PR takes precedence over
  // the main checkout or another worktree. Never duplicate an existing mapping.
  for (const { id, runId } of missing) {
    const preview = previews[id];
    const url = preview.suggestion?.url;
    if (!url) continue;
    const matching = links.filter(
      (link) =>
        (configured.get(link.id)?.url ?? previews[link.id]?.suggestion?.url)?.toLowerCase() ===
        url.toLowerCase(),
    );
    const eligible = candidates.filter((pr) => {
      if (matching.some((link) => configured.get(link.id)?.pr === pr.pr)) return false;
      const own = matching.filter((link) => link.runId === pr.runId);
      const targets = own.length ? own : matching.filter((link) => !configured.has(link.id));
      return targets.length === 1 && targets[0].id === id;
    });
    const choices = matchDeliverablePr(url, runId, eligible);
    if (choices.length === 1) db.detectRemote(id, url, choices[0]);
    if (choices.length > 1) preview.prChoices = choices;
  }
  return previews;
}
