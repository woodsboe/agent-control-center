'use client';
import { useId, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { Badge, Button, Select, TextField } from '@/components/ui';
import {
  githubCredential,
  githubDisplayName,
  githubRepositoryOwner,
  hasGitHubConnection,
  isGitHubDisplayName,
  normalizeGitHubOwner,
} from '@/domain/github';
import type { GitHubAccount, RemoteConnections } from '@/domain/remote';
import s from './remote.module.css';

function createTokenUrl(owner: string) {
  const params = new URLSearchParams({
    name: 'Agent Control Center · ' + owner,
    target_name: owner,
    contents: 'read',
    metadata: 'read',
    pull_requests: 'read',
    actions: 'read',
  });
  return 'https://github.com/settings/personal-access-tokens/new?' + params;
}

function Command({
  action,
  owner,
  identity = owner ? '@' + owner : 'default token',
}: {
  action: 'setup' | 'remove';
  owner?: string;
  identity?: string;
}) {
  const value = 'pnpm remote ' + action + ' github' + (owner ? ' ' + owner : '');
  const [feedback, setFeedback] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback('Copied');
    } catch {
      setFeedback('Select and copy the command manually.');
    }
  }
  return (
    <div className={s.heading}>
      <code className={s.command}>{value}</code>
      <Button
        size="sm"
        variant="secondary"
        aria-label={'Copy ' + action + ' command for ' + identity}
        onPress={copy}
      >
        Copy
      </Button>
      {feedback && (
        <span className={s.small} role="status">
          {feedback}
        </span>
      )}
    </div>
  );
}

function AddOwner({ owners }: { owners: string[] }) {
  const [input, setInput] = useState('');
  const owner = normalizeGitHubOwner(input.trim().replace(/^@/, ''));
  const error = !input.trim()
    ? ''
    : !owner
      ? 'Enter a GitHub username or organization name, such as studio-north.'
      : owners.includes(owner)
        ? '@' + owner + ' is already configured. Use Manage to replace its token.'
        : '';
  return (
    <div className={s.panel + ' ' + s.inset}>
      <TextField
        autoFocus
        label="GitHub username or organization"
        placeholder="studio-north"
        autoComplete="off"
        spellCheck="false"
        value={input}
        onChange={setInput}
        validationBehavior="aria"
        errorMessage={error}
      />
      {owner && !error && (
        <>
          <a href={createTokenUrl(owner)} target="_blank" rel="noreferrer">
            Create a fine-grained token <ExternalLink size={12} aria-hidden />
          </a>
          <span className={s.small}>
            Run this in the dashboard project. Paste the token only at the hidden terminal prompt,
            then choose Refresh.
          </span>
          <Command key={owner} action="setup" owner={owner} />
        </>
      )}
    </div>
  );
}

type Rename = (owner: string | null, name: string | null) => Promise<void>;
type Saving = 'name' | 'default' | undefined;

function DefaultAction({
  clear,
  saving,
  change,
}: {
  clear: boolean;
  saving: Saving;
  change: () => Promise<void>;
}) {
  const hint = useId();
  const [error, setError] = useState('');
  async function submit() {
    if (saving) return;
    setError('');
    try {
      await change();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : 'Could not change the default account. Try again.',
      );
    }
  }
  return (
    <>
      <div className={s.inline}>
        <Button
          size="sm"
          variant="secondary"
          aria-describedby={hint}
          isDisabled={saving === 'name'}
          aria-busy={saving === 'default'}
          aria-disabled={!!saving}
          onPress={submit}
        >
          {saving === 'default' ? 'Saving…' : clear ? 'Clear default' : 'Make default'}
        </Button>
        <span className={s.small} id={hint}>
          {clear
            ? 'Use public access when no owner matches.'
            : 'Use this token when no owner matches.'}
        </span>
      </div>
      {error && (
        <span role="alert" className={s.error}>
          {error}
        </span>
      )}
    </>
  );
}

