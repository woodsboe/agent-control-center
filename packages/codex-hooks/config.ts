import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse } from 'smol-toml';

export const hookEvents = [
  'SessionStart',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PermissionRequest',
  'SubagentStart',
  'SubagentStop',
  'Stop',
  'Interrupt',
  'SessionEnd',
] as const;
export const serverName = 'agent_control_center';
export const hookMarker = '--acc-codex-hook';
export const configMarkers = [
  '# BEGIN Agent Control Center',
  '# END Agent Control Center',
] as const;
export const instructionMarkers = [
  '<!-- BEGIN Agent Control Center -->',
  '<!-- END Agent Control Center -->',
] as const;

type Handler = { command?: string; type: string };
type Group = { hooks: Handler[] };
type Hooks = Record<string, Group[]>;

export function isTrackerHook(handler: Handler) {
  return handler.type === 'command' && handler.command?.endsWith(' ' + hookMarker);
}

export function codexHome() {
  return resolve(process.env.CODEX_HOME || join(homedir(), '.codex'));
}

export function readText(path: string) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return '';
  if (!stat.isFile())
    throw new Error('Expected a regular file at ' + path + '. Resolve symlinks manually.');
  return readFileSync(path, 'utf8');
}

export function parseHooks(text: string): { hooks: Hooks } {
  try {
    const config = text.trim() ? JSON.parse(text) : {};
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error();
    if (!('hooks' in config)) config.hooks = {};
    const { hooks } = config;
    if (!hooks || typeof hooks !== 'object' || Array.isArray(hooks)) throw new Error();
    for (const event of hookEvents) {
      if (
        event in hooks &&
        (!Array.isArray(hooks[event]) ||
          hooks[event].some((group: Group) => !Array.isArray(group.hooks)))
      )
        throw new Error();
    }
    return config;
  } catch {
    throw new Error('Invalid Codex hooks.json. Check the JSON and hook groups.');
  }
}

export function parseConfig(text: string) {
  try {
    return parse(text) as {
      mcp_servers?: Record<string, { enabled?: boolean }>;
      features?: { hooks?: boolean; codex_hooks?: boolean };
    };
  } catch {
    throw new Error(
      'Invalid Codex config.toml. Check the TOML syntax and duplicate server definitions.',
    );
  }
}

export function instructionPath(home: string) {
  const override = join(home, 'AGENTS.override.md');
  return existsSync(override) && readText(override).trim() ? override : join(home, 'AGENTS.md');
}

export type TrackingStatus = {
  hooksInstalled: boolean;
  hooksEnabled: boolean;
  mcpInstalled: boolean;
  instructionsInstalled: boolean;
  error?: string;
};

// Configuration is distinct from human trust and actual event delivery.
export function getTrackingStatus(): TrackingStatus {
  const home = codexHome();
  try {
    const { hooks } = parseHooks(readText(join(home, 'hooks.json')));
    const config = parseConfig(readText(join(home, 'config.toml')));
    const instructions = readText(instructionPath(home));
    const server = config.mcp_servers?.[serverName];
    return {
      hooksInstalled: hookEvents.every(
        (event) => hooks[event]?.flatMap((group) => group.hooks).filter(isTrackerHook).length === 1,
      ),
      hooksEnabled: (config.features?.hooks ?? config.features?.codex_hooks) !== false,
      mcpInstalled: Boolean(server && server.enabled !== false),
      instructionsInstalled: instructionMarkers.every((marker) => instructions.includes(marker)),
    };
  } catch {
    return {
      hooksInstalled: false,
      hooksEnabled: false,
      mcpInstalled: false,
      instructionsInstalled: false,
      error: 'Could not read the Codex configuration. Run pnpm tracker doctor to diagnose it.',
    };
  }
}
