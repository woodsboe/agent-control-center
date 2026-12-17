'use client';

import { ArrowUpRight, Check, Copy, Ellipsis } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button, IconButton, LinkButton, Menu } from '@/components/ui';
import { codexDraft } from '@/domain/codex-draft';
import type { Assignment } from '@/domain/types';
import s from './start-in-codex.module.css';

const manualHint = 'Copy the prompt below and paste it into a new Codex conversation.';

/** Open a new local chat. The user chooses the project and sends the draft in Codex. */
export function StartInCodex({
  task,
  variant = 'inline',
}: {
  task: Assignment;
  variant?: 'inline' | 'compact' | 'menu';
}) {
  const [copy, setCopy] = useState<'idle' | 'copied' | 'manual'>('idle');
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (variant !== 'menu' || copy !== 'copied') return;
    const timer = setTimeout(() => setCopy('idle'), 3000);
    return () => clearTimeout(timer);
  }, [variant, copy]);

  const draft = codexDraft(task);
  if (!draft) return null;

  async function copyPrompt(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopy('copied');
    } catch {
      setCopy('manual');
    }
  }

  const manualPrompt = copy === 'manual' && (
    <pre className={s.prompt} tabIndex={0} role="region" aria-label="Codex prompt">
      {draft.prompt}
    </pre>
  );
  if (variant === 'menu') {
    return (
      <>
        <Menu
          label="Codex actions"
          trigger={
            <IconButton ref={trigger} aria-label="Codex actions">
              <Ellipsis aria-hidden size={16} />
            </IconButton>
          }
          items={[
            { id: 'start', label: 'Start in Codex', href: draft.href },
            { id: 'copy', label: 'Copy prompt' },
          ]}
          onAction={(id) => {
            if (id === 'copy') void copyPrompt(draft.prompt);
          }}
        />
        <div className={s.feedback}>
          <p role="status">
            {copy === 'copied' && (
              <>
                <Check aria-hidden size={15} /> Prompt copied.
              </>
            )}
            {copy === 'manual' && manualHint}
          </p>
          {copy === 'manual' && (
            <Button
              variant="ghost"
              size="sm"
              onPress={() => {
                setCopy('idle');
                trigger.current?.focus();
              }}
            >
              Dismiss
            </Button>
          )}
          {manualPrompt}
        </div>
      </>
    );
  }

  const compact = variant === 'compact';
  const start = (
    <LinkButton
      href={draft.href}
      aria-label={`Start in Codex · ${draft.key}`}
      variant={compact ? 'secondary' : 'primary'}
      size={compact ? 'sm' : 'md'}
    >
      Start in Codex <ArrowUpRight aria-hidden size={15} />
    </LinkButton>
  );
  if (compact) return start;

  return (
    <div className={s.launch}>
      <div className={s.actions}>
        {start}
        <Button variant="secondary" onPress={() => copyPrompt(draft.prompt)}>
          {copy === 'copied' ? <Check aria-hidden size={15} /> : <Copy aria-hidden size={15} />}
          Copy prompt
        </Button>
      </div>
      <p role="status">
        {copy === 'manual'
          ? manualHint
          : copy === 'copied'
            ? 'Prompt copied. Paste it into a new Codex conversation.'
            : 'Opens a draft. Choose a project and send it in Codex.'}
      </p>
      {manualPrompt}
    </div>
  );
}
