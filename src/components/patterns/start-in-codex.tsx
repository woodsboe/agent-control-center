'use client';

import { ArrowUpRight, Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { Button, LinkButton } from '@/components/ui';
import { codexDraft } from '@/domain/codex-draft';
import type { Assignment } from '@/domain/types';
import s from './start-in-codex.module.css';

/** Open a new local chat. The user chooses the project and sends the draft in Codex. */
export function StartInCodex({ task, compact = false }: { task: Assignment; compact?: boolean }) {
  const [copy, setCopy] = useState<'idle' | 'copied' | 'manual'>('idle');
  const draft = codexDraft(task);
  if (!draft) return null;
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

  async function copyPrompt(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopy('copied');
    } catch {
      setCopy('manual');
    }
  }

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
          ? 'Copy the prompt below and paste it into a new Codex conversation.'
          : copy === 'copied'
            ? 'Prompt copied. Paste it into a new Codex conversation.'
            : 'Opens a draft. Choose a project and send it in Codex.'}
      </p>
      {copy === 'manual' && (
        <pre className={s.prompt} tabIndex={0} role="region" aria-label="Codex prompt">
          {draft.prompt}
        </pre>
      )}
    </div>
  );
}
