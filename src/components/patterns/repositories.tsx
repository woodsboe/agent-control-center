'use client';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Badge, Button, EmptyState, Menu, TextField } from '@/components/ui';
import {
  repositoryCount,
  revision,
  selectedTerminal,
  terminalNames,
  upstreamStatus,
  type RepositoryChange,
  type RepositoryState,
  type Checkout,
} from '@/domain/repositories';
import { remoteStaleMs, type RemoteState } from '@/domain/remote';
import { GitDisclosure } from './git-disclosure';
import type { Terminal } from '@/domain/git';
import type { Assignment } from '@/domain/types';
import type { DeveloperToolsProps } from './developer-tools';
import { ProductionStatus } from './production-status';
import { RemoteTracking, useRemoteTracking } from './remote-tracking';
import { TimeAgo } from './activity';
import s from './repositories.module.css';

type GitProps = Pick<DeveloperToolsProps, 'client' | 'preference'> & {
  now: number;
  task: Assignment;
};

function CheckoutDetails({
  checkout: item,
  remote,
  terminals,
  preference,
  client,
  now,
  first,
  unlink,
  disabled,
}: Omit<GitProps, 'task'> & {
  checkout: Checkout;
  remote?: ReactNode;
  terminals: Terminal[];
  first: boolean;
  unlink: () => void;
  disabled: boolean;
}) {
  const [confirm, setConfirm] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  // A fresh inspection supersedes feedback from actions on the previous checkout state.
  useEffect(() => {
    setFeedback('');
    setError('');
  }, [item.checkedAt, item.error]);
  const target = selectedTerminal(terminals, preference);
  const status = item.error
    ? 'Unavailable'
    : item.changed
      ? item.changed + (item.changed === 1 ? ' changed file' : ' changed files')
      : 'Clean';
  const unavailable =
    item.error === 'missing'
      ? 'Folder missing.'
      : item.error === 'invalid'
        ? 'Checkout no longer matches.'
        : 'Could not read this checkout.';
  const current = revision(item.branch, item.commit);
  const original = revision(item.originalBranch, item.originalCommit);
  async function copy() {
    setError('');
    setFeedback('');
    try {
      await navigator.clipboard.writeText(item.path);
      setFeedback('Path copied.');
    } catch {
      setError('Select the path above to copy it manually.');
    }
  }
  async function open(app: Terminal | 'finder') {
    if (opening || item.error) return;
    setOpening(true);
    setFeedback('');
    setError('');
    try {
      await client.open(item.taskId, item.id, app, preference.mode);
      setFeedback('Sent the folder to ' + (app === 'finder' ? 'Finder' : terminalNames[app]) + '.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not open this folder.');
    } finally {
      setOpening(false);
    }
  }
  return (
    <div className={s.checkout}>
      <div className={s.heading}>
        <div className={s.name}>
          {item.role && <span className={s.role}>{item.role}</span>}
          {first ? (
            <h4>{item.repository}</h4>
          ) : (
            <strong>{item.linked ? 'Linked worktree' : 'Main checkout'}</strong>
          )}
        </div>
        <Badge dot tone={item.error ? 'danger' : item.changed ? 'warning' : 'success'}>
          {status}
        </Badge>
      </div>
      <code className={s.revision} title={item.commit ?? undefined}>
        {current}
      </code>
      {original !== current && <span className={s.small}>When linked · {original}</span>}
      <span className={s.small} title="Compared with the last locally fetched upstream revision.">
        {upstreamStatus(item)}
      </span>
      {remote}
      <div className={s.location}>
        {first && <strong>{item.linked ? 'Linked worktree' : 'Main checkout'}</strong>}
        <code className={s.path}>{item.path}</code>
        {item.linked && <span className={s.small}>Main · {item.mainPath}</span>}
      </div>
      {item.error && <span role="alert">{unavailable} Showing the last known state.</span>}
      {confirm ? (
        <div className={s.stack}>
          <span>Unlink this checkout? The folder and its files will stay on disk.</span>
          <div className={s.actions}>
            <Button
              autoFocus
              size="sm"
              variant="secondary"
              isDisabled={disabled}
              onPress={() => setConfirm(false)}
            >
              Cancel
            </Button>
            <Button variant="danger" size="sm" isDisabled={disabled} onPress={unlink}>
              Unlink checkout
            </Button>
          </div>
        </div>
      ) : (
        <div className={s.actions}>
          {!item.error && target && (
            <Button size="sm" aria-busy={opening} onPress={() => open(target)}>
              {opening ? 'Opening…' : 'Open in ' + terminalNames[target]}
            </Button>
          )}
          <Button size="sm" variant="secondary" onPress={copy}>
            Copy path
          </Button>
          <Menu
            label="Checkout actions"
            trigger={
              <Button variant="ghost" size="sm" isDisabled={opening}>
                More…
              </Button>
            }
            items={[
              ...(!item.error
                ? [
                    ...terminals
                      .filter((id) => id !== target)
                      .map((id) => ({ id, label: 'Open in ' + terminalNames[id] })),
                    { id: 'finder', label: 'Reveal in Finder' },
                  ]
                : []),
              { id: 'unlink', label: 'Unlink checkout', isDisabled: disabled },
            ]}
            onAction={(id) =>
              id === 'unlink' ? setConfirm(true) : open(id as Terminal | 'finder')
            }
          />
        </div>
      )}
      {error && <span role="alert">{error}</span>}
      <span className={s.small}>
        {item.error ? 'Last checked' : 'Checked'} <TimeAgo time={item.checkedAt} now={now} />
        {now - item.checkedAt >= 60000 && ' ago'}
      </span>
      {feedback && (
        <span className={s.small} role="status">
          {feedback}
        </span>
      )}
    </div>
  );
}

