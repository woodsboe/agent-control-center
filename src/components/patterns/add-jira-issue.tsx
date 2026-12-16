'use client';

import { useRef, useState, type FormEvent } from 'react';
import { Button, Dialog, TextField } from '@/components/ui';
import { parseJiraReference } from '@/domain/jira-reference';
import type { Assignment } from '@/domain/types';
import s from './add-jira-issue.module.css';

export type AddJiraIssue = (issue: string, signal: AbortSignal) => Promise<Assignment>;

/** Add a verified issue to this workspace, or open the assignment already tracking it. */
export function AddJiraIssueDialog({
  site,
  assignments,
  addIssue,
  onSelect,
  onSettings,
  onClose,
}: {
  site?: string;
  assignments: Assignment[];
  addIssue: AddJiraIssue;
  onSelect: (assignment: Assignment) => void;
  onSettings: () => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const request = useRef<AbortController | null>(null);
  const ref = parseJiraReference(value);
  const foreign = ref?.site && ref.site !== site?.toLowerCase();
  const existing =
    ref &&
    !foreign &&
    assignments.find((task) => task.jiraKey === ref.key || task.jira?.key === ref.key);
  function close() {
    request.current?.abort();
    onClose();
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current || !site) return;
    if (!ref) return setError('Enter an issue URL or a key like APP-123.');
    if (foreign) return setError('Use a link from ' + new URL(site).hostname + '.');
    if (existing) return onSelect(existing);
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    try {
      // Keep pasted query parameters and fragments out of the request.
      const issue = ref.site ? ref.site + '/browse/' + ref.key : ref.key;
      const assignment = await addIssue(issue, controller.signal);
      if (!controller.signal.aborted) onSelect(assignment);
    } catch (reason) {
      if (!controller.signal.aborted) {
        setError(reason instanceof Error ? reason.message : 'Could not add this issue. Try again.');
        setPending(false);
      }
    } finally {
      request.current = null;
    }
  }
  return (
    <Dialog title="Add Jira issue" isOpen onOpenChange={(open) => !open && close()}>
      {site ? (
        <form className={s.form} onSubmit={submit} noValidate>
          <TextField
            label="Issue URL or key"
            autoFocus
            autoComplete="off"
            spellCheck="false"
            placeholder="APP-123 or a Jira link"
            description={'From ' + new URL(site).hostname + '. Jira stays read-only.'}
            value={value}
            onChange={(next) => {
              setValue(next);
              setError('');
            }}
            isReadOnly={pending}
            validationBehavior="aria"
            errorMessage={error}
          />
          {existing && !pending && (
            <p role="status" className={s.existing}>
              Already in this workspace
              <strong>{existing.jira?.summary ?? existing.title}</strong>
            </p>
          )}
          <div className={s.actions}>
            <Button type="button" variant="secondary" onPress={close}>
              Cancel
            </Button>
            <Button type="submit" aria-live="polite" isDisabled={pending || !value.trim()}>
              {pending ? 'Adding…' : existing ? 'Open assignment' : 'Add issue'}
            </Button>
          </div>
        </form>
      ) : (
        <div className={s.form}>
          <p>Connect Jira Cloud in Settings to start adding issues to this workspace.</p>
          <div className={s.actions}>
            <Button variant="secondary" onPress={close}>
              Cancel
            </Button>
            <Button onPress={onSettings}>Open settings</Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
