import { randomUUID } from 'node:crypto';
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTrackingStatus, hookEvents } from '../packages/codex-hooks/config';
import { parseHook } from '../packages/codex-hooks/event';
import { applyChanges, planChanges } from '../packages/codex-hooks/installer';

describe('opt-in Codex integration', () => {
  let home: string;
  const path = (file: string) => join(home, file);
  const read = (file: string) => readFileSync(path(file), 'utf8');

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'acc-config-'));
    vi.stubEnv('CODEX_HOME', home);
    vi.stubEnv('ACC_DATA_DIR', path('data'));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  });

  it('merges with existing hooks and MCP servers and removes only managed entries', () => {
    const existing = { hooks: [{ type: 'command', command: 'gitkraken some-hook' }] };
    const original = {
      description: 'Existing',
      hooks: { Stop: [existing], PreCompact: [existing] },
    };
    const toml =
      '# retained comment\n[mcp_servers.gitkraken]\ncommand = "gk"\n[features]\nhooks = false\n';
    writeFileSync(path('hooks.json'), JSON.stringify(original));
    writeFileSync(path('config.toml'), toml);
    writeFileSync(path('AGENTS.md'), 'Local guidance.');
    const backup = applyChanges(planChanges(true))!;
    expect(readFileSync(join(backup, 'config.toml'), 'utf8')).toBe(toml);
    expect(statSync(join(backup, 'config.toml')).mode & 0o077).toBe(0);
    expect(planChanges(true)).toEqual([]);
    expect(getTrackingStatus()).toEqual({
      hooksInstalled: true,
      hooksEnabled: false,
      instructionsInstalled: true,
      mcpInstalled: true,
    });
    const hooks = JSON.parse(read('hooks.json')).hooks;
    expect(hooks.Stop[0]).toEqual(existing);
    for (const event of hookEvents)
      expect(hooks[event].at(-1).hooks[0]).toMatchObject({
        async: event !== 'SessionEnd',
        timeout: 3,
      });
    appendFileSync(path('AGENTS.md'), '\nLater guidance.');
    appendFileSync(path('config.toml'), '\n# updated after install');
    expect(planChanges(true)).toEqual([]);
    applyChanges(planChanges(false));
    expect(JSON.parse(read('hooks.json'))).toEqual(original);
    expect(read('config.toml')).toBe(toml + '\n# updated after install');
    expect(read('AGENTS.md')).toBe('Local guidance.\nLater guidance.');
    expect(planChanges(false)).toEqual([]);
  });

  it('leaves equivalent hooks in place after Codex serializes them', () => {
    applyChanges(planChanges(true));
    const config = JSON.parse(read('hooks.json'));
    const { type, command, async, timeout } = config.hooks.Stop[0].hooks[0];
    const stop = { matcher: '', hooks: [{ async, command, timeout, type }] };
    const other = { hooks: [{ type: 'command', command: 'other-hook' }] };
    config.hooks.Stop = [stop, other];
    config.hooks.SessionEnd[0].matcher = '';
    const source = JSON.stringify(config);
    writeFileSync(path('hooks.json'), source);

    expect(planChanges(true)).toEqual([]);
    expect(read('hooks.json')).toBe(source);

    // A real repair must leave the other events and their ordering intact.
    config.hooks.PreToolUse[0].matcher = 'Bash';
    config.hooks.PostToolUse.push(config.hooks.PostToolUse[0]);
    config.hooks.SessionStart[0].hooks[0].command = 'old --acc-codex-hook';
    config.hooks.SessionEnd[0].hooks[0].async = true;
    writeFileSync(path('hooks.json'), JSON.stringify(config));
    applyChanges(planChanges(true));
    const { hooks } = JSON.parse(read('hooks.json'));
    expect(hooks.Stop).toEqual([stop, other]);
    expect(hooks.PreToolUse[0].matcher).toBeUndefined();
    expect(hooks.PostToolUse).toHaveLength(1);
    expect(hooks.SessionStart[0].hooks[0].command).toBe(command);
    expect(hooks.SessionEnd[0].hooks[0].async).toBe(false);
    expect(planChanges(true)).toEqual([]);
  });

  it('honors a nonempty AGENTS.override.md and leaves tracking disabled before install', () => {
    writeFileSync(path('AGENTS.override.md'), 'Existing override');
    expect(getTrackingStatus().hooksInstalled).toBe(false);
    const changes = planChanges(true);
    expect(readdirSync(home)).toEqual(['AGENTS.override.md']);
    applyChanges(changes);
    expect(read('AGENTS.override.md')).toContain('register_task');
    expect(read('AGENTS.override.md')).toContain('link_repository');
    applyChanges(planChanges(false));
    expect(read('AGENTS.override.md')).toBe('Existing override');
  });

  it('updates only managed tracking guidance when adding repository support', () => {
    const original = 'Personal instructions.\n\n';
    const after = '\n\nProject guidance.';
    writeFileSync(
      path('AGENTS.md'),
      original +
        '<!-- BEGIN Agent Control Center -->\nOld guidance\n<!-- END Agent Control Center -->' +
        after,
    );
    applyChanges(planChanges(true));
    const updated = read('AGENTS.md');
    expect(updated.startsWith(original)).toBe(true);
    expect(updated.endsWith(after)).toBe(true);
    expect(updated).toContain('link_repository');
    expect(updated).not.toContain('Old guidance');
    expect(planChanges(true)).toEqual([]);
  });

  it('refuses malformed config and collisions before writing anything', () => {
    for (const text of [
      'oops = [',
      '[mcp_servers.agent_control_center]\ncommand = "custom"',
      '# BEGIN Agent Control Center',
    ]) {
      writeFileSync(path('config.toml'), text);
      expect(() => planChanges(true)).toThrow();
      expect(readdirSync(home)).toEqual(['config.toml']);
    }
    writeFileSync(path('hooks.json'), '{');
    expect(() => planChanges(true)).toThrow('hooks.json');
  });

  it('restores previous changes if concurrent edits prevent installation', () => {
    const before = '{"hooks":{}}';
    writeFileSync(path('hooks.json'), before);
    const changes = planChanges(true);
    writeFileSync(path('config.toml'), '# edited');
    expect(() => applyChanges(changes)).toThrow('configuration changed');
    expect(read('hooks.json')).toBe(before);
    expect(read('config.toml')).toBe('# edited');
  });
});

