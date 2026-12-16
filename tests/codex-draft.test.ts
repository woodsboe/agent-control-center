import { describe, expect, it } from 'vitest';
import { codexDraft } from '../src/domain/codex-draft';
import { example } from '../src/design/example';

describe('Codex issue drafts', () => {
  it('keeps pasted metadata inside the prompt and omits unrelated Jira fields', () => {
    const task = example().assignments[0];
    const issue = task.jira!;
    issue.summary = 'Pris Ø + tax &path=/tmp/test#details\n"New"';
    issue.url += '?source=private#comment';
    issue.assignee = 'Private name';
    const draft = codexDraft(task)!;
    const url = new URL(draft.href);
    expect(url.protocol + '//' + url.host + url.pathname).toBe('codex://threads/new');
    expect([...url.searchParams]).toEqual([
      ['prompt', draft.prompt],
      ['mode', 'codex'],
    ]);
    expect(url.hash).toBe('');
    expect(draft.prompt).toContain(JSON.stringify(issue.summary));
    expect(draft.prompt).toContain('https://example.atlassian.net/browse/MON-142');
    expect(draft.prompt).not.toContain('source=private');
    expect(draft.prompt).not.toContain(issue.assignee);
  });

  it('uses the current key for a moved issue and the original local assignment ID', () => {
    const task = example().assignments[0];
    task.jiraKey = 'OLD-1';
    const draft = codexDraft(task)!;
    expect(draft.key).toBe('MON-142');
    expect(draft.prompt).toContain(JSON.stringify({ task_id: task.id, title: 'MON-142' }));
    expect(draft.prompt).not.toContain('OLD-1');
  });

  it('supports key-only tasks and excludes standalone work', () => {
    const task = example().assignments[0];
    const draft = codexDraft({ ...task, jira: undefined })!;
    expect(draft.prompt).toContain('MON-142');
    expect(draft.prompt).not.toContain('https://');
    expect(codexDraft({ ...task, jiraKey: undefined, jira: undefined })).toBeUndefined();
  });
});
