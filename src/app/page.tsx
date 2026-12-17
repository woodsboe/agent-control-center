'use client';
import { useEffect, useState } from 'react';
import { I18nProvider } from 'react-aria-components';
import { Workspace, Loading } from '@/components/patterns/workspace';
import type { AddJiraIssue } from '@/components/patterns/add-jira-issue';
import type { CompleteAssignment } from '@/components/patterns/assignment-completion';
import type { UpdateProject } from '@/components/patterns/projects';
import type { ProjectSettings } from '@/domain/projects';
import type { Workspace as Model } from '@/domain/workspace';
import { defaultTerminal } from '@/domain/repositories';
import { readTerminal, repositoryClient, saveTerminal } from './repositories';

async function loadHistory(taskId: string, signal: AbortSignal): Promise<Model['events']> {
  const result = await fetch('/api/history?' + new URLSearchParams({ taskId }), { signal });
  if (!result.ok) throw new Error('History unavailable');
  return result.json();
}

export default function Page() {
  const [data, setData] = useState<Model>();
  const [terminal, setTerminal] = useState(defaultTerminal);
  const [failed, setFailed] = useState(false),
    [now, setNow] = useState(0),
    [dark, setDark] = useState(false);
  useEffect(() => {
    setTerminal(readTerminal());
    setDark(document.documentElement.dataset.theme === 'dark');
    const source = new EventSource('/api/events');
    const timer = setInterval(() => setNow(Date.now()), 15000);
    source.onmessage = (event) => {
      setData(JSON.parse(event.data));
      setNow(Date.now());
      setFailed(false);
    };
    source.onerror = () => setFailed(true);
    return () => {
      source.close();
      clearInterval(timer);
    };
  }, []);
  function toggleTheme() {
    const value = dark ? 'light' : 'dark';
    document.documentElement.dataset.theme = value;
    setDark(!dark);
    try {
      localStorage.setItem('acc-theme', value);
    } catch {}
  }
  async function refresh() {
    const result = await fetch('/api/jira/refresh', { method: 'POST' });
    if (!result.ok || (await result.json()).error) throw new Error('Refresh failed');
  }
  const updateProject: UpdateProject = async (action, revision) => {
    const response = await fetch('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, revision }),
      signal: AbortSignal.timeout(15000),
    }).catch(() => {
      throw new Error('Cannot reach the local dashboard. Check the connection and try again.');
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.projectSettings)
      throw new Error(result?.error || 'Could not save the project changes. Try again.');
    const saved: ProjectSettings = result.projectSettings;
    setData((current) =>
      current && (current.projectSettings?.revision ?? 0) < saved.revision
        ? { ...current, projectSettings: saved }
        : current,
    );
  };
  const completeAssignment: CompleteAssignment = async (taskId, updatedAt) => {
    const response = await fetch('/api/assignments/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId, updatedAt }),
      signal: AbortSignal.timeout(15000),
    }).catch(() => {
      throw new Error('Cannot reach the local dashboard. Check the connection and try again.');
    });
    const snapshot = await response.json().catch(() => null);
    if (!response.ok || !snapshot?.assignments)
      throw new Error(snapshot?.error || 'Could not complete the assignment. Try again.');
    // A live update can arrive before the POST response, including a new run.
    setData((current) =>
      current?.assignments.find((task) => task.id === taskId)?.updatedAt === updatedAt
        ? { ...current, ...snapshot, projectSettings: current.projectSettings }
        : current,
    );
  };
  const addIssue: AddJiraIssue = async (issue, signal) => {
    const response = await fetch('/api/jira/issues', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ issue }),
      signal,
    }).catch(() => {
      throw new Error('Cannot reach the local dashboard. Check the connection and try again.');
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.assignment)
      throw new Error(result?.error || 'Could not add the issue. Try again.');
    const { assignment } = result;
    // Show the assignment immediately, even while the event stream is reconnecting.
    setData(
      (current) =>
        current && {
          ...current,
          assignments: [assignment, ...current.assignments.filter((a) => a.id !== assignment.id)],
        },
    );
    return assignment;
  };
  return (
    <I18nProvider locale="en-US">
      {data ? (
        <Workspace
          {...{
            data,
            now,
            dark,
            toggleTheme,
            refresh,
            addIssue,
            completeAssignment,
            updateProject,
            loadHistory,
          }}
          developerTools={{
            client: repositoryClient,
            preference: terminal,
            change: (value) => {
              setTerminal(value);
              saveTerminal(value);
            },
          }}
          connected={!failed}
        />
      ) : (
        <Loading failed={failed} />
      )}
    </I18nProvider>
  );
}
