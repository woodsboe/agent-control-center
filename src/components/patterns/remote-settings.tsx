'use client';
import { useEffect, useId, useState } from 'react';
import { Badge, Button, Checkbox, Select, TextField } from '@/components/ui';
import { githubRepositoryOwner, hasGitHubConnection } from '@/domain/github';
import {
  azureOrganization,
  hasProviderConnection,
  providerAccess,
} from '@/domain/provider-accounts';
import {
  providers,
  type AccountChanges,
  type AccountProvider,
  type DeploymentConfig,
  type Provider,
  type ProviderAccount,
  type RemoteClient,
  type RemoteConfig,
  type RemoteConnections,
  type RemoteState,
} from '@/domain/remote';
import type { Checkout } from '@/domain/repositories';
import { AzureReleaseFields, type ReleaseSelection } from './azure-release-fields';
import { AccountPicker, ProviderAccounts, githubPreview } from './provider-accounts';
import { AccountLine } from './production-status';
import s from './remote.module.css';

function useConnections(client: RemoteClient) {
  const [values, setValues] = useState<RemoteConnections>();
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    client
      .connections(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setValues(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('Could not read the connection settings.');
      });
    return () => controller.abort();
  }, [client, version]);
  function refresh() {
    setError('');
    setValues(undefined);
    setVersion(version + 1);
  }
  return { values, error, refresh, setValues };
}

export function Connections({ client }: { client: RemoteClient }) {
  const { values, error, refresh, setValues } = useConnections(client);
  const [saving, setSaving] = useState<{ provider: Provider; field: 'name' | 'default' }>();
  async function save(
    provider: Provider,
    field: 'name' | 'default',
    result: Promise<RemoteConnections>,
  ) {
    setSaving({ provider, field });
    try {
      setValues(await result);
    } finally {
      setSaving(undefined);
    }
  }
  return (
    <section className={s.panel + ' ' + s.connections}>
      <div className={s.heading}>
        <h2>Connections</h2>
        <Button size="sm" variant="ghost" isDisabled={!!saving} onPress={refresh}>
          Refresh
        </Button>
      </div>
      <div className={s.small}>Read-only access. Tokens stay in macOS Keychain.</div>
      {error && <span role="alert">{error}</span>}
      {!error && !values && <span role="status">Checking connections…</span>}
      {values && (
        <>
          {providers.map((provider) => (
            <ProviderAccounts
              key={provider}
              provider={provider}
              settings={values}
              saving={saving && (saving.provider === provider ? saving.field : 'other')}
              rename={(owner, name) =>
                save(
                  provider,
                  'name',
                  provider === 'github'
                    ? client.renameGithub(owner, name)
                    : client.renameProvider(provider, owner, name),
                )
              }
              setDefault={(owner) =>
                save(
                  provider,
                  'default',
                  provider === 'github'
                    ? client.setGithubDefault(owner)
                    : client.setProviderDefault(provider, owner),
                )
              }
            />
          ))}
          <div className={s.heading}>
            <div className={s.group}>
              <strong>Version endpoints</strong>
              <code>{'pnpm remote allow <https-url>'}</code>
            </div>
            <Badge dot tone={values.endpoints.length ? 'success' : 'neutral'}>
              {values.endpoints.length} allowed
            </Badge>
          </div>
        </>
      )}
    </section>
  );
}

type FormProps = {
  item: Checkout;
  client: RemoteClient;
  state?: RemoteState;
  pending: boolean;
  save: (
    config?: RemoteConfig,
    options?: AccountChanges & { reuseDeployment?: boolean },
  ) => Promise<void>;
  cancel: () => void;
};
const options = [
  { id: 'unconfigured', label: 'Set up later' },
  { id: 'vercel', label: 'Vercel' },
  { id: 'azure-releases', label: 'Azure DevOps Releases' },
  { id: 'custom', label: 'Version endpoint' },
  { id: 'none', label: 'No deployment required' },
];

