import { parseHook } from './event';

async function record() {
  // Large tool results can include binary artifacts. Drain the pipe but bound
  // memory consumption and skip oversized events.
  const maxBytes = 8 * 1024 * 1024;
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes <= maxBytes) chunks.push(chunk);
  }
  if (bytes > maxBytes) return;
  const event = parseHook(JSON.parse(Buffer.concat(chunks).toString('utf8')));
  if (!event) return;
  const { openTracker } = await import('../tracker/index.ts');
  const tracker = openTracker(process.argv[2]);
  try {
    tracker.recordHook(event);
  } finally {
    tracker.close();
  }
}

// Tracking is advisory. Never emit sensitive input, grant permissions, block
// a turn or steer the model, even if the local store is offline.
record()
  .catch(() => undefined)
  .finally(() => process.stdout.write('{}\n'));
