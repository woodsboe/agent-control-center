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

export function Repositories({ task, client, preference, now }: GitProps) {
  const [data, setData] = useState<RepositoryState>();
  const [error, setError] = useState('');
  const [folderError, setFolderError] = useState('');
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
        if (change.action === 'link') closeForm();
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
    <div className={s.stack}>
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
      {groups.size > 0 && tracking.details?.summary && (
        <ProductionStatus summary={tracking.details.summary} now={now} />
      )}
      {groups.size > 0 && (
        <div className={s.heading}>
          <h3>{repositoryCount(groups.size)}</h3>
          <div className={s.actions}>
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
            {!adding && link}
          </div>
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
        [...groups].map(([mainPath, items]) => (
          <section key={mainPath} aria-label={items[0].repository} className={s.panel}>
            {items.map((item, index) => (
              <CheckoutDetails
                key={item.id}
                checkout={item}
                first={index === 0}
                terminals={data.terminals}
                {...{ client, preference, now }}
                remote={
                  client.remote &&
                  tracking.details?.remotes[item.id] && (
                    <RemoteTracking
                      item={item}
                      now={now}
                      client={client.remote}
                      state={tracking.details.remotes[item.id]}
                      busy={busy}
                      change={tracking.change}
                    />
                  )
                }
                disabled={busy}
                unlink={() => inspect({ action: 'unlink', id: item.id })}
              />
            ))}
          </section>
        ))}
    </div>
  );
}