function providerPreview(settings: RemoteConnections, provider: AccountProvider, match?: string) {
  const access = providerAccess(settings, provider, match);
  if (!('owner' in access)) return 'Next check · No matching account or default';
  const name = access.name ? access.name + ' · ' : '';
  return (
    'Next check · ' +
    name +
    (access.owner ?? 'Original token') +
    (access.source === 'default' ? ' (default)' : '')
  );
}

export function RemoteForm({ item, client, state, save, cancel, pending }: FormProps) {
  const config = state?.config;
  const previous = config?.deployment ?? state?.folderDeployment;
  const vercel = previous?.provider === 'vercel' ? previous : undefined;
  const releases = previous?.provider === 'azure-releases' ? previous : undefined;
  const initialUrl = config?.url ?? state?.suggestion?.url ?? '';
  const [url, setUrl] = useState(initialUrl);
  const prChoices = url.trim() === initialUrl ? state?.prChoices : undefined;
  const [mode, setMode] = useState(
    config?.pr || prChoices?.length ? 'pr' : config?.trackBranch ? 'branch' : 'commit',
  );
  const [repin, setRepin] = useState(false);
  const [pr, setPR] = useState(String(config?.pr ?? state?.git?.pr?.number ?? ''));
  const [branch, setBranch] = useState((config ? config.branch : item.originalBranch) ?? '');
  const [sha, setSha] = useState(
    (config
      ? config.commit
      : item.originalBranch === item.branch
        ? item.commit
        : item.originalCommit) ?? '',
  );
  const [source, setSource] = useState<string>(previous?.provider ?? 'unconfigured');
  const canReuse = source !== 'unconfigured' && source !== 'none';
  const [reuse, setReuse] = useState(state?.reuseDeployment ?? true);
  const reuseHint = useId();
  const [project, setProject] = useState(vercel?.projectId ?? '');
  const [team, setTeam] = useState(vercel?.teamId ?? '');
  const [domain, setDomain] = useState(vercel?.domain ?? '');
  const [endpoint, setEndpoint] = useState(
    previous?.provider === 'custom' ? previous.endpoint : '',
  );
  const [submitting, setSubmitting] = useState(false);
  const busy = submitting || pending;
  const [remove, setRemove] = useState(false);
  const [error, setError] = useState('');
  const connections = useConnections(client);
  const [changes, setChanges] = useState<AccountChanges>({});
  const organization = azureOrganization(url.trim());
  const [releaseOrg, setReleaseOrg] = useState(releases?.organization ?? organization ?? '');
  const [releaseProject, setReleaseProject] = useState(
    () =>
      releases?.project ??
      (organization ? decodeURIComponent(new URL(url.trim()).pathname.split('/')[2]) : ''),
  );
  const [pipeline, setPipeline] = useState<ReleaseSelection | undefined>(releases);
  const azureReleases = source === 'azure-releases';
  const pinned =
    config?.trackBranch && !repin && config.branch === branch.trim() && config.url === url.trim()
      ? config.commit
      : null;
  const gitProvider = githubRepositoryOwner(url.trim())
    ? 'github'
    : organization
      ? 'azure'
      : undefined;
  const settings = connections.values;
  const active: Provider[] = gitProvider ? [gitProvider] : [];
  if (source === 'vercel') active.push('vercel');
  if (azureReleases && gitProvider !== 'azure') active.push('azure');
  function selection(provider: Provider): ProviderAccount | undefined {
    const key = `${provider}Account` as const;
    return changes[key] === undefined ? state?.[key] : (changes[key] ?? undefined);
  }
  const needsAccount = active.some((provider) => {
    if (!settings) return true;
    const current = selection(provider);
    if (!current) return false;
    return provider === 'github'
      ? !hasGitHubConnection(settings, current.owner)
      : !hasProviderConnection(settings, provider, current.owner);
  });
  const releaseQuery = {
    organization: releaseOrg.trim(),
    project: releaseProject.trim(),
    azureAccount: selection('azure') ?? null,
  };
  const releaseAccess = providerAccess(
    settings,
    'azure',
    releaseQuery.organization,
    selection('azure'),
  );
  const canLoad = 'owner' in releaseAccess && !releaseAccess.unavailable;
  const incomplete =
    (mode === 'pr' && !!prChoices?.length && !pr.trim()) ||
    (azureReleases && (!canLoad || !pipeline?.artifactAlias || !pipeline.productionEnvironmentId));

  function changeRepository(value: string) {
    setUrl(value);
    if (url.trim() !== initialUrl || value.trim() === initialUrl) return;
    if (state?.detectedPr || prChoices?.length) setPR('');
    // A folder default applies only to the repository it was saved for.
    const inherited = state?.reuseDeployment || (!config && state?.folderDeployment);
    if (!inherited) return;
    setSource('unconfigured');
    setProject('');
    setTeam('');
    setDomain('');
    setEndpoint('');
    setReleaseOrg('');
    setReleaseProject('');
    setPipeline(undefined);
  }
  function accountPicker(provider: Provider) {
    if (!settings) return null;
    const account = selection(provider);
    const preview =
      provider === 'github'
        ? githubPreview(url, settings)
        : providerPreview(
            settings,
            provider,
            provider === 'azure' ? (organization ?? releaseQuery.organization) : team.trim(),
          );
    if (!account && !settings[provider] && !settings[`${provider}Owners`]?.length)
      return (
        <span className={s.small}>
          {provider === 'github'
            ? preview
            : 'Connect ' +
              (provider === 'azure' ? 'Azure DevOps' : 'Vercel') +
              ' in Settings → Connections.'}
        </span>
      );
    return (
      <AccountPicker
        key={provider}
        provider={provider}
        mainPath={item.mainPath}
        settings={settings}
        account={account}
        preview={preview}
        busy={busy}
        onChange={(next) => {
          setError('');
          if (provider === 'azure') setPipeline(undefined);
          setChanges((current) => ({ ...current, [`${provider}Account`]: next }));
        }}
      />
    );
  }
  const endpoints = connections.values?.endpoints ?? [];
  const selected = endpoints.includes(endpoint)
    ? endpoint
    : endpoint
      ? ''
      : endpoints.length === 1
        ? endpoints[0]
        : '';
  const input = { autoComplete: 'off', spellCheck: 'false' as const, isReadOnly: busy };

  async function submit() {
    if (busy || (!remove && (needsAccount || incomplete))) return;
    setError('');
    if (!remove) {
      if (!/^https:\/\/[^@/?#]+\/[^?#]+$/i.test(url.trim()))
        return setError('Use the HTTPS repository URL without credentials or query parameters.');
      if (mode === 'pr' && (!/^[1-9]\d*$/.test(pr.trim()) || !Number.isSafeInteger(Number(pr))))
        return setError('Enter the pull request number.');
      if (mode === 'commit' && !/^[0-9a-f]{40}$/i.test(sha.trim()))
        return setError('Enter the full 40-character commit SHA.');
      if (mode === 'branch' && !branch.trim()) return setError('Enter the remote branch name.');
      if (source === 'vercel' && (!project.trim() || !domain.trim()))
        return setError('Enter the project ID and production domain.');
      if (source === 'custom' && !selected) return setError('Choose an allowed version endpoint.');
    }
    const deployment: DeploymentConfig =
      azureReleases && pipeline
        ? {
            ...pipeline,
            provider: 'azure-releases',
            organization: releaseQuery.organization,
            project: releaseQuery.project,
          }
        : source === 'vercel'
          ? {
              provider: 'vercel',
              projectId: project.trim(),
              teamId: team.trim() || undefined,
              domain: domain.trim().toLowerCase(),
            }
          : source === 'custom'
            ? { provider: 'custom', endpoint: selected }
            : { provider: source === 'none' ? 'none' : 'unconfigured' };
    setSubmitting(true);
    try {
      await save(
        remove
          ? undefined
          : {
              url: url.trim(),
              deployment,
              ...(mode === 'pr'
                ? { pr: Number(pr), branch: null, commit: null }
                : mode === 'branch'
                  ? { trackBranch: true, branch: branch.trim(), commit: pinned }
                  : { branch: branch.trim() || null, commit: sha.trim().toLowerCase() }),
            },
        // Never send a hidden choice after switching Git hosts or deployment methods.
        remove
          ? undefined
          : {
              githubAccount: gitProvider === 'github' ? changes.githubAccount : undefined,
              azureAccount:
                gitProvider === 'azure' || azureReleases ? changes.azureAccount : undefined,
              vercelAccount: source === 'vercel' ? changes.vercelAccount : undefined,
              reuseDeployment: canReuse ? reuse : undefined,
            },
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to update tracking.');
      setSubmitting(false);
    }
  }

  return (
    <form
      className={s.panel + ' ' + s.grid}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <h4>Remote tracking</h4>
      {remove ? (
        <span>
          Remove remote tracking and saved checks for this checkout? Local Git tracking will stay
          linked.
        </span>
      ) : (
        <>
          <TextField
            {...input}
            autoFocus
            label="Repository URL"
            value={url}
            onChange={changeRepository}
            placeholder="https://github.com/owner/repository"
          />
          {active.length > 0 &&
            !settings &&
            (connections.error ? (
              <div className={s.inline}>
                <span role="alert">{connections.error}</span>
                <Button size="sm" type="button" variant="secondary" onPress={connections.refresh}>
                  Retry
                </Button>
              </div>
            ) : (
              <span className={s.small} role="status">
                Checking connections…
              </span>
            ))}
          {gitProvider && accountPicker(gitProvider)}
          <Select
            label="Track"
            hideLabel={false}
            value={mode}
            isDisabled={busy}
            onChange={setMode}
            options={[
              { id: 'pr', label: 'Pull request' },
              { id: 'branch', label: 'Branch snapshot' },
              { id: 'commit', label: 'Specific commit' },
            ]}
          />
          {mode === 'pr' ? (
            <div className={s.group}>
              <TextField
                {...input}
                label="Pull request number"
                value={pr}
                onChange={setPR}
                placeholder="284"
              />
              {!!prChoices?.length && (
                <div className={s.inline} role="group" aria-label="Pull requests from deliverables">
                  {prChoices.map((number) => (
                    <Button
                      key={number}
                      type="button"
                      size="sm"
                      variant="secondary"
                      isDisabled={busy}
                      onPress={() => setPR(String(number))}
                    >
                      PR #{number}
                    </Button>
                  ))}
                </div>
              )}
            </div>
          ) : mode === 'branch' ? (
            <>
              <TextField
                {...input}
                label="Branch"
                value={branch}
                onChange={setBranch}
                placeholder="release/summer"
                description={
                  pinned
                    ? 'Pinned to ' + pinned.slice(0, 7) + ' until you select a new tip.'
                    : 'Saving pins the latest remote commit. Later pushes won’t change this snapshot.'
                }
              />
              {pinned && (
                <div className={s.inline}>
                  <Button
                    size="sm"
                    type="button"
                    variant="secondary"
                    isDisabled={busy}
                    onPress={() => setRepin(true)}
                  >
                    Use latest tip
                  </Button>
                </div>
              )}
            </>
          ) : (
            <>
              <TextField {...input} label="Branch (optional)" value={branch} onChange={setBranch} />
              <TextField
                {...input}
                label="Commit SHA"
                value={sha}
                onChange={setSha}
                description="Tracking stays on this revision when your checkout changes."
              />
              {item.commit && item.commit !== sha && (
                <Button
                  size="sm"
                  variant="secondary"
                  isDisabled={busy}
                  onPress={() => {
                    setSha(item.commit!);
                    setBranch(item.branch || '');
                  }}
                >
                  Use current checkout
                </Button>
              )}
            </>
          )}
          <Select
            hideLabel={false}
            label="Production verification"
            options={options}
            value={source}
            onChange={setSource}
            isDisabled={busy}
          />
          {azureReleases && (
            <>
              <TextField
                {...input}
                label="Organization"
                placeholder="studio-north"
                value={releaseOrg}
                onChange={(next) => {
                  setReleaseOrg(next);
                  setPipeline(undefined);
                }}
              />
              <TextField
                {...input}
                label="Project"
                placeholder="North.Shop"
                value={releaseProject}
                onChange={(next) => {
                  setReleaseProject(next);
                  setPipeline(undefined);
                }}
              />
              {gitProvider !== 'azure' ? (
                accountPicker('azure')
              ) : (
                <AccountLine provider="azure" preview access={releaseAccess} />
              )}
              <AzureReleaseFields
                key={JSON.stringify(releaseQuery)}
                client={client}
                query={releaseQuery}
                value={pipeline}
                onChange={setPipeline}
                evidence={state?.deployment?.azureRelease}
                disabled={busy || !canLoad}
              />
            </>
          )}
          {source === 'vercel' && (
            <>
              <TextField
                {...input}
                label="Project ID"
                value={project}
                onChange={setProject}
                placeholder="prj_…"
              />
              <TextField
                {...input}
                label="Team ID (optional)"
                value={team}
                onChange={setTeam}
                placeholder="team_…"
              />
              {accountPicker('vercel')}
              <TextField
                {...input}
                label="Production domain"
                value={domain}
                onChange={setDomain}
                placeholder="www.example.com"
              />
            </>
          )}
          {source === 'custom' && (
            <>
              <Select
                hideLabel={false}
                label="Version endpoint"
                isDisabled={busy || !endpoints.length}
                options={endpoints.map((id) => ({ id, label: id }))}
                value={selected}
                placeholder="Select an allowed endpoint"
                onChange={setEndpoint}
              />
              <div className={s.small}>
                Only endpoints allowed on this Mac are available. Run{' '}
                <code>{'pnpm remote allow <https-url>'}</code> to add one.
              </div>
              <Button size="sm" variant="secondary" isDisabled={busy} onPress={connections.refresh}>
                Refresh endpoints
              </Button>
            </>
          )}
          {canReuse && (
            <div className={s.group}>
              <Checkbox
                isSelected={reuse}
                onChange={setReuse}
                isDisabled={busy}
                aria-describedby={reuseHint}
              >
                Reuse for this project folder
              </Checkbox>
              <span id={reuseHint} className={s.small}>
                Other assignments in this folder can reuse these deployment settings. Each PR is
                checked separately.
              </span>
            </div>
          )}
          {!active.length && connections.error && <span role="alert">{connections.error}</span>}
        </>
      )}
      {error && <span role="alert">{error}</span>}
      <div className={s.inline}>
        {remove && (
          <Button
            type="button"
            autoFocus
            variant="secondary"
            size="sm"
            isDisabled={busy}
            onPress={() => {
              setRemove(false);
              setError('');
            }}
          >
            Cancel
          </Button>
        )}
        <Button
          type="submit"
          size="sm"
          variant={remove ? 'danger' : 'primary'}
          isDisabled={busy || (!remove && (needsAccount || incomplete))}
          aria-busy={submitting}
        >
          {submitting
            ? remove
              ? 'Removing…'
              : 'Checking…'
            : remove
              ? 'Remove tracking'
              : 'Save and check'}
        </Button>
        {!remove && (
          <>
            <Button size="sm" type="button" variant="ghost" isDisabled={busy} onPress={cancel}>
              Cancel
            </Button>
            {config && (
              <Button
                size="sm"
                type="button"
                variant="ghost"
                isDisabled={busy}
                onPress={() => {
                  setRemove(true);
                  setError('');
                }}
              >
                Remove tracking
              </Button>
            )}
          </>
        )}
      </div>
    </form>
  );
}
