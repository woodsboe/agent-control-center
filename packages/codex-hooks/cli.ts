import { codexHome, getTrackingStatus } from './config';
import { applyChanges, planChanges } from './installer';
import { resolveDataDir } from '../tracker/database';
import { recoverFolders } from './recover-folders';

const trust =
  'In Codex, review the tracking hooks in Settings → Hooks or /hooks. Restart Codex, then check /mcp.';
const usage =
  'Usage: pnpm tracker install [--dry-run] | doctor | recover-folders [--dry-run] | uninstall [--dry-run]';

function main([command, ...flags]: string[]) {
  if (command === 'doctor') {
    const status = getTrackingStatus();
    console.log('Codex home:', codexHome());
    console.log('Data directory:', resolveDataDir());
    console.log('Hook definitions:', status.hooksInstalled ? 'installed' : 'missing or duplicated');
    console.log(
      'Hooks feature:',
      status.hooksEnabled ? 'enabled in user configuration' : 'disabled or unavailable',
    );
    console.log('MCP server:', status.mcpInstalled ? 'configured' : 'missing or disabled');
    console.log('Tracking instructions:', status.instructionsInstalled ? 'installed' : 'missing');
    const changes = planChanges(true);
    if (changes.length)
      console.log('Run pnpm tracker install to update:', changes.map((c) => c.path).join(', '));
    console.log('Hook trust and workspace policy require verification in Codex.', trust);
    if (changes.length || !status.hooksEnabled) process.exitCode = 1;
    return;
  }
  if (
    !['install', 'uninstall', 'recover-folders'].includes(command) ||
    flags.some((flag) => flag !== '--dry-run')
  )
    throw new Error(usage);
  if (command === 'recover-folders') {
    const dryRun = flags.includes('--dry-run');
    const count = recoverFolders(dryRun);
    console.log(dryRun ? 'Recoverable session paths:' : 'Recovered session paths:', count);
    return;
  }
  const install = command === 'install';
  const changes = planChanges(install);
  if (!changes.length) console.log('No changes needed.');
  for (const change of changes) console.log('Change:', change.path);
  if (flags.includes('--dry-run')) {
    console.log('Dry run. No files written.');
    return;
  }
  const backup = applyChanges(changes);
  if (backup) console.log('Original files:', backup);
  console.log(
    install ? trust : 'Restart Codex to finish disabling tracking. Local history is retained.',
  );
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(
    error instanceof Error ? error.message : 'Unable to configure Agent Control Center.',
  );
  process.exitCode = 1;
}
