import { describe, it, expect } from 'vitest';
import { collect, initialFilter, filterWork } from '../src/domain/view';
import { remoteStaleMs } from '../src/domain/remote';
import { example, referenceTime } from '../src/design/example';

describe('assignment groups', () => {
  it('requires both the exact Jira status and fresh evidence of an outstanding deployment', () => {
    const data = example();
    const [candidate, other, unknown, standalone, unchecked, shipped] = data.assignments;
    for (const item of [candidate, unknown, unchecked, shipped])
      item.jira!.status = 'Release Candidate';
    other.jira!.status = 'Ready for production';
    standalone.title = 'Release Candidate';
    for (const item of [candidate, other, standalone]) {
      item.production = {
        status: 'staging',
        total: 1,
        live: 0,
        outstandingCheckedAt: referenceTime,
      };
    }
    unknown.production = { status: 'unknown', total: 1, live: 0 };
    shipped.production = { status: 'partial', total: 2, live: 1, checkedAt: referenceTime };
    const items = collect(data);
    const filter = { ...initialFilter, awaitingProduction: true };
    expect(filterWork(items, filter, referenceTime)).toEqual([items[0]]);
    expect(filterWork(items, filter, referenceTime - 1)).toEqual([]);
    expect(filterWork(items, filter, referenceTime + remoteStaleMs - 1)).toEqual([items[0]]);
    expect(filterWork(items, filter, referenceTime + remoteStaleMs)).toEqual([]);
    expect(filterWork(items, { ...filter, source: 'standalone' }, referenceTime)).toEqual([]);
    expect(filterWork(items, initialFilter, referenceTime)).toHaveLength(items.length);
  });

  it('shows imported issues until a filter requires an agent run', () => {
    const data = example();
    const issue = data.assignments[0];
    issue.jira!.key = 'MOVED-1';
    data.runs = data.runs.filter((run) => run.taskId !== issue.id);
    const items = collect(data);
    const imported = items[0];
    expect(imported).toMatchObject({ complete: false, contributions: [], agentCount: 0 });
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

  it('includes a completed import in the completed filter until an agent joins it', () => {
    const data = example();
    const [issue] = data.assignments;
    issue.completedAt = issue.updatedAt;
    const [run] = data.runs;
    data.runs = [];
    const [imported] = collect(data);
    const filter = { ...initialFilter, stage: 'completed' };
    expect(imported.complete).toBe(true);
    expect(filterWork([imported], filter)).toEqual([imported]);
    expect(filterWork([imported], { ...filter, state: 'unknown' })).toEqual([]);
    expect(filterWork([imported], { ...filter, agent: run.sessionId! })).toEqual([]);
    data.runs.push(run);
    expect(collect(data)[0].complete).toBe(false);
  });

  it('keeps unassigned registrations without counting them or hiding the linked run', () => {
    const data = example();
    const linked = data.runs[0];
    const registration = {
      id: 'unassigned',
      taskId: linked.taskId,
      stage: 'registered' as const,
      updatedAt: linked.updatedAt + 1,
    };
    data.runs = [registration];
    expect(collect(data)[0]).toMatchObject({ agentCount: 0, primaryRun: registration });

    data.runs.push(linked);
    const task = collect(data)[0];
    expect(task.agentCount).toBe(1);
    expect(task.primaryRun?.agent).toBe(data.sessions[0]);
    expect(task.contributions.map((run) => run.id)).toEqual([registration.id, linked.id]);
  });

  it('counts repeated runs once per session and subagents separately within one thread', () => {
    const data = example();
    const [main] = data.runs;
    const subagent = data.runs.at(-1)!;
    data.runs = [{ ...main, id: 'repeat' }, main];
    expect(collect(data)[0].agentCount).toBe(1);
    data.runs.push(subagent);
    expect(collect(data)[0].agentCount).toBe(2);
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
