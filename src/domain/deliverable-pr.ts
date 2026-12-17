import { parseRemote } from './remote-origin';

type DeliverablePr = { url: string; pr: number };
export type RegisteredPr = DeliverablePr & { runId: string };

/** Match the original path before URL normalization can hide traversal segments. */
export function parseDeliverablePr(url: string): DeliverablePr | undefined {
  if (url.length > 2048 || /[\x00-\x1f\\]/.test(url)) return;
  const path = url.split(/[?#]/, 1)[0];
  const match = path.match(
    /^(https:\/\/[a-z0-9.-]+\/.+[^/\s])\/(pull|pullrequest)\/([1-9]\d*)\/?$/i,
  );
  if (!match) return;
  const [, repository, kind, number] = match;
  const remote = parseRemote(repository);
  if (!remote || kind.toLowerCase() !== (remote.provider === 'github' ? 'pull' : 'pullrequest'))
    return;
  const pr = Number(number);
  if (Number.isSafeInteger(pr)) return { url: remote.url, pr };
}

/** Keep ambiguous matches visible, preferring links registered by the checkout's own run. */
export function matchDeliverablePr(
  origin: string,
  runId: string | undefined,
  candidates: RegisteredPr[],
): number[] {
  const repository = parseRemote(origin)?.url.toLowerCase();
  if (!repository) return [];
  const matches = candidates.filter(
    ({ url }) => parseRemote(url)?.url.toLowerCase() === repository,
  );
  const sameRun = matches.filter((item) => item.runId === runId);
  return [...new Set((sameRun.length ? sameRun : matches).map(({ pr }) => pr))].sort(
    (a, b) => a - b,
  );
}