function DisplayNameEditor({
  label,
  name,
  saving,
  save,
}: {
  label: string;
  name?: string;
  saving: Saving;
  save: (value: string | null) => Promise<void>;
}) {
  const hint = useId();
  const busy = !!saving;
  const [input, setInput] = useState(name ?? '');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const value = input.trim();
  const invalid = !!value && !isGitHubDisplayName(value);
  const unchanged = value === (name ?? '');
  async function submit() {
    if (busy || invalid || unchanged) return;
    setError('');
    try {
      await save(value || null);
      setInput(value);
      setSaved(true);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : 'Could not save the display name. Try again.',
      );
    }
  }
  return (
    <form
      className={s.group}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className={s.rename}>
        <TextField
          label="Display name"
          aria-describedby={hint}
          placeholder={label}
          maxLength={64}
          autoComplete="off"
          spellCheck="false"
          value={input}
          isReadOnly={busy}
          onChange={(next) => {
            setInput(next);
            setSaved(false);
            setError('');
          }}
          validationBehavior="aria"
          errorMessage={invalid ? 'Use a single line of text without credentials.' : undefined}
        />
        <Button
          type="submit"
          size="sm"
          isDisabled={busy || invalid || unchanged}
          aria-busy={saving === 'name'}
        >
          {saving === 'name' ? 'Saving…' : 'Save name'}
        </Button>
      </div>
      <span id={hint} className={s.small}>
        Clear the field and save to restore “{label}”.
      </span>
      {error && (
        <span role="alert" className={s.error}>
          {error}
        </span>
      )}
      {saved && (
        <span role="status" className={s.small}>
          {value ? 'Name saved.' : 'Original name restored.'}
        </span>
      )}
    </form>
  );
}

