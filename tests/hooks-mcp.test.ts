import { execFileSync, execSync } from 'node:child_process';
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { parse } from 'smol-toml';
import { expect, it } from 'vitest';
import { openTracker, toolSchemas } from '../packages/tracker';
import { codexDraft } from '../src/domain/codex-draft';
import { example } from '../src/design/example';

it('runs the installed CLI, MCP server and hooks in an isolated Codex home without a dashboard', async () => {
  const temp = mkdtempSync(join(tmpdir(), "acc agent's work-"));
  const home = join(temp, 'codex');
  const data = join(temp, 'data');
  const env = { ...process.env, CODEX_HOME: home, ACC_DATA_DIR: data };
  const cli = (...args: string[]) =>
    execFileSync(process.execPath, ['--import', 'tsx', 'packages/codex-hooks/cli.ts', ...args], {
      env,
      encoding: 'utf8',
    });
  const client = new Client({ name: 'tracker-smoke', version: '1' });
  try {
    expect(cli('install', '--dry-run')).toContain('Dry run.');
    expect(readdirSync(temp)).toEqual([]);
    cli('install');
    expect(cli('doctor')).toContain('MCP server: configured');
    const config = parse(readFileSync(join(home, 'config.toml'), 'utf8')) as {
      mcp_servers: { agent_control_center: { command: string; args: string[] } };
    };
    const { hooks } = JSON.parse(readFileSync(join(home, 'hooks.json'), 'utf8'));
    const hook = (event: string, extra = {}) => {
      const input = {
        session_id: 'codex-session',
        turn_id: 'turn',
        hook_event_name: event,
        cwd: '/private/team/workspace',
        prompt: 'hidden-value',
        tool_input: { command: 'hidden-value' },
        last_assistant_message: 'hidden-value',
        ...extra,
      };
      const output = execSync(hooks[event][0].hooks[0].command, {
        input: JSON.stringify(input),
        cwd: temp,
        encoding: 'utf8',
        timeout: 5000,
      });
      expect(JSON.parse(output)).toEqual({});
    };
    await client.connect(
      new StdioClientTransport({ ...config.mcp_servers.agent_control_center, cwd: temp }),
    );
    const tools = await client.listTools();
    expect(client.getInstructions()).toContain('link_repository');
    expect(tools.tools.map((tool) => tool.name).sort()).toEqual(Object.keys(toolSchemas).sort());
    const local = openTracker(data);
    const sample = example();
    const { assignment } = local.importJiraIssue(sample.jira.site!, sample.assignments[0].jira!);
    const draft = codexDraft(assignment)!;
    expect(local.snapshot().runs).toEqual([]);
    local.close();
    // Exercise the exact registration in the draft through the installed MCP server and hook.
    const prompt = new URL(draft.href).searchParams.get('prompt')!;
    const args = JSON.parse(prompt.match(/register_task.*?(\{.*\})/)![1]);
    const registration = await client.callTool({
      name: 'register_task',
      arguments: args,
    });
    expect(registration.isError).toBeFalsy();
    expect(registration.structuredContent).toMatchObject({
      run_id: expect.any(String),
      task_id: assignment.id,
      receipt: expect.any(String),
    });
    hook('PostToolUse', {
      tool_name: 'mcp__agent_control_center__register_task',
      tool_use_id: 'call-1',
      tool_response: registration,
    });
    const { run_id } = registration.structuredContent as { run_id: string };
    const checkout = join(temp, 'assigned checkout');
    execFileSync('git', ['init', '--quiet', checkout]);
    const linked = await client.callTool({
      name: 'link_repository',
      arguments: { run_id, path: checkout, role: 'Backend' },
    });
    expect(linked.isError).toBeFalsy();
    expect(linked.structuredContent).toMatchObject({
      run_id,
      task_id: assignment.id,
      receipt: expect.any(String),
      repository_id: expect.any(String),
    });
    const { repository_id } = linked.structuredContent as { repository_id: string };
    hook('PostToolUse', {
      tool_name: 'mcp__agent_control_center__link_repository',
      tool_use_id: 'call-2',
      tool_response: linked,
    });
    const duplicate = await client.callTool({
      name: 'link_repository',
      arguments: { run_id, path: checkout },
    });
    expect(duplicate.structuredContent).toMatchObject({ repository_id });
    const failed = await client.callTool({
      name: 'link_repository',
      arguments: { run_id, path: join(temp, 'hidden-value') },
    });
    expect(failed.isError).toBe(true);
    expect(JSON.stringify([failed, linked])).not.toContain(temp);
    const update = await client.callTool({
      name: 'update_stage',
      arguments: { run_id, stage: 'reviewing' },
    });
    expect(update.isError).toBeFalsy();
    const tracker = openTracker(data);
    try {
      hook('PreToolUse', { tool_name: 'Bash', tool_use_id: 'start-server' });
      hook('PermissionRequest', { tool_name: 'Bash' });
      expect(tracker.snapshot()).toMatchObject({
        sessions: [{ state: 'waiting' }],
        attention: [{ kind: 'permission', runId: run_id }],
      });
      hook('PreToolUse', { tool_name: 'Bash', tool_use_id: 'check-server' });
      expect(tracker.snapshot()).toMatchObject({
        sessions: [{ state: 'running' }],
        attention: [],
        runs: [{ stage: 'reviewing' }],
      });
      hook('PostToolUse', { tool_name: 'Bash', tool_use_id: 'check-server' });
      hook('PreToolUse', { tool_name: 'Bash', tool_use_id: 'short-command' });
      hook('PermissionRequest', { tool_name: 'Bash' });
      hook('PostToolUse', { tool_name: 'Bash', tool_use_id: 'start-server' });
      expect(tracker.snapshot().sessions[0].state).toBe('waiting');
      hook('PostToolUse', { tool_name: 'Bash', tool_use_id: 'short-command' });
      expect(tracker.snapshot()).toMatchObject({ sessions: [{ state: 'running' }], attention: [] });
      hook('Stop');
      const snapshot = tracker.snapshot();
      expect(snapshot.assignments).toHaveLength(1);
      expect(snapshot.assignments[0].git).toEqual({ repositories: 1, worktrees: 0 });
      expect(tracker.repositories(assignment.id)).toMatchObject([
        {
          id: repository_id,
          path: realpathSync(checkout),
          role: 'Backend',
          runId: run_id,
        },
      ]);
      expect(JSON.stringify(snapshot)).not.toContain('assigned checkout');
      expect(snapshot.runs).toMatchObject([
        { id: run_id, taskId: assignment.id, sessionId: 'codex-session', stage: 'reviewing' },
      ]);
      expect(snapshot.sessions).toMatchObject([
        { state: 'idle', project: 'workspace', cwd: '/private/team/workspace' },
      ]);
      expect(JSON.stringify(snapshot)).not.toContain('hidden-value');
      const task = await client.callTool({
        name: 'get_task',
        arguments: { task_id: assignment.id },
      });
      const list = await client.callTool({ name: 'list_tasks', arguments: {} });
      expect(task.isError).toBeFalsy();
      expect(list.isError).toBeFalsy();
      expect(JSON.stringify([task, list, snapshot.events, snapshot.attention])).not.toContain(
        '/private/team',
      );
    } finally {
      tracker.close();
    }
    for (const file of readdirSync(data))
      expect(readFileSync(join(data, file)).includes('hidden-value')).toBe(false);
    cli('uninstall');
    expect(readFileSync(join(home, 'config.toml'), 'utf8')).not.toContain('agent_control_center');
    expect(cli('uninstall')).toContain('No changes needed.');
  } finally {
    await client.close();
    rmSync(temp, { recursive: true, force: true });
  }
}, 30_000);

it('returns no permission decision if the data directory is unavailable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'acc-unavailable-'));
  try {
    const file = join(dir, 'not-a-folder');
    writeFileSync(file, 'original');
    const result = execFileSync(
      process.execPath,
      ['--import', 'tsx', 'packages/codex-hooks/handler.ts', file],
      {
        input: JSON.stringify({ session_id: 'abc', hook_event_name: 'PermissionRequest' }),
        encoding: 'utf8',
      },
    );
    expect(JSON.parse(result)).toEqual({});
    expect(readFileSync(file, 'utf8')).toBe('original');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
