import { describe, it, expect } from 'vitest';
import { collect, initialFilter, filterWork } from '../src/domain/view';
import { example } from '../src/design/example';

describe('assignment groups', () => {
  it('shows imported issues until a filter requires an agent run', () => {
    const data = example();
    const issue = data.assignments[0];
    issue.jira!.key = 'MOVED-1';
    data.runs = data.runs.filter((run) => run.taskId !== issue.id);
    const items = collect(data);
    const imported = items[0];
    expect(imported).toMatchObject({ complete: false, contributions: [] });
    expect(filterWork(items, initialFilter)).toContain(imported);
    const jira = { ...initialFilter, source: 'jira' };
    for (const query of ['mon-142', 'moved-1', 'Montana', 'variation picker']) {
      expect(filterWork(items, { ...jira, query })).toContain(imported);
    }
    for (const filter of [
      { query: 'Verdo' },
      { source: 'standalone' },
      { agent: 'example-0' },
      { stage: 'registered' },
      { state: 'unknown' },
    ]) {
      expect(filterWork(items, { ...initialFilter, ...filter })).not.toContain(imported);
    }
  });

  it('matches combined filters to a single agent contribution', () => {
    const data = example();
    data.runs.at(-1)!.stage = 'validating';
    const tasks = collect(data);
    const filter = {
      ...initialFilter,
      query: 'mon-142',
      agent: 'example-0:test',
      state: 'running',
    };
    expect(filterWork(tasks, { ...filter, stage: 'implementing' })).toHaveLength(0);
    expect(filterWork(tasks, { ...filter, stage: 'validating' })[0]?.contributions).toHaveLength(2);
  });
  it('keeps an assignment active until every contribution completes', () => {
    const data = example();
    data.runs[0].stage = 'completed';
    expect(collect(data)[0].complete).toBe(false);
    data.runs.at(-1)!.stage = 'completed';
    expect(collect(data)[0].complete).toBe(true);
  });
  it('uses the Jira summary and separates standalone work', () => {
    const data = example();
    data.assignments[0].jira!.summary = 'New summary';
    expect(collect(data)[0].title).toBe('New summary');
    const filtered = filterWork(collect(data), {
      ...initialFilter,
      source: 'standalone',
      sort: 'title',
    });
    expect(filtered.map((t) => t.title)).toEqual([
      'Audit component accessibility',
      'Organize migration notes',
    ]);
  });
});
