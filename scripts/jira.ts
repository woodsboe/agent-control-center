import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { configPath, service, jiraConfig } from '../src/server/jira';

async function setup() {
  if (process.argv[2] !== 'setup' || !stdin.isTTY || process.platform !== 'darwin')
    throw new Error('Run pnpm jira setup in a macOS terminal.');
  const ui = createInterface({ input: stdin, output: stdout });
  try {
    const site = (await ui.question('Site (https://example.atlassian.net) '))
      .trim()
      .replace(/\/$/, '');
    const email = (await ui.question('Atlassian email ')).trim();
    const cloudId = (await ui.question('Cloud ID ')).trim();
    const parsed = jiraConfig.safeParse({ site, email, cloudId });
    if (!parsed.success) throw new Error('Invalid site URL, email or Cloud ID.');
    // Restore terminal input before handing the password prompt to Keychain.
    ui.close();
    // security prompts for the token itself. Keep secrets out of JS, command arguments and shell history.
    const result = spawnSync(
      '/usr/bin/security',
      ['add-generic-password', '-U', '-s', service(cloudId), '-a', email, '-w'],
      { stdio: 'inherit' },
    );
    if (result.status !== 0) throw new Error('Could not store the token in Keychain.');
    mkdirSync(dirname(configPath()), { recursive: true, mode: 0o700 });
    writeFileSync(configPath(), JSON.stringify(parsed.data), { mode: 0o600 });
    console.log('Jira configured. Open Settings in Agent Control Center to refresh linked issues.');
  } finally {
    ui.close();
  }
}
setup().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
