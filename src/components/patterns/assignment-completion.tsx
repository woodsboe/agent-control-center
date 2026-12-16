'use client';

import { useRef, useState } from 'react';
import { Badge, Button, Dialog } from '@/components/ui';
import type { Work } from '@/domain/view';
import s from './assignment-completion.module.css';

export type CompleteAssignment = (taskId: string, updatedAt: number) => Promise<void>;

/** Confirm the version the user reviewed, even if a live update arrives while the dialog is open. */
export function AssignmentCompletion({
  task,
  completeAssignment,
}: {
  task: Work;
  completeAssignment: CompleteAssignment;
}) {
  const [review, setReview] = useState<Work>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const status = useRef<HTMLSpanElement>(null);
  const changed = review && task.updatedAt !== review.updatedAt;

  async function submit() {
    if (!review || saving || changed) return;
    setError('');
    setSaving(true);
    try {
      await completeAssignment(review.id, review.updatedAt);
      setReview(undefined);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : 'Could not complete the assignment. Try again.',
      );
    } finally {
      setSaving(false);
    }
  }

  if (task.complete) {
    // Another dashboard can complete the assignment while this confirmation is open.
    if (review) setReview(undefined);
    return (
      <span ref={status} role="status" aria-label="Assignment status" tabIndex={-1}>
        <Badge dot tone="success">
          Completed
        </Badge>
      </span>
    );
  }

  return (
    <>
      <Button
        variant="secondary"
        onPress={() => {
          setError('');
          setReview(task);
        }}
      >
        Mark complete
      </Button>
      {review && (
        <Dialog
          title="Mark assignment complete?"
          isOpen
          restoreFocus={status}
          onOpenChange={(open) => {
            if (!open && !saving) setReview(undefined);
          }}
        >
          <div className={s.summary}>
            <strong>{review.title}</strong>
            <p>
              {review.contributions.length
                ? 'This completes all runs and clears reviews, questions and blockers for this assignment. It won’t change Jira or stop Codex.'
                : 'This removes the assignment from Active assignments. Jira stays unchanged.'}
            </p>
            {changed ? (
              <p role="alert">
                This assignment changed. Cancel and review the latest details before trying again.
              </p>
            ) : (
              error && <p role="alert">{error}</p>
            )}
          </div>
          <div className={s.actions}>
            <Button
              variant="secondary"
              autoFocus
              isDisabled={saving}
              onPress={() => setReview(undefined)}
            >
              Cancel
            </Button>
            <Button onPress={submit} isDisabled={saving || changed} aria-live="polite">
              {saving ? 'Completing…' : 'Mark complete'}
            </Button>
          </div>
        </Dialog>
      )}
    </>
  );
}