// A second checkout can still be pinned to the original Git revision. Preserve
// its controls locally without presenting it as another deployment target.
function deploymentCards(groups: Map<string, Checkout[]>, remotes: Record<string, RemoteState>) {
  const prs: Checkout[] = [];
  const other: Checkout[] = [];
  for (const items of groups.values()) {
    const targets = new Set(
      items.flatMap((item) => {
        const config = remotes[item.id]?.config;
        return config &&
          config.deployment.provider !== 'none' &&
          config.deployment.provider !== 'unconfigured'
          ? [config.url.toLowerCase()]
          : [];
      }),
    );
    for (const item of items) {
      const state = remotes[item.id];
      const config = state?.config;
      if (config?.pr || (config && state.git?.pr && !state.git.ambiguous)) prs.push(item);
      else if (
        config
          ? config.deployment.provider !== 'unconfigured' || !targets.has(config.url.toLowerCase())
          : state?.prChoices?.length
      )
        other.push(item);
    }
  }
  return [...prs, ...other];
}

function localSummary(items: Checkout[], repositories: number) {
  const worktrees = items.filter((item) => item.linked).length;
  const changes = items.reduce((total, item) => total + (item.error ? 0 : (item.changed ?? 0)), 0);
  const missing = items.filter((item) => item.error).length;
  return [
    repositoryCount(repositories),
    worktrees && (worktrees === 1 ? '1 worktree' : worktrees + ' worktrees'),
    changes && (changes === 1 ? '1 changed file' : changes + ' changed files'),
    missing && missing + ' unavailable',
  ]
    .filter(Boolean)
    .join(' · ');
}

