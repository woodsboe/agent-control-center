import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { openTracker, toolSchemas } from '../tracker';
import { serverName } from '../codex-hooks/config';

const descriptions = {
  register_task:
    'Register or join one assignment. Retain the returned task_id and your own run_id for subsequent updates. For Git work, use link_repository for each relevant checkout.',
  link_repository:
    'Link a local Git checkout to your assignment using its absolute path and your run_id. Call once per relevant checkout. Optionally identify its role, such as Frontend or Backend.',
  update_stage: 'Set the lifecycle stage for your run, independently of Codex session activity.',
  update_progress:
    'Report a concise milestone, current activity, checklist, or next step for your run.',
  report_blocker:
    'Surface a blocker or question for human attention. Keep the returned blocker_id.',
  resolve_blocker: 'Resolve one blocker or question after it is addressed.',
  add_deliverable: 'Attach a labelled, shareable work link to your run. Omit private tokens.',
  complete_task: 'Submit your run for review. Only set confirmed after explicit human acceptance.',
  list_tasks: 'List assignments in the local tracker, including standalone work.',
  get_task: 'Get an assignment and its agent runs, history and deliverables by task_id.',
};

async function start() {
  const tracker = openTracker(process.argv[2]);
  const server = new McpServer(
    { name: serverName, version: '1.0.0' },
    {
      instructions:
        'Register substantive work once and reuse the run_id. Use link_repository once for each Git checkout you work in for the assignment. Skip repositories used only for reference. Use concise updates, never prompts, credentials, source or terminal output. Tracking is local and advisory. No tool approves Codex permissions or modifies Jira.',
    },
  );
  for (const name of Object.keys(toolSchemas) as (keyof typeof toolSchemas)[]) {
    const readOnlyHint = name === 'list_tasks' || name === 'get_task';
    server.registerTool(
      name,
      {
        description: descriptions[name],
        inputSchema: toolSchemas[name],
        annotations: { readOnlyHint, destructiveHint: false, openWorldHint: false },
      },
      async (input: unknown): Promise<CallToolResult> => {
        try {
          const result = await tracker.callTool(name, input);
          return {
            content: [{ type: 'text', text: JSON.stringify(result) }],
            structuredContent: { ...result },
          };
        } catch {
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: 'Update failed. Check IDs, run state, inputs and local tracker availability.',
              },
            ],
          };
        }
      },
    );
  }
  server.server.onclose = () => tracker.close();
  await server.connect(new StdioServerTransport());
}

start().catch(() => {
  console.error(
    'Cannot open Agent Control Center. Check your data directory and run pnpm tracker doctor.',
  );
  process.exitCode = 1;
});
