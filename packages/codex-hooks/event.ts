import { createHash, randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import type { HookEvent } from '../tracker';
import { hookEvents, serverName } from './config';

function object(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function identifier(value: unknown) {
  return typeof value === 'string' && /^[a-zA-Z0-9._:-]{1,256}$/.test(value) ? value : undefined;
}

function receiptIn(value: unknown) {
  const receipt = object(value).receipt;
  return typeof receipt === 'string' &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(receipt)
    ? receipt
    : undefined;
}

const writes = new Set(
  [
    'register_task',
    'link_repository',
    'update_stage',
    'update_progress',
    'report_blocker',
    'resolve_blocker',
    'add_deliverable',
    'complete_task',
  ].map((name) => 'mcp__' + serverName + '__' + name),
);

function readReceipt(tool: string | undefined, value: unknown) {
  if (!tool || !writes.has(tool)) return;
  const response = object(value);
  if (response.isError) return;
  const receipt = receiptIn(response.structuredContent);
  if (receipt) return receipt;
  // Some clients forward only MCP text content.
  if (!Array.isArray(response.content)) return;
  const block = object(response.content[0]);
  if (block.type !== 'text' || typeof block.text !== 'string') return;
  try {
    return receiptIn(JSON.parse(block.text));
  } catch {
    return;
  }
}

// Build a fresh allowlist. Do not retain the raw event, prompt, command, tool
// arguments, result, assistant text, absolute directory or transcript location.
export function parseHook(value: unknown, now = Date.now()): HookEvent | undefined {
  const raw = object(value);
  const event = identifier(raw.hook_event_name);
  const sessionId = identifier(raw.session_id);
  if (!event || !sessionId || !hookEvents.some((name) => name === event)) return;
  // Compaction can happen in the middle of a running turn.
  if (event === 'SessionStart' && raw.source === 'compact') return;
  const agentId = identifier(raw.agent_id);
  if ((event === 'SubagentStart' || event === 'SubagentStop') && !agentId) return;
  const turnId = identifier(raw.turn_id);
  const toolUseId = identifier(raw.tool_use_id);
  const toolName = identifier(raw.tool_name);
  // Retries of the same tool invocation should not add activity twice. Session
  // lifecycle and permission events can legitimately recur in the same turn.
  const toolEventId = (name: string) =>
    createHash('sha256')
      .update(JSON.stringify([name, sessionId, agentId, turnId, toolUseId]))
      .digest('hex');
  return {
    id: toolUseId ? toolEventId(event) : randomUUID(),
    preToolHookId: event === 'PostToolUse' && toolUseId ? toolEventId('PreToolUse') : undefined,
    event,
    sessionId,
    turnId,
    agentId,
    agentType: identifier(raw.agent_type),
    toolUseId,
    toolName,
    cwd: typeof raw.cwd === 'string' ? basename(raw.cwd).slice(0, 128) : undefined,
    receipt: event === 'PostToolUse' ? readReceipt(toolName, raw.tool_response) : undefined,
    at: new Date(now).toISOString(),
  };
}