export function Repositories({ task, client, preference, now }: GitProps) {
  const [data, setData] = useState<RepositoryState>();
  const [error, setError] = useState('');
  const [folderError, setFolderError] = useState('');
  const [localOpen, setLocalOpen] = useState<boolean>();
  const root = useRef<HTMLDivElement>(null);
  const [adding, setAdding] = useState(false);
  const [path, setPath] = useState('');
  const [role, setRole] = useState('');
  const [pending, setPending] = useState<RepositoryChange['action']>();
  const request = useRef<{ controller: AbortController; automatic: boolean } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  function closeForm() {
    setAdding(false);
    setPath('');
    setRole('');
    setFolderError('');
    requestAnimationFrame(() => trigger.current?.focus());
  }
  const inspect = useCallback(
    async (change: RepositoryChange, automatic = false) => {
      // Let an explicit action supersede a slow background refresh.
      if (request.current) {
        if (automatic || !request.current.automatic) return;
        request.current.controller.abort();
      }
      const controller = new AbortController();
      request.current = { controller, automatic };
      if (!automatic) {
        setError('');
        setPending(change.action);
      }
      try {
        const result = await client.inspect(task.id, change, controller.signal);
        if (controller.signal.aborted) return;
        setData(result);
        setError('');
        if (change.action === 'link') {
          setLocalOpen(true);
          closeForm();
        }
        if (change.action === 'unlink') requestAnimationFrame(() => trigger.current?.focus());
      } catch (reason) {
        if (controller.signal.aborted) return;
        const message =
          reason instanceof Error ? reason.message : 'Unable to read local repositories.';
        if (change.action === 'link') setFolderError(message);
        else setError(message);
      } finally {
        if (request.current?.controller === controller) {
          setPending(undefined);
          request.current = null;
        }
      }
    },
    [client, task.id],
  );
  useEffect(() => {
    void inspect({ action: 'refresh' });
    const refresh = () => {
      if (!document.hidden) void inspect({ action: 'refresh' }, true);
    };
    const timer = setInterval(refresh, 30000);
    window.addEventListener('focus', refresh);
    return () => {
      request.current?.controller.abort();
      request.current = null;
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [inspect]);
  const tracking = useRemoteTracking(client.remote, task.id, data);
  const refreshing = pending === 'refresh' || tracking.pending === 'refresh';
  const busy = !!pending || !!tracking.pending;
  const groups = Map.groupBy(data?.repositories ?? [], (item) => item.mainPath);
  const remotes = tracking.details?.remotes ?? {};
  const cards = deploymentCards(groups, remotes);
  const cardIds = new Set(cards.map((item) => item.id));
  const openPRs = new Set(
    cards.flatMap((item) => {
      const { git, checkedAt, error, stale } = remotes[item.id];
      return git?.pr?.state === 'open' &&
        !git.ambiguous &&
        !error &&
        !stale &&
        checkedAt &&
        now - checkedAt < remoteStaleMs
        ? [git.pr.url]
        : [];
    }),
  ).size;
  const expanded =
    localOpen ?? (cards.length === 0 && (!client.remote || !!tracking.details || !!tracking.error));
  const summary = groups.size ? tracking.details?.summary : undefined;

  function remote(item: Checkout, local = false) {
    const state = remotes[item.id];
    if (!client.remote || !state) return null;
    return (
      <RemoteTracking
        item={item}
        now={now}
        local={local}
        client={client.remote}
        state={state}
        busy={busy}
        change={async (action) => {
          await tracking.change(action);
          // Saving can move a card between the deployment list and its checkout.
          if (action.action === 'remove' || action.config.deployment.provider === 'unconfigured')
            setLocalOpen(true);
          requestAnimationFrame(() =>
            root.current
              ?.querySelector<HTMLButtonElement>(
                '[data-tracking="' + CSS.escape(item.id) + '"] button',
              )
              ?.focus(),
          );
        }}
      />
    );
  }
  const refresh = (
    <Button
      size="sm"
      variant="ghost"
      aria-busy={refreshing}
      isDisabled={busy}
      onPress={() => {
        void inspect({ action: 'refresh' });
        void tracking.change({ action: 'refresh' });
      }}
    >
      {refreshing ? 'Refreshing…' : 'Refresh'}
    </Button>
  );
  const link = (
    <Button
      ref={trigger}
      size="sm"
      variant={groups.size ? 'secondary' : 'primary'}
      isDisabled={busy}
      onPress={() => setAdding(true)}
    >
      Link repository
    </Button>
  );
  return (
    <div ref={root} className={s.stack}>
      {error && (
        <div role="alert">
          {error}{' '}
          <Button size="sm" variant="secondary" onPress={() => inspect({ action: 'refresh' })}>
            Retry
          </Button>
        </div>
      )}
      {!data && !error && <span role="status">Checking local repositories…</span>}
      {tracking.error && <span role="alert">{tracking.error}</span>}
      {summary && <ProductionStatus {...{ summary, now, openPRs, refresh }} />}
      {cards.map((item) => (
        <section key={item.id} aria-label={item.repository}>
          {remote(item)}
        </section>
      ))}
      {data && groups.size > 0 && (
        <div className={s.local}>
          <div className={s.heading}>
            <GitDisclosure
              label="Local repositories"
              expanded={expanded}
              toggle={() => setLocalOpen(!expanded)}
            />
            <div className={s.actions}>
              {!summary && refresh}
              {!adding && link}
            </div>
          </div>
          <span className={s.small}>{localSummary(data.repositories, groups.size)}</span>
        </div>
      )}
      {data && !groups.size && !adding && (
        <EmptyState
          title="No repositories linked"
          description="Link a local Git checkout to track its branch and changes."
        >
          {link}
        </EmptyState>
      )}
      {adding && (
        <form
          className={s.panel}
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy && path.trim())
              void inspect({ action: 'link', path: path.trim(), role: role.trim() || undefined });
          }}
        >
          <h3>Link repository</h3>
          <TextField
            autoFocus
            label="Local folder"
            description="Enter an absolute path or a path starting with ~/."
            autoComplete="off"
            spellCheck="false"
            placeholder="~/www/montana.next"
            value={path}
            onChange={(value) => {
              setPath(value);
              setFolderError('');
            }}
            isReadOnly={!!pending}
            validationBehavior="aria"
            errorMessage={folderError}
          />
          <TextField
            label="Role (optional)"
            maxLength={64}
            placeholder="Frontend"
            value={role}
            onChange={setRole}
            isReadOnly={!!pending}
          />
          <div className={s.actions}>
            <Button
              size="sm"
              type="submit"
              aria-busy={pending === 'link'}
              isDisabled={busy || !path.trim()}
            >
              {pending === 'link' ? 'Linking…' : 'Link repository'}
            </Button>
            <Button
              size="sm"
              type="button"
              variant="ghost"
              isDisabled={!!pending}
              onPress={closeForm}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}
      {data &&
        expanded &&
        [...groups].map(([mainPath, items]) => (
          <section
            key={mainPath}
            aria-label={
              (items.some((item) => cardIds.has(item.id)) ? 'Local ' : '') + items[0].repository
            }
            className={s.panel}
          >
            {items.map((item, index) => (
              <CheckoutDetails
                key={item.id}
                checkout={item}
                first={index === 0}
                terminals={data.terminals}
                {...{ client, preference, now }}
                remote={!cardIds.has(item.id) && remote(item, true)}
                disabled={busy}
                unlink={() => inspect({ action: 'unlink', id: item.id })}
              />
            ))}
          </section>
        ))}
    </div>
  );
}