export function GitHubOwners({
  settings,
  rename,
  setDefault,
  saving,
}: {
  settings: RemoteConnections;
  rename: Rename;
  setDefault: (owner: string | null) => Promise<void>;
  saving: Saving;
}) {
  const owners = settings.githubOwners ?? [];
  // A missing owner identifies the original, unscoped Keychain entry.
  const entries = settings.github ? [...owners, undefined] : owners;
  const [expanded, setExpanded] = useState<string>();
  const closeButton = useRef<HTMLButtonElement>(null);
  const busy = !!saving;
  const adding = expanded === 'add';
  async function changeDefault(owner: string | null) {
    await setDefault(owner);
    // With an original token the active row loses its Make default button.
    if (settings.github) requestAnimationFrame(() => closeButton.current?.focus());
  }
  return (
    <div className={s.owners}>
      <div className={s.heading}>
        <div className={s.inline}>
          <strong>GitHub</strong>
          {!entries.length && <Badge dot>Public only</Badge>}
        </div>
        <Button
          size="sm"
          variant={adding ? 'ghost' : 'secondary'}
          aria-expanded={adding}
          isDisabled={busy}
          onPress={() => setExpanded(adding ? undefined : 'add')}
        >
          {adding ? 'Cancel' : 'Add owner'}
        </Button>
      </div>
      <div className={s.small}>
        {settings.github || settings.githubDefaultOwner
          ? 'Repositories without a matching owner use the default token.'
          : 'Add a username or organization for private repositories.'}
      </div>
      {adding && <AddOwner owners={owners} />}
      {entries.length > 0 && (
        <div className={s.panel + ' ' + s.inset}>
          {entries.map((owner) => {
            const key = owner ? '@' + owner : 'original';
            const isDefault = owner === settings.githubDefaultOwner;
            const label = owner ? key : isDefault ? 'Default token' : 'Original token';
            const managing = expanded === key;
            const name = githubDisplayName(settings, owner ?? null);
            return (
              <div key={key} className={s.owners}>
                <div className={s.heading}>
                  <div className={s.inline} aria-live="polite" aria-atomic="true">
                    <div className={s.group}>
                      <strong>{name ?? label}</strong>
                      {name && <span className={s.small}>{label}</span>}
                    </div>
                    <Badge dot tone="success">
                      {isDefault ? 'Default' : 'Configured'}
                    </Badge>
                  </div>
                  <Button
                    ref={managing ? closeButton : undefined}
                    size="sm"
                    variant="ghost"
                    aria-expanded={managing}
                    isDisabled={busy}
                    aria-label={
                      (managing ? 'Close' : 'Manage') + ' ' + (name ? name + ' · ' : '') + label
                    }
                    onPress={() => setExpanded(managing ? undefined : key)}
                  >
                    {managing ? 'Close' : 'Manage'}
                  </Button>
                </div>
                {managing && (
                  <>
                    {(!isDefault || !settings.github) && (
                      <DefaultAction
                        clear={isDefault}
                        saving={saving}
                        change={() => changeDefault(isDefault ? null : (owner ?? null))}
                      />
                    )}
                    <DisplayNameEditor
                      label={label}
                      name={name}
                      saving={saving}
                      save={(value) => rename(owner ?? null, value)}
                    />
                    <span className={s.small}>Replace the token</span>
                    <Command action="setup" owner={owner} identity={label} />
                    <span className={s.small}>Remove the local connection</span>
                    <Command action="remove" owner={owner} identity={label} />
                    <span className={s.small}>
                      Run the command in the dashboard project, then choose Refresh.
                    </span>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function githubPreview(url: string, settings?: RemoteConnections) {
  const owner = githubRepositoryOwner(url.trim());
  if (!owner || !settings) return;
  const route = githubCredential(settings, owner);
  if (route.kind === 'public') return 'Next check · Public access';
  const scoped = route.kind === 'owner';
  const name = githubDisplayName(settings, scoped ? route.owner : null);
  const identity = scoped ? '@' + route.owner : 'Default token';
  const label = name
    ? name + ' · ' + identity
    : scoped
      ? identity + ' token'
      : 'Default GitHub token';
  const fallback = scoped && route.owner !== owner;
  return 'Next check · ' + label + (fallback ? ' (default)' : '');
}

export function GitHubAccountPicker({
  mainPath,
  settings,
  account,
  preview,
  busy,
  onChange,
}: {
  mainPath: string;
  settings: RemoteConnections;
  account?: GitHubAccount;
  preview?: string;
  busy: boolean;
  onChange: (choice: GitHubAccount | null) => void;
}) {
  const hint = useId();
  const missing = account && !hasGitHubConnection(settings, account.owner);
  const owners: (string | null)[] = [...(settings.githubOwners ?? [])];
  if (settings.github) owners.push(null);
  if (missing) owners.push(account.owner);
  // Keep the two special choices distinct from GitHub owners with the same names.
  const key = (owner: string | null) => (owner === null ? 'original' : '@' + owner);
  const options = owners.map((owner) => {
    const name = githubDisplayName(settings, owner);
    const identity = owner === null ? 'Original token' : '@' + owner;
    const unavailable = !!missing && account.owner === owner;
    return {
      id: key(owner),
      label: (name ? name + ' · ' : '') + identity + (unavailable ? ' (unavailable)' : ''),
      isDisabled: unavailable,
    };
  });
  return (
    <div className={s.group}>
      <Select
        label="GitHub account"
        hideLabel={false}
        aria-describedby={hint}
        isDisabled={busy}
        isInvalid={!!missing}
        validationBehavior="aria"
        options={[{ id: 'auto', label: 'Automatic' }, ...options]}
        value={account ? key(account.owner) : 'auto'}
        onChange={(id) =>
          onChange(id === 'auto' ? null : { owner: id === 'original' ? null : id.slice(1) })
        }
      />
      <div id={hint} className={s.group}>
        {missing && (
          <span className={s.error} role="alert">
            Choose another account or Automatic before saving.
          </span>
        )}
        {!account && (
          <span className={s.small} aria-live="polite">
            {preview}
          </span>
        )}
        <span className={s.small}>Applies to {mainPath} and its worktrees.</span>
      </div>
    </div>
  );
}
