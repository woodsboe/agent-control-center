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

## Organize projects

Choose **Manage** beside **Projects** in the sidebar. Projects come from assignment names (including synced Jira project names) and **New project**. A Codex session by itself never adds a sidebar entry.

- Use **Hide** to remove a project from the sidebar and filter. Its work stays in **All projects**. Choose **Show** to bring it back.
- In the **…** menu, **Rename** and **Merge into…** keep assignment history and folder rules. Old names continue to route new assignments to the destination. Merging is permanent. These preferences stay local and leave Jira, Git and Codex unchanged.
- **Delete…** is available only when there are no assignments, including completed ones, and no assigned folders.

The sidebar lists project names only. In **Manage projects → Session folders**, select a project beside the full path or choose **Unassigned** to clear the rule. Assigning `/work/shop/src` leaves `/work/studio/src` and `/work/shop/src/tests` unchanged. Sessions linked to an assignment also appear under that assignment’s project.

Choose **Hide** beside a folder to remove that exact path from **Session folders**. The preference persists across restarts and new sessions. Its project assignment and session history stay intact. To bring it back, expand **Show hidden folders** and choose **Restore**.

Sessions without a recorded path stay in **Agents**. Their folders appear in **Manage projects** once Codex reports a full path. Older rules based on a folder name are inactive and can be removed. For older sessions, see [Recover session folders](docs/tracking.md#recover-session-folders).

See the [Figma design](https://www.figma.com/design/cROO6M74KCCcDe5ZXMvN5f/Agent-Control-Center?node-id=85-10285) and [interactive Storybook example](http://127.0.0.1:6006/?path=/story/screens-workspace--manage-projects).

## Complete an assignment

Open an assignment from **Overview** or **Assignments**, choose **Mark complete**, then confirm. The assignment leaves the active list. You can still find it in **Assignments** and see the completion in **History**.

This completes every local run, including unassigned registrations, and clears the assignment’s reviews, questions and blockers. It also works for Jira imports with no runs. Jira, running Codex sessions and permission requests stay unchanged. A new run or a change back to an active stage brings the assignment back to Overview.

## Local Git and terminals

Open **Git & deployments** to see linked pull requests and where each change has been deployed. The production summary counts services, so a second working folder for the same service doesn’t increase that count. Expand **Deployment details** to inspect the tracked commit, build and accounts used for verification. [View the Figma states](https://www.figma.com/design/cROO6M74KCCcDe5ZXMvN5f/Agent-Control-Center?node-id=120-11579).

Choose **Link repository** and paste an absolute path or a path beginning with `~/`. You can start in a subfolder. Git resolves the checkout root. Add an optional role such as Frontend or Backend and repeat for each relevant checkout. Expand **Local repositories** to inspect folders, open a terminal, or manage a local checkout. Worktrees share a repository panel with their main checkout. Independent clones count separately.

The **Git & deployments** tab checks local status on opening, on window focus, every 30 seconds while visible and when you choose **Refresh**. Ahead and behind counts use the last locally fetched upstream. The dashboard never fetches, changes branches or edits files. A branch switch preserves the original revision. If a folder disappears, its last recorded details remain available. **More… → Unlink checkout** removes the association and leaves the folder intact.

Choose **Settings → Developer tools** to select an installed terminal. Warp supports **New tab** and **New window**. iTerm2 and Terminal follow their app preferences. The choice is saved in this browser. **Test terminal** opens your home folder. Each checkout offers **Copy path** and **More…** for another terminal or Finder. Opening rechecks the saved checkout first.

For Codex-assisted linking, restart Codex to load the updated local MCP server. The server asks agents to use [`link_repository`](docs/tracking.md) for each relevant checkout. To update the managed instructions in your Codex home as well, run `pnpm tracker install --dry-run` followed by `pnpm tracker install` before restarting. Older assignments can be linked manually. Absolute paths and Git metadata are stored in the local database. Dashboard snapshots include repository and worktree counts and, when configured, the production summary.

## Remote Git and production

When a run registers a GitHub or Azure DevOps pull request as a deliverable, the dashboard matches it to a linked checkout by repository origin. Open **Git & deployments** to review the detected PR or choose between matches. Use **Reuse for this project folder** to share a deployment target across assignments and worktrees. [How PR detection and folder settings work](docs/remote-tracking.md#automatic-pull-request-tracking).

Choose **Track remote** on a linked checkout under **Local repositories**. Review the suggested GitHub or Azure DevOps URL and choose a pull request, a branch snapshot or a specific commit. Choose **Save and check** to start read-only tracking. The assignment shows review and CI status, the tracked revision, and separate production evidence for each service. Choose **Edit → Remove tracking** to keep just the local checkout.

Public GitHub works without setup. For private repositories across personal and organization accounts, open **Settings → Connections → GitHub → Add owner**. Add one [fine-grained token per GitHub owner](docs/remote-tracking.md#use-multiple-github-owners). Automatic selection uses the repository owner and then the default account. To override both, [choose a GitHub account for the project folder](docs/remote-tracking.md#choose-a-github-account-for-a-project-folder) in **Track remote** or **Edit**. The [provider setup guide](docs/remote-tracking.md) also covers Azure DevOps, Vercel and HTTPS version endpoints.

For [Azure DevOps and Vercel accounts](docs/remote-tracking.md#use-multiple-azure-devops-and-vercel-accounts), choose **Add organization** or **Add account** in **Settings → Connections**. Use **Manage** to rename a connection or change that provider’s default. Each repository card lists the Git and deployment accounts under **Deployment details**. You can override either one for a project folder and its linked worktrees.

For [Azure DevOps Releases](docs/remote-tracking.md#verify-azure-devops-releases), select a classic release pipeline, its build artifact and the environment that represents production. Each environment shows whether its deployment includes the tracked change. This also works for GitHub repositories built and released in Azure DevOps.

The dashboard only marks an assignment **Live** when fresh production checks cover every required service. A successful Azure release establishes **Deployed** for the selected production environment. Verifying live traffic requires Vercel or a version endpoint.

See the [Git & deployments design](https://www.figma.com/design/cROO6M74KCCcDe5ZXMvN5f/Agent-Control-Center?node-id=47-9172) and the [interactive stories](http://127.0.0.1:6006/?path=/story/patterns-git-deployments--multiple-services).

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

In **Overview** and **Assignments**, Jira rows show the last synced workflow status. Only **Release Candidate** gets a blue dot. Search for `Release Candidate` to find those assignments. The separate production label shows deployment evidence from Azure DevOps Releases, Vercel or a version endpoint. An issue can stay in Release Candidate after deployment.

Select **Release candidates awaiting production** below the filters to find Jira Release Candidates with at least one required revision still awaiting deployment. A check from the last ten minutes must show a pending, staging, in-progress, failed or rolled-back deployment for a verified revision. Missing tracking, unverified commits and expired checks cannot qualify an assignment. Both **Deployed** and **Live** count as deployed. Use **Assignments** to include locally completed work.

Choose **Start in Codex** on an unstarted issue or in its assignment details. The [desktop app link](https://learn.chatgpt.com/docs/app/commands#chats) opens a draft with the Jira key, synced summary and URL, and instructions to join the existing local assignment by ID. Choose the project, review the draft and send it in Codex. If your browser blocks the link, use **Copy prompt** in the details and paste it into a new Codex chat. Opening a draft creates no run.

With [tracking](docs/tracking.md) enabled, the conversation appears once Codex registers the work and the hook receives its receipt. Use **Open in Codex** on the session in **Overview** to resume it. Once a session is linked, **Start in Codex** and **Copy prompt** move into the [⋯ menu](https://www.figma.com/design/cROO6M74KCCcDe5ZXMvN5f/Agent-Control-Center?node-id=125-11805) in the assignment header. They stay there even after the session ends.

Open Settings to refresh manually. While connected, the dashboard picks up new linked keys within five seconds and rechecks previously seen keys every five minutes. Failed updates retain cached details. To rotate the token, repeat setup. To disconnect, stop the server, remove the local jira.json and remove the matching agent-control-center.jira item from Keychain Access. Remove the local database separately if cached records must also be erased.

## Data and APIs

The local data directory defaults to `~/Library/Application Support/Agent Control Center`. SQLite stores summaries, issue metadata and links in plain text. Protect it like your local work files. Use `ACC_DATA_DIR` consistently for the installer, hook handlers and web server. The default 90-day history retention applies on database open. `ACC_RETENTION_DAYS` sets an alternative when inherited by those processes. Assignments, session summaries, open requests and deliverables persist.

The browser uses `GET /api/events` for current snapshots and changes. Reconnection supplies the latest full state. Use `/api/snapshot`, `/api/assignments`, `/api/sessions`, `/api/attention` and `/api/history` for JSON reads. History includes the 200 latest events. Use `/api/history?taskId=<UUID>` or MCP `get_task` to see the last 200 events for one assignment, even after they leave the global feed.

`POST /api/assignments/complete` takes the assignment’s `taskId` and `updatedAt` in JSON and returns a fresh snapshot. If the assignment changed during confirmation, HTTP 409 asks the user to review it again. Retrying an already completed assignment leaves its history unchanged.

`POST /api/repositories` accepts a JSON `action`. Use `link`, `refresh`, `unlink` and `open` with the assignment’s `taskId`. Only `link` accepts a folder path. Opening and unlinking require an existing checkout ID. The `terminals` and `test` actions support Developer tools.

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

If Chrome is already installed, use `PW_CHANNEL=chrome pnpm check`. The checks cover TypeScript, unit and integration tests, Storybook browser tests with accessibility failures enabled, static Storybook and Next.js builds, and Playwright against an isolated production server on port 4129. The tests use temporary workspaces and simulated Jira, Git and deployment provider responses.
