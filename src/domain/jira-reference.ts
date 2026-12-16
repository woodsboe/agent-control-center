export const jiraSitePattern = /^https:\/\/[a-z0-9][a-z0-9-]*\.atlassian\.net$/i;
export const jiraKeyPattern = /^[A-Z][A-Z0-9_]*-[1-9]\d*$/;

/** Parse a key or a Jira Cloud issue link without requesting the pasted URL. */
export function parseJiraReference(input: string): { key: string; site?: string } | undefined {
  const text = input.trim();
  if (!text || text.length > 4096 || /[\s\\]/.test(text)) return;
  const url = URL.parse(text);
  let value = text;
  if (url) {
    if (url.username || url.password || !jiraSitePattern.test(url.origin)) return;
    const browse = url.pathname.match(/^\/browse\/([^/]+)\/?$/i);
    const project = url.pathname.match(/^\/jira\/.+\/issues\/([^/]+)\/?$/i);
    const selected = url.pathname.startsWith('/jira/') && url.searchParams.get('selectedIssue');
    value = browse?.[1] || project?.[1] || selected || '';
  }
  if (value.length > 64 || !jiraKeyPattern.test(value.toUpperCase())) return;
  const key = value.toUpperCase();
  return url ? { key, site: url.origin } : { key };
}