describe('privacy boundary', () => {
  const receipt = randomUUID();
  const event = {
    hook_event_name: 'PostToolUse',
    session_id: 'session',
    turn_id: 'turn',
    tool_use_id: 'tool',
    agent_id: 'child',
    agent_type: 'worker',
    cwd: '/private/team//work/../project/',
    tool_name: 'mcp__agent_control_center__register_task',
    tool_response: { structuredContent: { receipt, extra: 'secret' } },
    prompt: 'secret',
    tool_input: { command: 'secret' },
    transcript_path: 'secret',
    last_assistant_message: 'secret',
  };
  it('only carries metadata and a single receipt, with stable tool event IDs', () => {
    const parsed = parseHook(event);
    expect(parsed).toMatchObject({
      receipt,
      sessionId: 'session',
      agentId: 'child',
      cwd: '/private/team/project',
    });
    expect(JSON.stringify(parsed)).not.toContain('secret');
    expect(
      parseHook({ ...event, tool_name: 'mcp__agent_control_center__link_repository' })?.receipt,
    ).toBe(receipt);
    expect(parseHook(event)?.id).toBe(parsed?.id);
    const tool_response = { content: [{ type: 'text', text: JSON.stringify({ receipt }) }] };
    expect(parseHook({ ...event, tool_response })?.receipt).toBe(receipt);
  });
  it('accepts absolute working directories without resolving, truncating or guessing them', () => {
    const cwd = '/workspace/' + 'x'.repeat(140);
    expect(parseHook({ ...event, cwd })?.cwd).toBe(cwd);
    expect(parseHook({ ...event, cwd: '/' })?.cwd).toBe('/');
    for (const invalid of [
      undefined,
      1,
      '',
      'src',
      '../src',
      '~/src',
      '/a\nb',
      '/a\0b',
      '/' + 'x'.repeat(4096),
    ])
      expect(parseHook({ ...event, cwd: invalid })?.cwd).toBeUndefined();
  });
  it('ignores malformed events, untrusted results, failed calls and missing subagent IDs', () => {
    expect(parseHook({})).toBeUndefined();
    expect(
      parseHook({ ...event, hook_event_name: 'SessionStart', source: 'compact' }),
    ).toBeUndefined();
    expect(parseHook({ ...event, hook_event_name: 'Unexpected' })).toBeUndefined();
    expect(
      parseHook({ ...event, hook_event_name: 'SubagentStart', agent_id: null }),
    ).toBeUndefined();
    expect(
      parseHook({ ...event, tool_name: 'mcp__other__register_task' })?.receipt,
    ).toBeUndefined();
    expect(
      parseHook({ ...event, tool_response: { ...event.tool_response, isError: true } })?.receipt,
    ).toBeUndefined();
    expect(parseHook({ ...event, hook_event_name: 'PreToolUse' })?.receipt).toBeUndefined();
    expect(
      parseHook({ ...event, tool_response: { structuredContent: { receipt: 'secret' } } })?.receipt,
    ).toBeUndefined();
  });
});
