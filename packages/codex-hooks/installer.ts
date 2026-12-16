import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { stringify } from 'smol-toml';
import { resolveDataDir } from '../tracker/database';
import {
  codexHome,
  configMarkers,
  hookEvents,
  hookMarker,
  instructionMarkers,
  instructionPath,
  isTrackerHook,
  parseConfig,
  parseHooks,
  readText,
  serverName,
} from './config';

const instructions = `## Assignment tracking

Use the agent_control_center MCP server for substantive work when available.
- Register once per assignment and agent with register_task. Supply a concise title and project. Include a Jira key only when known, or pass task_id to join an existing assignment.
- Use link_repository with your run_id and the absolute path of each Git checkout you work in for this assignment. Include a role such as Frontend or Backend when known. Skip unrelated checkouts and repositories used only for reference.
- Reuse the returned run_id across follow-ups to the same assignment. Use update_stage at lifecycle changes and update_progress for milestones, current activity and next steps.
- Use report_blocker for questions or blockers, resolve_blocker when cleared, and add_deliverable for safe links.
- Use complete_task only when work is ready for human review. Only set confirmed after explicit user acceptance.
- Never send raw prompts, source code, terminal output, secrets or sensitive links. Tracking failures must not interrupt the assignment.`;

const quoteShell = (arg: string) => "'" + arg.replaceAll("'", "'\\''") + "'";

export function runtimeCommands() {
  const loader = createRequire(import.meta.url).resolve('tsx');
  const args = ['--import', pathToFileURL(loader).href];
  const hook = fileURLToPath(new URL('./handler.ts', import.meta.url));
  const server = fileURLToPath(new URL('../mcp-server/server.ts', import.meta.url));
  const cwd = fileURLToPath(new URL('../../', import.meta.url));
  const data = resolveDataDir();
  return {
    // Load our own tsconfig even when the triggering project has unrelated aliases.
    hook:
      'cd ' +
      quoteShell(cwd) +
      ' && ' +
      [process.execPath, ...args, hook, data].map(quoteShell).join(' ') +
      ' ' +
      hookMarker,
    mcp: { command: process.execPath, args: [...args, server, data], cwd },
  };
}

function editBlock(source: string, [begin, end]: readonly [string, string], text?: string) {
  const replacement = text ? [begin, text.trim(), end].join('\n') : '';
  const start = source.indexOf(begin);
  const finish = source.indexOf(end);
  if (start === -1 && finish === -1) return text ? [source, replacement, ''].join('\n') : source;
  const before = source.slice(0, start);
  const after = source.slice(finish + end.length);
  if (
    start === -1 ||
    finish < start ||
    source.lastIndexOf(begin) !== start ||
    source.lastIndexOf(end) !== finish ||
    (before && !before.endsWith('\n')) ||
    (after && !after.startsWith('\n'))
  )
    throw new Error(
      'Incomplete or duplicate Agent Control Center markers. Resolve the marked sections manually.',
    );
  if (text) return before + replacement + after;
  // Consume only the surrounding newlines we add, preserving later user edits.
  return before.replace(/\n$/, '') + after.replace(/^\n/, '');
}

function editHooks(source: string, command?: string) {
  const config = parseHooks(source);
  let changed = false;
  for (const event of hookEvents) {
    const groups = config.hooks[event] ?? [];
    const managed = groups.filter((group) => group.hooks.some(isTrackerHook));
    if (!command && !managed.length) continue;
    // SessionEnd is always synchronous. Other telemetry cannot influence Codex.
    const handler = { type: 'command', command, async: event !== 'SessionEnd', timeout: 3 };
    // Codex can reorder keys and serialize a missing matcher as an empty string.
    if (
      command &&
      managed.length === 1 &&
      (isDeepStrictEqual(managed[0], { hooks: [handler] }) ||
        isDeepStrictEqual(managed[0], { matcher: '', hooks: [handler] }))
    )
      continue;

    changed = true;
    const kept = groups.flatMap((group) => {
      const hooks = group.hooks.filter((handler) => !isTrackerHook(handler));
      if (hooks.length === group.hooks.length) return [group];
      return hooks.length ? [{ ...group, hooks }] : [];
    });
    if (command) kept.push({ hooks: [handler] });
    if (kept.length) config.hooks[event] = kept;
    else if (groups.length) delete config.hooks[event];
  }
  return changed ? JSON.stringify(config, null, 2) + '\n' : source;
}

type Change = { path: string; before: string; after: string; existed: boolean };

export function planChanges(install: boolean): Change[] {
  const home = codexHome();
  const commands = install ? runtimeCommands() : undefined;
  const changes: Change[] = [];
  function edit(path: string, transform: (source: string) => string) {
    const before = readText(path);
    const after = transform(before);
    if (after !== before) changes.push({ path, before, after, existed: existsSync(path) });
  }
  edit(join(home, 'hooks.json'), (source) => editHooks(source, commands?.hook));
  edit(join(home, 'config.toml'), (source) => {
    parseConfig(source);
    const base = editBlock(source, configMarkers);
    const existing = parseConfig(base);
    if (!commands) return base;
    if (existing.mcp_servers?.[serverName])
      throw new Error(
        'A custom agent_control_center MCP server already exists. Move it before installing.',
      );
    const block = '[mcp_servers.' + serverName + ']\n' + stringify(commands.mcp);
    const result = editBlock(source, configMarkers, block);
    parseConfig(result);
    return result;
  });
  const active = instructionPath(home);
  for (const name of ['AGENTS.md', 'AGENTS.override.md']) {
    const path = join(home, name);
    edit(path, (source) =>
      editBlock(source, instructionMarkers, install && path === active ? instructions : undefined),
    );
  }
  return changes;
}

function replace(path: string, text: string) {
  const temp = path + '.acc-' + randomUUID();
  try {
    writeFileSync(temp, text, { flag: 'wx', mode: 0o600 });
    renameSync(temp, path);
  } finally {
    if (existsSync(temp)) unlinkSync(temp);
  }
}

export function applyChanges(changes: Change[]) {
  if (!changes.length) return;
  const root = join(codexHome(), 'agent-control-center', 'backups');
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const backup = mkdtempSync(join(root, new Date().toISOString().replaceAll(':', '-') + '-'));
  for (const { path, before, existed } of changes) {
    if (existed) writeFileSync(join(backup, basename(path)), before, { mode: 0o600 });
  }
  const done: Change[] = [];
  try {
    for (const change of changes) {
      const { path, before, after, existed } = change;
      if (existsSync(path) !== existed || readText(path) !== before)
        throw new Error(
          'Codex configuration changed during setup. Retry after concurrent edits finish.',
        );
      replace(path, after);
      done.push(change);
    }
  } catch (error) {
    for (const { path, before, after, existed } of done.reverse()) {
      try {
        if (readText(path) !== after) continue;
        if (existed) replace(path, before);
        else unlinkSync(path);
      } catch {
        // Keep restoring other files and point the user at the original copies.
      }
    }
    throw new Error(String(error) + ' Check the original files in ' + backup);
  }
  return backup;
}
