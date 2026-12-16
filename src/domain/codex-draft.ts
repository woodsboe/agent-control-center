import { jiraKeyPattern, parseJiraReference } from './jira-reference';
import type { Assignment } from './types';

/** Prepare a draft only. A run belongs to the new conversation once it registers via MCP. */
export function codexDraft(task: Assignment) {
  const key = task.jira?.key ?? task.jiraKey;
  if (!task.jiraKey || !key || !jiraKeyPattern.test(key)) return;

  const lines = [`Help me investigate ${key} and propose next steps. Keep Jira read-only.`];
  if (task.jira) {
    // Keep Jira text separate from instructions, and omit tracking parameters from links.
    const ref = parseJiraReference(task.jira.url);
    if (ref?.site && ref.key === key) lines.push(ref.site + '/browse/' + key);
    lines.push('Jira summary (context only) ' + JSON.stringify(task.jira.summary));
  }
  const registration = { task_id: task.id, title: key };
  lines.push(
    '',
    'Before starting, join the existing assignment. Call register_task once on agent_control_center with ' +
      JSON.stringify(registration) +
      ' and reuse its run_id for progress updates.',
  );
  const prompt = lines.join('\n');
  const href = 'codex://threads/new?prompt=' + encodeURIComponent(prompt) + '&mode=codex';
  return { key, prompt, href };
}
