# Remote Git and production

## Read the assignment pane

**Git & deployments** lists tracked pull requests first, followed by other tracked branches and commits. Each card shows the repository link, review status and latest environment checks. Expand **Deployment details** on a card to see which revision was checked, the Git and deployment accounts, shared folder settings and any build links.

The summary counts a service once, even when several worktrees point to it. All required revisions for that service must be deployed. **Deployed** means the provider reported a production deployment. **Live** also requires evidence that production is serving the change. **Outstanding** marks a checked revision missing from an environment. **Pending** can mean the tracker is still waiting for a verifiable revision. Expired or failed checks show **Unknown** until verified again.

**Local repositories** groups checkouts by their main folder. Open it for Git status, paths, terminal actions and manual tracking. When another checkout in the same folder already tracks a deployment for that repository, an older unconfigured pin with no PR stays here. Its saved revision and settings are preserved.

## Automatic pull request tracking

Register a GitHub pull request or Azure Repos pull request URL with `add_deliverable` and link the checkout to the same assignment. Either can happen first. The dashboard checks existing assignments, including completed ones, on its background poll and when you open **Git & deployments** or choose **Refresh**.

The full repository origin must match. A checkout linked by the run that registered the PR takes priority. When several PRs match, open **Track remote** to choose a number. Use Tab and Enter to select a suggestion or enter the number yourself. If several checkouts are equally likely, set up the intended one manually. An existing tracking choice stays in place. **Remove tracking** also stops automatic linking for that checkout until you set it up again.

### Share a production target

Choose **Edit** on a detected PR and select Vercel, Azure DevOps Releases or an allowed version endpoint. Leave **Reuse for this project folder** checked and choose **Save and check**. Other assignments using the same repository URL and main checkout folder, including its worktrees, can now reuse that target. Changing the shared target clears previous checks for assignments following it. Each assignment checks its own revision. The folder's account choices still apply.

Clear the checkbox to keep a different target on one checkout. This leaves the folder default intact. A separate clone has its own settings. For existing mappings without a saved default, the dashboard uses a matching target only if all eligible configurations agree. **Set up later** and **No deployment required** never become folder defaults.

