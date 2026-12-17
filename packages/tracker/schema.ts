import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { AttentionItem, Execution, JiraIssue, Run, Stage } from '../../src/domain/types';
import type { AccountProvider, RemoteConfig, RemoteState } from '../../src/domain/remote';

export const projects = sqliteTable('projects', {
  name: text().primaryKey(),
});

export const tasks = sqliteTable('assignments', {
  id: text().primaryKey(),
  title: text().notNull(),
  project: text()
    .notNull()
    .references(() => projects.name),
  jiraKey: text().unique(),
  updatedAt: integer().notNull(),
  completedAt: integer(),
});

export const sessions = sqliteTable('agent_sessions', {
  id: text().primaryKey(),
  threadId: text().notNull(),
  turnId: text(),
  parentId: text(),
  name: text().notNull(),
  cwd: text(),
  project: text()
    .notNull()
    .references(() => projects.name),
  state: text().$type<Execution>().notNull(),
  updatedAt: integer().notNull(),
});

export const runs = sqliteTable('assignment_runs', {
  id: text().primaryKey(),
  taskId: text()
    .notNull()
    .references(() => tasks.id),
  sessionId: text().references(() => sessions.id),
  stage: text().$type<Stage>().notNull(),
  summary: text(),
  activity: text(),
  nextStep: text(),
  checklist: text({ mode: 'json' }).$type<NonNullable<Run['checklist']>>(),
  updatedAt: integer().notNull(),
});

export const repositoryLinks = sqliteTable('assignment_repositories', {
  id: text().primaryKey(),
  taskId: text()
    .notNull()
    .references(() => tasks.id),
  runId: text().references(() => runs.id),
  role: text(),
  path: text().notNull(),
  mainPath: text().notNull(),
  repository: text().notNull(),
  originalBranch: text(),
  originalCommit: text(),
  branch: text(),
  commit: text('revision'),
  changed: integer().notNull(),
  upstream: text(),
  ahead: integer(),
  behind: integer(),
  linked: integer({ mode: 'boolean' }).notNull(),
  checkedAt: integer().notNull(),
});

// A row selects a connection for the project even after all links are removed.
// A null owner identifies the original token. No row means automatic selection.
export const githubProjectAccounts = sqliteTable('github_project_accounts', {
  mainPath: text().primaryKey(),
  owner: text(),
});

// A checkout can use an Azure DevOps account and a separate Vercel account.
export const providerProjectAccounts = sqliteTable(
  'provider_project_accounts',
  {
    mainPath: text().notNull(),
    provider: text().$type<AccountProvider>().notNull(),
    owner: text(),
  },
  (table) => [primaryKey({ columns: [table.mainPath, table.provider] })],
);

export const remotes = sqliteTable('assignment_remotes', {
  id: text()
    .primaryKey()
    .references(() => repositoryLinks.id, { onDelete: 'cascade' }),
  version: text().notNull(),
  state: text({ mode: 'json' }).$type<RemoteState & { config: RemoteConfig }>().notNull(),
});

export const events = sqliteTable('activity_events', {
  id: integer().primaryKey({ autoIncrement: true }),
  // Only tracker write events have a receipt. It is never sent to the browser.
  receipt: text().unique(),
  hookId: text().unique(),
  turnId: text(),
  message: text().notNull(),
  taskId: text().references(() => tasks.id),
  sessionId: text().references(() => sessions.id),
  runId: text().references(() => runs.id),
  createdAt: integer().notNull(),
});

export const attention = sqliteTable('attention_items', {
  id: text().primaryKey(),
  toolUseId: text(),
  taskId: text().references(() => tasks.id),
  sessionId: text().references(() => sessions.id),
  runId: text().references(() => runs.id),
  kind: text().$type<AttentionItem['kind']>().notNull(),
  message: text().notNull(),
  createdAt: integer().notNull(),
});

export const deliverables = sqliteTable('deliverables', {
  id: text().primaryKey(),
  runId: text()
    .notNull()
    .references(() => runs.id),
  title: text().notNull(),
  url: text().notNull(),
});

export const jira = sqliteTable('jira_issues', {
  key: text()
    .primaryKey()
    .references(() => tasks.jiraKey),
  issue: text({ mode: 'json' }).$type<JiraIssue>().notNull(),
});

export const settings = sqliteTable('settings', {
  name: text().primaryKey(),
  value: text().notNull(),
});
