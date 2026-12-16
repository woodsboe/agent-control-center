# Agent Control Center

A personal dashboard for local Codex assignments. It tracks execution independently from assignment stage and Jira status. Use the conversation links to answer questions and review work in Codex.

The [implementation plan](docs/implementation-plan.md) maps each part of the release to its acceptance checks.

## Run locally

Use Node 26 and pnpm 12 on macOS. Install dependencies once, then start the application.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open [the dashboard](http://127.0.0.1:4120). For a production build run `pnpm build` followed by `pnpm start`. Both servers bind to loopback. Keep the service private to this computer.

To connect Codex, follow [the tracking guide](docs/tracking.md). Use `pnpm tracker doctor` to verify local configuration. Live tracking starts with new events after the hooks have been reviewed in Codex. The Agents view includes sessions without registered assignments. A registration attaches to the session when Codex supplies the matching MCP receipt. Unmatched runs remain unassigned.

## Design system

Open the [editable Figma dashboard](https://www.figma.com/design/cROO6M74KCCcDe5ZXMvN5f/Agent-Control-Center?node-id=7-2) and run `pnpm storybook` to browse the [component catalog](http://127.0.0.1:6006) or [populated example](http://127.0.0.1:6006/?path=/story/screens-workspace--dashboard). No live Jira data or credentials are required by Storybook.

- Start with Figma variables and text styles. Map semantic names to the shared CSS custom properties in `src/styles/globals.css`. Check both themes.
- Keep reusable React Aria primitives in `src/components/ui` and compose them into patterns in `src/components/patterns`. Use CSS Modules. Keep domain state and data access out of primitives.
- Link new stories to their frame through `src/design/figma.ts`. Document intended use, states and keyboard behavior. Use deterministic examples and browser interaction tests. Keep screenshots, stories and sample records separate from live data.

## Read-only Jira Cloud

Create a [scoped API token](https://support.atlassian.com/atlassian-account/docs/manage-api-tokens-for-your-atlassian-account/) for Jira with only [`read:jira-work`](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-issueidorkey-get). In an interactive macOS terminal, use the browse URL of an issue you can view.

```sh
pnpm jira setup https://example.atlassian.net/browse/APP-123
pnpm jira check APP-123
```

Setup discovers the Cloud ID and asks for your Atlassian email. Paste the full token once at the hidden prompt. Never paste tokens into agent messages, tracked files or command arguments. Setup reads the issue before replacing a token, then checks that macOS Keychain stored the complete token before saving the connection settings. The optional `check` command repeats the read using the saved settings. Neither command creates an assignment or changes Jira.

For manual setup, run `pnpm jira setup` without a URL. Enter the HTTPS atlassian.net site, your email and the [Cloud ID](https://support.atlassian.com/jira/kb/retrieve-my-atlassian-sites-cloud-id/). Use `pnpm jira check` with an issue key to verify access.

In **Overview** or **Assignments**, choose **Add Jira issue**. Paste an issue key such as `APP-123` or an issue URL from the connected site and press Enter. The dashboard reads the issue before saving a local assignment. Pasting an existing issue opens its assignment. Adding an issue leaves Jira unchanged and starts no agent. When Codex registers work under the same key, its run joins the assignment.

Choose **Start in Codex** on an unstarted issue or in its assignment details. The [desktop app link](https://learn.chatgpt.com/docs/app/commands#chats) opens a draft with the Jira key, synced summary and URL, and instructions to join the existing local assignment by ID. Choose the project, review the draft and send it in Codex. If your browser blocks the link, use **Copy prompt** in the details and paste it into a new Codex chat. Opening a draft creates no run. With [tracking](docs/tracking.md) enabled, the conversation appears once Codex registers the work and the hook receives its receipt. Use **Open in Codex** to resume a linked conversation.

Open Settings to refresh manually. While connected, the dashboard picks up new linked keys within five seconds and rechecks previously seen keys every five minutes. Failed updates retain cached details. To rotate the token, repeat setup. To disconnect, stop the server, remove the local jira.json and remove the matching agent-control-center.jira item from Keychain Access. Remove the local database separately if cached records must also be erased.

## Data and APIs

The local data directory defaults to `~/Library/Application Support/Agent Control Center`. SQLite stores summaries, issue metadata and links in plain text. Protect it like your local work files. Use `ACC_DATA_DIR` consistently for the installer, hook handlers and web server. The default 90-day history retention applies on database open. `ACC_RETENTION_DAYS` sets an alternative when inherited by those processes. Assignments, session summaries, open requests and deliverables persist.

The browser uses `GET /api/events` for current snapshots and changes. Reconnection supplies the latest full state. Use `/api/snapshot`, `/api/assignments`, `/api/sessions`, `/api/attention` and `/api/history` for JSON reads. History includes the 200 latest events. Use `/api/history?taskId=<UUID>` or MCP `get_task` to see the last 200 events for one assignment, even after they leave the global feed.

`POST /api/jira/issues` accepts JSON such as `{"issue":"APP-123"}` and returns the local assignment. A new assignment returns HTTP 201 and an existing assignment returns HTTP 200. `POST /api/jira/refresh` refreshes the local cache. Jira receives GET requests only. Use the local MCP tools to report progress. The server requires a local Host and same-origin browser requests.

For consistent backups, use SQLite's online backup while the tracker is active. Set the destination to a private directory outside the repository.

```sh
sqlite3 "$HOME/Library/Application Support/Agent Control Center/tracker.sqlite3" ".backup '$HOME/agent-control-center-backup.sqlite3'"
```

Back up before upgrades. On startup, versioned migrations run transactionally. To restore, stop the web service and Codex, preserve the current database and its WAL files separately, then restore the backup under the original filename with no stale sidecar files. Jira credentials remain in Keychain.

## Verification

```sh
pnpm exec playwright install chromium
pnpm check
```

If Chrome is already installed, use `PW_CHANNEL=chrome pnpm check`. The checks cover TypeScript, unit and integration tests, Storybook browser tests with accessibility failures enabled, static Storybook and Next.js builds, and Playwright against an isolated production server on port 4129. The tests use temporary workspaces and simulated Jira responses.
