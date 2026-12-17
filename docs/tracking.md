# Local Codex tracking

The dashboard, hook process and stdio MCP server use the same local SQLite database. Closing the dashboard leaves tracking active. It covers future events in **local** Codex Desktop and CLI sessions configured on this host. It cannot discover historical conversations, remote Work Cloud sessions or every hosted tool call.

## Opt in

Install project dependencies, then run these commands from a checkout you trust. Global hooks execute code from this checkout in all local projects. Inspect changes to the integration before updating it.

```sh
pnpm tracker install --dry-run
pnpm tracker install
pnpm tracker doctor
```

By default, the installer uses `~/.codex`. Set `CODEX_HOME` to target a different Codex home. It preserves unrelated hook handlers and MCP servers, adds the `agent_control_center` stdio server in `config.toml`, and appends tracking guidance to the active global `AGENTS.md` or nonempty `AGENTS.override.md`. It leaves existing hook policy and trust decisions alone.

The installer records absolute Node, checkout, loader and data paths. Set `ACC_DATA_DIR` before installing and use the same directory for the dashboard. The default on macOS is `~/Library/Application Support/Agent Control Center`. Rerun installation after moving the checkout, changing Node or updating the loader path.

1. Restart local Codex. Review the handlers in **Settings → Hooks** on Desktop or **/hooks** in the CLI. Review again when Codex detects a changed definition.
2. Check **/mcp** for `agent_control_center`. If hooks are blocked by workspace policy, check with your administrator.
3. Start a new local conversation. Ask Codex to register a standalone task named “Tracking smoke test” and report its planning stage. Open the dashboard and check for one assignment linked to the active conversation. When the turn stops, the assignment should still be in planning.
4. Repeat in the other client. Test a genuine Jira key only if you intend to track that issue.

`pnpm tracker doctor` is read-only. It checks user configuration against the current installation paths. A clean check does not verify human trust, workspace policy or actual delivery. See the [Codex hook reference](https://learn.chatgpt.com/docs/hooks) and [MCP configuration](https://learn.chatgpt.com/docs/extend/mcp?surface=cli).

## Activity and progress

- Hooks capture session start and end, prompt submission, tool activity, permission requests, subagents, turn stops and interruptions. The tracker stores identifiers, timing, the absolute working directory, agent information and event metadata. Session paths are visible in local dashboard snapshots and the sessions API. Activity history and MCP tool responses omit these paths. Raw prompts, commands, results, assistant messages and transcripts are discarded. The tracker never decides permissions.
- When a request includes a tool ID, the matching tool completion clears it. If Codex omits the ID and only one permission is pending, the tracker looks for the completion of the tool that started just before the request. It also treats a new tool start by the same agent in the same turn as a sign that work resumed. Turn boundaries clear remaining permission notices. Codex remains the source of truth for approval decisions.
- Agents use `register_task` to create or join an assignment and receive a separate `run_id`. Reuse that run across follow-ups. A successful write returns a random receipt. The matching `PostToolUse` event links the run to the calling Codex session and subagent. Missing receipts leave the run unlinked until a later write can establish the link.
- Call `link_repository` once for each Git checkout used for the assignment. Supply `run_id`, the absolute folder `path` and an optional `role` such as Frontend or Backend. The tracker verifies the checkout locally and stores the checkout path, main repository path and Git status in SQLite. Repeated links to the same checkout preserve its original branch and commit. Assignment details show the paths. Snapshots include repository and worktree counts and an optional production summary. Activity history omits paths. Linking a local checkout does not enable provider requests. Configure [remote tracking](remote-tracking.md) from the dashboard.
- Agents report stage, progress, blockers and links explicitly. Keep summaries concise and avoid secrets or sensitive links. `complete_task` normally requests review. Set `confirmed` only after human acceptance. Stopping a turn never completes a task.
- Events can arrive late or be missed if Codex exits or the database is unavailable. The adapter skips events larger than 8 MiB to bound memory use. Tracking failures do not interrupt the assignment. Check the last activity time in the dashboard and verify permission requests in Codex.

## Recover session folders

The tracker matches a session’s latest reported working directory by exact path. It normalizes redundant separators and dot segments, preserves case, and leaves symbolic links distinct. Child agents have their own working directories.

After starting the updated tracker, run `pnpm tracker recover-folders --dry-run` to count older sessions with a matching path. Run `pnpm tracker recover-folders` to fill those missing paths. This optional command reads only the working directory for a matching thread or subagent ID in the local Codex metadata database (`state_5.sqlite` under `CODEX_HOME`). It skips mismatched folder names and existing paths. The command leaves Codex data and project assignments unchanged. Normal tracking does not depend on this database.

## Disable and recover

```sh
pnpm tracker uninstall --dry-run
pnpm tracker uninstall
```

Restart Codex after uninstalling. This removes managed commands and marked sections. Existing activity data stays on disk. Keep personal edits outside the marked sections.

Each write backs up existing affected files under `$CODEX_HOME/agent-control-center/backups/` with owner-only permissions. They may contain credentials, so keep them private. Setup validates the configuration before writing, replaces files atomically and attempts rollback if an update fails. If interrupted, compare the affected files with the printed backup directory and restore only missing entries. For a broken checkout, remove the hook handlers ending in `--acc-codex-hook` and the marked Agent Control Center sections in the global instructions and MCP configuration. Leave other handlers and servers in place.

## Automated verification

```sh
pnpm test tests/hooks.test.ts tests/hooks-mcp.test.ts
```

These tests use temporary Codex homes and databases. They run the generated command lines and connect an actual stdio client without changing active user configuration.