[View the Figma states](https://www.figma.com/design/cROO6M74KCCcDe5ZXMvN5f/Agent-Control-Center?node-id=109-11498) or [try the Storybook examples](http://127.0.0.1:6006/?path=/story/patterns-deliverable-tracking--multiple-pull-requests).

## Track an assignment

1. Open **Git & deployments** and link each local repository or worktree. Label checkouts by role, such as Frontend and Backend.
2. Choose **Track remote**. Review the suggested origin or enter the HTTPS repository URL without credentials. Suggestions come from local Git configuration.
3. Choose **Pull request** to follow a PR by number, **Branch snapshot** to pin the remote branch tip at save time or **Specific commit** to pin a full 40-character SHA. Editing a snapshot preserves its SHA unless you choose **Use latest tip**, change the branch or change the repository. For a specific commit, use **Edit → Use current checkout** to update the SHA.
4. Choose [Azure DevOps Releases](#verify-azure-devops-releases), [Vercel](#verify-vercel) or [Version endpoint](#verify-an-https-version-endpoint) for a deployed service. **Set up later** keeps the release unverified. Choose **No deployment required** only for work that needs no release, such as a documentation-only repository.
5. Choose **Save and check**. Repeat for each service. **Refresh** rechecks local Git and configured remotes. **Edit → Remove tracking** clears that checkout’s remote configuration and saved checks. Unlinking the checkout also clears them.

**Specific commit** uses the optional branch name to find a PR with the same source branch and head SHA. If the branch was reused, the match changes, or discovery is inconclusive, enter the PR number. A matched PR must merge before release verification can use its merge SHA. Choose **Pull request** for squash merges because the original branch tip may never appear in the target branch. **Branch snapshot** checks the pinned commit directly, even when the branch moves.

If GitHub [omits the merge commit from its REST response](https://docs.github.com/en/rest/about-the-rest-api/breaking-changes#version-2026-03-10), the dashboard uses the selected GitHub account to read it through GraphQL. This requires a connected account even for a public repository. If the merge commit cannot be verified, release tracking stays **Pending**. You can also track a known merge SHA as a **Specific commit** with the branch field empty.

Review status summarizes votes. Branch policies can impose other requirements. CI shows the latest matching GitHub Actions workflow or the most recent matching Azure pipeline among 100 recent repository builds. Optional checks may be absent when access is limited or no matching run is available.

## Connect providers on this Mac

Use **Settings → Connections** to see configured providers. Run the relevant commands from the dashboard project, with the same data directory as the running app. Enter each token at the hidden prompt. Keep tokens out of commands, URLs, chats and tracked files.

| Provider              | Setup command                               | Access used                                                                                                                                                                                                                                                                                                                                                      |
| --------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub.com            | `pnpm remote setup github <owner>`          | Public repositories can use anonymous access. For private repositories or higher limits, grant read access to Contents, [Pull requests](https://docs.github.com/en/rest/pulls/pulls) and [Actions](https://docs.github.com/en/rest/actions/workflow-runs) for the selected repositories.                                                                         |
| Azure DevOps Services | `pnpm remote setup azure <organization>`    | Grant [Build](https://learn.microsoft.com/en-us/rest/api/azure/devops/build/builds/get?view=azure-devops-rest-7.1) read access. Add [Code](https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-requests/get-pull-requests?view=azure-devops-rest-7.1) read for Azure Repos and [Release](#verify-azure-devops-releases) read for classic pipelines. |
| Vercel                | `pnpm remote setup vercel <team-id-or-key>` | The token must be able to read the project’s production alias, deployments and rolling release information.                                                                                                                                                                                                                                                      |

Setup verifies that macOS Keychain saved the complete token. **Configured** means the local connection was saved. **Save and check** tests provider access for the selected repository. Repeat setup to rotate a token. Use **Manage** for the exact setup and removal commands for each connection. Select **Refresh** after a change.

The dashboard stores connection flags, account identifiers, per-provider defaults, display names and approved version URLs in `remote.json` in its data directory. Each provider and account has a separate Keychain entry for that directory. The local SQLite database stores remote mappings and the latest evidence. Assignment lists receive only aggregate production status, counts and freshness. The dashboard uses read-only provider requests. Removing a local mapping leaves the repository, PR and deployment untouched.

### Use multiple GitHub owners

A repository’s owner is the first part after `github.com/`. For `https://github.com/studio-north/shop`, use `studio-north`. For a personal repository, use the account’s username. Repositories under the same owner share one token.

1. Open **Settings → Connections → GitHub → Add owner**. Enter the username or organization name.
2. Choose **Create a fine-grained token**. Review the resource owner and read-only permissions on GitHub, select the repositories to track and set an expiration. [GitHub’s token guide](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens) covers organization approval. Pending tokens can only read public resources.
3. Copy the generated command and run it in the dashboard project. Paste the token only at the hidden terminal prompt. Repeat for each owner. For example, these commands set up one personal account and two organizations.

```sh
pnpm remote setup github jules
pnpm remote setup github studio-north
pnpm remote setup github example
```

4. Choose **Refresh** in Connections. In **Git & deployments**, choose **Track remote** or **Edit**. For a GitHub URL, **GitHub account** shows the project’s selection. **Automatic** previews which connection the next check will use. Refresh an existing assignment to check immediately.

**Choose a default account.** In **Settings → Connections → GitHub**, choose **Manage** beside an account, then **Make default**. The **Default** badge moves to that account. When automatic selection finds no matching owner, the next check uses the default. The preview marks these matches with **(default)**. Changing the default leaves tokens, permissions and project choices intact.

**How automatic selection works.** Owner names match exactly, ignoring capitalization. If you choose `@jules` as the default, repositories under a configured `@studio-north` still use the `@studio-north` token for GitHub reads and commit comparisons. The selected token must have access to the repository. A missing, rejected or rate-limited token never triggers a retry with another account. A failed check hides earlier Live evidence for the affected service.

**Switch back.** If you configured a token with `pnpm remote setup github` without an owner, it starts as **Default token**. After you select an owner, it appears as **Original token**. Choose **Manage → Make default** on that entry to restore it. If you have only named owners, choose **Manage → Clear default** on the current default to use public access for unmatched repositories. Removing the selected owner restores the original token if present, or public access otherwise.

**Rename a connection.** Under **Settings → Connections → GitHub**, choose **Manage** beside an owner or **Default token**. Enter a **Display name** and choose **Save name** or press Enter. Clear the field and save to restore the original label. The name appears alongside the real owner or default label in Settings and in the repository preview. It stays local to this dashboard, survives token replacement and leaves repository matching unchanged. Removing a connection also clears its name.

**Replace or remove one owner.** Under **Manage**, repeat the owner’s setup command to replace its token. Use `pnpm remote remove github studio-north` to remove only that owner from this Mac. Automatic selection will use the default token if present, or anonymous access. Projects explicitly assigned to that account will report it as unavailable. To revoke the token on GitHub as well, delete it in GitHub settings.

See the [default account designs](https://www.figma.com/design/cROO6M74KCCcDe5ZXMvN5f/Agent-Control-Center?node-id=60-9572), [display name designs](https://www.figma.com/design/cROO6M74KCCcDe5ZXMvN5f/Agent-Control-Center?node-id=54-9515), [GitHub owner designs](https://www.figma.com/design/cROO6M74KCCcDe5ZXMvN5f/Agent-Control-Center?node-id=51-9319) and [interactive Storybook examples](http://127.0.0.1:6006/?path=/story/patterns-github-owners--make-default).

### Choose a GitHub account for a project folder

In **Git & deployments**, expand **Deployment details** on a repository card to see which GitHub connection the next check will use. **Project account** means the folder has an explicit choice. Otherwise, **Owner account** means the repository owner matched a saved connection, and **Default account** means the fallback applies. The label shows the saved display name and configured owner when available. It does not infer a login from the token.

**Public access** uses no token. A removed project account stays visible as **unavailable** until you change or restore it. Suggested repositories show a **Next check** preview. The **Checked** timestamp still refers to the last verification, even if the selected account has since changed.

1. In **Git & deployments**, choose **Track remote** or **Edit** for the checkout. Enter the GitHub repository URL. If you have no connections yet, [add a GitHub owner](#use-multiple-github-owners) first.
2. Under **GitHub account**, select a saved connection. Review the project folder shown beneath the picker and choose **Save and check**.
3. To remove the override, choose **Automatic** and save again. The preview shows the matching owner, default account or public access.

The selected connection takes priority over both owner matching and the default account. The dashboard stores its identifier in local SQLite by the main project folder. All assignments and linked worktrees for that folder share the choice. Separate clones of the same GitHub repository can use different accounts. Removing a tracking link preserves the folder preference. Other checkouts use the choice on their next check.

Changing the display name or replacing the token preserves the selection. If you remove a selected connection, checks stop until you reconnect it or save another choice. This also applies to the original token when explicitly selected. Azure DevOps uses its own connection.

See the [repository account designs](https://www.figma.com/design/cROO6M74KCCcDe5ZXMvN5f/Agent-Control-Center?node-id=65-9804), [project folder design](https://www.figma.com/design/cROO6M74KCCcDe5ZXMvN5f/Agent-Control-Center?node-id=62-9725) and [interactive account picker](http://127.0.0.1:6006/?path=/story/patterns-github-owners--project-override).

### Use multiple Azure DevOps and Vercel accounts

1. In **Settings → Connections**, choose **Azure DevOps → Add organization** or **Vercel → Add account**.
2. Enter the Azure DevOps organization from the repository URL, or the exact Vercel team ID from the deployment settings. You can also use a local Vercel key such as `personal` for an account you want to select manually or make the default.
3. Choose the token link, then copy and run the generated command in the dashboard project. Use a separate [Azure DevOps PAT](https://learn.microsoft.com/en-us/azure/devops/organizations/accounts/use-personal-access-tokens-to-authenticate?view=azure-devops) for each organization or a [Vercel access token](https://vercel.com/account/tokens) with access to the project. Enter the token only at the hidden prompt. Choose **Refresh** in Connections.

For example, the following commands connect two organizations, one team and a personal account.

```sh
pnpm remote setup azure studio-north
pnpm remote setup azure client
pnpm remote setup vercel team_Example
pnpm remote setup vercel personal
```

**Manage a connection.** Enter a **Display name** and choose **Save name**, or clear the field to restore the original label. Renaming a connection keeps its token and project choices. Run the setup command again to rotate a token. The removal command deletes just that local connection. For example, `pnpm remote remove vercel personal` leaves the team token intact.

**Change the default.** Each provider has its own **Make default** action. Existing tokens set up without an organization or key remain available as **Original token** and start as the default. Select **Make default** on the original token to restore it. With only named accounts, use **Clear default** to require an exact match or a project selection. Removing a named default restores the original token if present.

**Choose per project.** In **Git & deployments → Edit** or **Track remote**, select an **Azure DevOps account** for Azure Repos or Azure DevOps Releases. An explicit selection applies to both when used together. Choose **Vercel** for production verification to select a **Vercel account** independently of the Git host. **Save and check** applies each choice to the main project folder across assignments and linked worktrees. A separate clone keeps its own choices. Return either picker to **Automatic** to clear just that override.

**Automatic matching.** Azure DevOps matches the organization in the repository URL for Git and the configured release organization for deployments, ignoring capitalization. Vercel matches the exact, case-sensitive **Team ID**. An unmatched project uses that provider’s default. A local Vercel key never replaces the team ID sent to Vercel. Without a match or default, connect or select an account to verify access. A removed explicit selection appears as **unavailable**. The dashboard never retries with a different token after an access failure.

**Deployment details** shows the Git and deployment accounts the next check will use. **Checked** refers to the previous verification. See the [account designs](https://www.figma.com/design/cROO6M74KCCcDe5ZXMvN5f/Agent-Control-Center?node-id=120-11721) and [interactive examples](http://127.0.0.1:6006/?path=/story/patterns-provider-accounts--saved-accounts).

## Verify Azure DevOps Releases

Use this option for a **classic release pipeline** that deploys an Azure Pipelines build from GitHub or Azure Repos. YAML deployment jobs use a different model and are outside this check.

1. [Connect Azure DevOps](#use-multiple-azure-devops-and-vercel-accounts) with a PAT that can read [Release](https://learn.microsoft.com/en-us/rest/api/azure/devops/release/deployments/list?view=azure-devops-rest-7.1) and [Build](https://learn.microsoft.com/en-us/rest/api/azure/devops/build/builds/get?view=azure-devops-rest-7.1) in the relevant projects. Add **Code → Read** for Azure Repos. For private GitHub repositories, keep the [GitHub connection](#use-multiple-github-owners) for PR and commit checks.
2. In **Git & deployments → Track remote** or **Edit**, choose the revision to track. Under **Production verification**, choose **Azure DevOps Releases**.
3. Enter the organization and project from the Azure DevOps release URL. For `https://dev.azure.com/example/Commerce/_release`, enter `example` and `Commerce`. If you saved the PAT under a different name, select that **Azure DevOps account** explicitly.
4. Choose **Load pipelines** to read the project's [release definitions](https://learn.microsoft.com/en-us/rest/api/azure/devops/release/definitions/list?view=azure-devops-rest-7.1). Select the **Release pipeline**, the **Build artifact** produced from this repository and the **Production environment**. The production selection determines which environment counts toward the assignment summary.
5. Choose **Save and check**. Open the release link on an environment row or the build link under **Deployment details** to inspect the evidence in Azure DevOps. Use **Refresh** after a promotion.

Each row reflects the latest successful deployment and any relevant new attempt. For example, Integration can show **Released** while Preproduction is **Deploying** and Production is **Outstanding**.

- **Released** means the latest successful deployment used a build from this repository whose source commit is the tracked commit or a descendant.
- **Rolled back** means a previously verified deployment was replaced by a revision older than the tracked commit.
- **Unknown** means the dashboard could not verify the deployment. Check project access, the build artifact and the source repository.

A matching release in the selected production environment counts as **Deployed**. Use a [version endpoint](#verify-an-https-version-endpoint) to check which revision is serving requests.

Open PRs use the current **Branch head** from the PR. A push triggers a check of the new commit on the next refresh. After merge, the dashboard switches to the verified merge commit, including squash merges. A draft, a PR closed without merging or a missing merge commit cannot establish release evidence. **Branch snapshot** pins a specific revision independently of PR status. If GitHub reports that the repository or PR cannot be found, confirm the selected GitHub account can access that private repository. A successful Azure connection only verifies access to release and build data.

The check uses the latest successful deployment, one preceding success when available and previous evidence for this revision. It does not search the full release archive. An outstanding result alone cannot rule out a historical deployment.

See the [setup design](https://www.figma.com/design/cROO6M74KCCcDe5ZXMvN5f/Agent-Control-Center?node-id=77-10095), [environment results](https://www.figma.com/design/cROO6M74KCCcDe5ZXMvN5f/Agent-Control-Center?node-id=77-10425) and [interactive examples](http://127.0.0.1:6006/?path=/story/patterns-azure-devops-releases--released).

## Verify Vercel

Enter the project ID (`prj_…`), team ID when needed (`team_…`) and production hostname, such as `shop.example.com`. The dashboard resolves the [active alias](https://vercel.com/docs/rest-api/aliases/get-an-alias), checks the [deployment](https://vercel.com/docs/rest-api/deployments/list-deployments) belongs to that project and repository, and verifies its commit. Live requires a ready, promoted production deployment without an [active rolling release](https://vercel.com/docs/rest-api/rolling-release/get-the-active-rolling-release-information-for-a-project).

If a CLI deployment lacks native Git source information, supply trusted deployment metadata with `accRepository` set to the canonical HTTPS repository URL and `gitCommitSha` set to the full source SHA. Missing or conflicting source information prevents verification. Vercel verifies the release serving that domain. For per-feature enablement, use an endpoint that reports the feature state.

## Verify an HTTPS version endpoint

Use a trusted, public endpoint that reports the version currently serving requests. Approve its exact URL locally before selecting it on the checkout.

```sh
pnpm remote allow https://api.example.com/version
```

Return HTTP 200 with a fresh `application/json` response of at most 64 KiB. Match the repository URL saved on the checkout exactly. For example, a backend can return the following response.

```json
{
  "repository": "https://dev.azure.com/org/app/_git/api",
  "sha": "8b19c741dfb0132c3ad6551e56c0b12449bfa9f3",
  "environment": "production",
  "status": "live",
  "enabled": true,
  "deployedAt": 1797336000000
}
```

Use `production` or `staging` for the environment. Supported statuses are `live`, `deployed`, `deploying`, `failed` and `rolled_back`. Optional `enabled: false` keeps a live release at **Deployed** when the feature is off. Optional `deployedAt` uses Unix milliseconds.

Requests carry no credentials and follow no redirects. Use a public DNS name over standard HTTPS, without user information, query strings or fragments. The response must have an absent or zero `Age` header. Use `pnpm remote disallow https://api.example.com/version` to revoke approval.

## Read the result

- **Live** requires the tracked revision itself or a descendant verified by the Git provider, plus current production evidence. Ancestry alone cannot detect a later revert or prove end-user behavior. A successful build, preview or staging release does not establish production traffic.
- **Partially live** means some required services are live and others are pending or in progress. Failures, rollbacks and unknowns take precedence. Check individual service cards for details.
- Worktrees targeting the same repository and deployment destination count once. Each tracked revision for that service must be covered. Once tracking is enabled, other linked repositories without configuration count as unknown. Excluded services do not count toward the total.
- **Rolled back** can be reported explicitly by the version endpoint or inferred when a previously live change is replaced by an earlier ancestor.
- While a dashboard stream is connected, checks normally repeat every five minutes, including completed assignments. A failed verification immediately clears current live status. After ten minutes without fresh proof, verification expires even if the dashboard has disconnected. Check connection settings and use **Refresh** to retry.
