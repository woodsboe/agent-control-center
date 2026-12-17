import type { DeploymentStatus, ProductionSummary } from './remote';

export function summarizeProduction(statuses: DeploymentStatus[]): ProductionSummary {
  const required = statuses.filter((status) => status !== 'excluded');
  const total = required.length;
  const live = required.filter((status) => status === 'live').length;
  const deployed = live + required.filter((status) => status === 'deployed').length;
  const summary = (status: ProductionSummary['status']) => ({ status, live, deployed, total });
  if (!total) return summary(statuses.length ? 'excluded' : 'unknown');
  for (const status of ['rolled_back', 'failed', 'unknown'] as const) {
    if (required.includes(status)) return summary(status);
  }
  if (live) return summary(live === total ? 'live' : 'partial');
  // Show the least advanced required repository when none are live.
  for (const status of ['pending', 'staging', 'deploying'] as const) {
    if (required.includes(status)) return summary(status);
  }
  return summary('deployed');
}

export function publicHostname(host: string) {
  const labels = host.split('.');
  return (
    host.length <= 253 &&
    labels.length > 1 &&
    labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)) &&
    /^[a-z][a-z0-9-]+$/i.test(labels.at(-1)!) &&
    !/(?:^|\.)(?:localhost|local|internal|lan|home|arpa|onion)$/i.test(host)
  );
}

export function validProductionEndpoint(value: string) {
  if (value.length > 2048 || /[\s\\?#]/.test(value)) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      !url.port &&
      publicHostname(url.hostname) &&
      (value === url.origin || value === url.origin + url.pathname)
    );
  } catch {
    return false;
  }
}
