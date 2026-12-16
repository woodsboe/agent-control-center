'use client';
import { useEffect, useState } from 'react';
import { Button, Select } from '@/components/ui';
import type { Terminal, TerminalMode } from '@/domain/git';
import {
  selectedTerminal,
  terminalNames,
  type TerminalPreference,
  type RepositoryClient,
} from '@/domain/repositories';
import s from './repositories.module.css';

export type DeveloperToolsProps = {
  client: RepositoryClient;
  preference: TerminalPreference;
  change: (value: TerminalPreference) => void;
};

export function DeveloperTools({ client, preference, change }: DeveloperToolsProps) {
  const [available, setAvailable] = useState<Terminal[]>();
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [testing, setTesting] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    client
      .terminals(controller.signal)
      .then((list) => {
        if (!controller.signal.aborted) setAvailable(list);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('Could not check installed terminals.');
      });
    return () => controller.abort();
  }, [client, attempt]);
  const target = selectedTerminal(available ?? [], preference);
  function update(value: TerminalPreference) {
    setFeedback('');
    setError('');
    change(value);
  }
  async function test() {
    if (!target || testing) return;
    setTesting(true);
    setFeedback('');
    setError('');
    try {
      await client.test({ target, mode: preference.mode });
      setFeedback('Sent the home folder to ' + terminalNames[target] + '.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to open the terminal.');
    } finally {
      setTesting(false);
    }
  }
  return (
    <div className={s.stack}>
      {target && available ? (
        <>
          <div className={s.fields}>
            <Select
              label="Preferred terminal"
              hideLabel={false}
              value={target}
              options={available.map((id) => ({ id, label: terminalNames[id] }))}
              isDisabled={testing}
              onChange={(id) => update({ ...preference, target: id as Terminal })}
            />
            {target === 'warp' && (
              <Select
                label="Open in"
                hideLabel={false}
                value={preference.mode}
                options={[
                  { id: 'tab', label: 'New tab' },
                  { id: 'window', label: 'New window' },
                ]}
                isDisabled={testing}
                onChange={(mode) => update({ target, mode: mode as TerminalMode })}
              />
            )}
          </div>
          <div className={s.muted}>
            Available on this Mac · {available.map((id) => terminalNames[id]).join(', ')}
          </div>
          <div className={s.actions}>
            <Button size="sm" variant="secondary" aria-busy={testing} onPress={test}>
              {testing ? 'Opening…' : 'Test terminal'}
            </Button>
            <span className={s.small} role="status">
              {feedback || 'Opens your home folder.'}
            </span>
          </div>
        </>
      ) : error || available ? (
        <div className={s.actions}>
          {!error && <span>No supported terminals found on this Mac.</span>}
          <Button
            size="sm"
            variant="secondary"
            onPress={() => {
              setAvailable(undefined);
              setError('');
              setAttempt(attempt + 1);
            }}
          >
            Check again
          </Button>
        </div>
      ) : (
        <span role="status">Checking installed terminals…</span>
      )}
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
