import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { Writable } from 'node:stream';
import { config, configPath, jiraConfig } from '../src/server/jira';
import { checkIssue, connectJira, discoverIssue } from './jira-connection';

async function setup() {
  const target = process.argv[3]?.trim();
  if (process.argv[2] === 'check') {
    const cfg = config();
    if (!cfg) throw new Error('Run pnpm jira setup first.');
    if (!target) throw new Error('Provide an issue key, e.g. pnpm jira check APP-123.');
    const issue = await checkIssue(cfg, target.toUpperCase());
    console.log('Verified', issue.key, '·', issue.status);
    return;
  }
  if (process.argv[2] !== 'setup' || !stdin.isTTY || process.platform !== 'darwin')
    throw new Error('Run pnpm jira setup in a macOS terminal.');
  const issue = target ? await discoverIssue(target) : undefined;
  if (issue) console.log('Read-only Jira setup for', issue.key, 'on', issue.site);
  let hidden = false;
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (hidden) done();
      else stdout.write(chunk, done);
    },
  });
  const ui = createInterface({ input: stdin, output, terminal: true });
  try {
    const site =
      issue?.site ??
      (await ui.question('Site (https://example.atlassian.net) ')).trim().replace(/\/$/, '');
    const email = (await ui.question('Atlassian email ')).trim();
    const cloudId = issue?.cloudId ?? (await ui.question('Cloud ID ')).trim();
    const parsed = jiraConfig.safeParse({ site, email, cloudId });
    if (!parsed.success) throw new Error('Invalid site URL, email or Cloud ID.');
    hidden = true;
    stdout.write('Jira API token (read:jira-work, input hidden) ');
    const token = (await ui.question('')).trim();
    stdout.write('\n');
    ui.close();
    const verified = await connectJira(parsed.data, token, issue?.key);
    if (verified) console.log('Verified', verified.key, '·', verified.status);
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
