'use client';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui';
import type { RemoteAction, RemoteClient, RemoteDetails, RemoteState } from '@/domain/remote';
import type { Checkout, RepositoryState } from '@/domain/repositories';
import { RemoteForm } from './remote-settings';
import { AccountLine, RemoteEvidence } from './production-status';
import s from './remote.module.css';

type Change = Exclude<RemoteAction, { action: 'details' | 'refresh' }>;
export function useRemoteTracking(
  client: RemoteClient | undefined,
  taskId: string,
  local?: RepositoryState,
) {
  const [details, setDetails] = useState<RemoteDetails>();
  const [error, setError] = useState('');
  const [pending, setPending] = useState<RemoteAction['action']>();
  const request = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      request.current?.abort();
      request.current = null;
    },
    [client, taskId],
  );

  // Local inspections refresh the cached evidence and origin suggestions only.
  // Never interrupt a user-initiated check with a background read.
  useEffect(() => {
    if (!client || !local?.repositories.length || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    client
      .request(taskId, { action: 'details' }, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setDetails(result);
          setError('');
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setDetails(undefined);
          setError('Could not read remote tracking. Refresh to retry.');
        }
      })
      .finally(() => {
        if (request.current === controller) request.current = null;
      });
    return () => {
      controller.abort();
      if (request.current === controller) request.current = null;
    };
  }, [client, taskId, local]);

  async function change(action: Change | { action: 'refresh' }) {
    if (!client || pending) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPending(action.action);
    setError('');
    try {
      const result = await client.request(taskId, action, controller.signal);
      if (!controller.signal.aborted) setDetails(result);
    } catch (reason) {
      if (controller.signal.aborted) return;
      if (action.action !== 'refresh') throw reason;
      setDetails(undefined);
      setError(reason instanceof Error ? reason.message : 'Unable to refresh remote tracking.');
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPending(undefined);
      }
    }
  }
  return { details, error, pending, change };
}

export function RemoteTracking({
  item,
  local = false,
  client,
  state,
  now,
  busy,
  change,
}: {
  item: Checkout;
  local?: boolean;
  client: RemoteClient;
  state: RemoteState;
  now: number;
  busy: boolean;
  change: (action: Change) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const suggestion = state.suggestion;
  function close() {
    setEditing(false);
    requestAnimationFrame(() => container.current?.querySelector('button')?.focus());
  }
  return (
    <div ref={container} data-tracking={item.id}>
      {editing ? (
        <RemoteForm
          {...{ item, client, state }}
          pending={busy}
          cancel={close}
          save={async (config, options) => {
            await change(
              config
                ? { action: 'configure', id: item.id, config, ...options }
                : { action: 'remove', id: item.id },
            );
            close();
          }}
        />
      ) : state.config ? (
        <RemoteEvidence
          title={[item.role, item.repository].filter(Boolean).join(' · ')}
          {...{ state, now, busy, local }}
          edit={() => setEditing(true)}
        />
      ) : (
        <div className={s.panel + ' ' + s.heading}>
          <div className={s.group}>
            <span className={s.small}>
              {suggestion ? suggestion.url.replace('https://', '') : 'No remote linked'}
            </span>
            {suggestion && (
              <AccountLine
                provider={suggestion.provider}
                access={suggestion.provider === 'github' ? state.githubAccess : state.azureAccess}
                preview
              />
            )}
            {!!state.prChoices?.length && (
              <span className={s.small}>Multiple PRs found. Choose one in Track remote.</span>
            )}
          </div>
          <Button size="sm" variant="secondary" isDisabled={busy} onPress={() => setEditing(true)}>
            Track remote
          </Button>
        </div>
      )}
    </div>
  );
}
