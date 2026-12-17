import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { lt } from 'drizzle-orm';
import { events } from './schema';

// Keep migrations in the server bundle, independent of the hook process cwd.
const migrations = [
  `CREATE TABLE projects (name TEXT PRIMARY KEY NOT NULL);
   CREATE TABLE assignments (
     id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL, project TEXT NOT NULL REFERENCES projects(name),
     jiraKey TEXT UNIQUE, updatedAt INTEGER NOT NULL
   );
   CREATE TABLE agent_sessions (
     id TEXT PRIMARY KEY NOT NULL, threadId TEXT NOT NULL, turnId TEXT, parentId TEXT REFERENCES agent_sessions(id),
     name TEXT NOT NULL, project TEXT NOT NULL REFERENCES projects(name),
     state TEXT NOT NULL, updatedAt INTEGER NOT NULL
   );
   CREATE TABLE assignment_runs (
     id TEXT PRIMARY KEY NOT NULL, taskId TEXT NOT NULL REFERENCES assignments(id),
     sessionId TEXT REFERENCES agent_sessions(id), stage TEXT NOT NULL,
     summary TEXT, activity TEXT, nextStep TEXT, checklist TEXT, updatedAt INTEGER NOT NULL
   );
   CREATE INDEX runs_by_task ON assignment_runs(taskId);
   CREATE INDEX runs_by_session ON assignment_runs(sessionId, updatedAt DESC);
   CREATE TABLE activity_events (
     id INTEGER PRIMARY KEY AUTOINCREMENT, receipt TEXT UNIQUE, hookId TEXT UNIQUE,
     message TEXT NOT NULL, createdAt INTEGER NOT NULL,
     taskId TEXT REFERENCES assignments(id), sessionId TEXT REFERENCES agent_sessions(id),
     runId TEXT REFERENCES assignment_runs(id)
   );
   CREATE INDEX events_by_time ON activity_events(createdAt DESC);
   CREATE INDEX events_by_run ON activity_events(runId);
   CREATE TABLE attention_items (
     id TEXT PRIMARY KEY NOT NULL, kind TEXT NOT NULL, message TEXT NOT NULL, createdAt INTEGER NOT NULL,
     taskId TEXT REFERENCES assignments(id), sessionId TEXT REFERENCES agent_sessions(id),
     runId TEXT REFERENCES assignment_runs(id)
   );
   CREATE TABLE deliverables (
     id TEXT PRIMARY KEY NOT NULL, runId TEXT NOT NULL REFERENCES assignment_runs(id),
     title TEXT NOT NULL, url TEXT NOT NULL
   );
   CREATE TABLE jira_issues (key TEXT PRIMARY KEY NOT NULL REFERENCES assignments(jiraKey), issue TEXT NOT NULL);
   CREATE TABLE settings (name TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);`,
  `ALTER TABLE activity_events ADD COLUMN turnId TEXT;
   ALTER TABLE attention_items ADD COLUMN toolUseId TEXT;
   CREATE INDEX events_by_turn ON activity_events(sessionId, turnId) WHERE turnId IS NOT NULL;
   CREATE INDEX events_by_task ON activity_events(taskId, createdAt DESC, id DESC);`,
  `ALTER TABLE assignments ADD COLUMN completedAt INTEGER;`,
  `CREATE TABLE assignment_repositories (
     id TEXT PRIMARY KEY NOT NULL, taskId TEXT NOT NULL REFERENCES assignments(id),
     runId TEXT REFERENCES assignment_runs(id), role TEXT,
     path TEXT NOT NULL, mainPath TEXT NOT NULL, repository TEXT NOT NULL,
     originalBranch TEXT, originalCommit TEXT, branch TEXT, revision TEXT,
     changed INTEGER NOT NULL, upstream TEXT, ahead INTEGER, behind INTEGER,
     linked INTEGER NOT NULL, checkedAt INTEGER NOT NULL,
     UNIQUE (taskId, path)
   );`,
  `CREATE TABLE assignment_remotes (
     id TEXT PRIMARY KEY NOT NULL REFERENCES assignment_repositories(id) ON DELETE CASCADE,
     version TEXT NOT NULL, state TEXT NOT NULL
   );`,
  `CREATE TABLE github_project_accounts (
     mainPath TEXT PRIMARY KEY NOT NULL, owner TEXT
   );`,
  `CREATE TABLE provider_project_accounts (
     mainPath TEXT NOT NULL, provider TEXT NOT NULL CHECK (provider IN ('azure','vercel')),
     owner TEXT, PRIMARY KEY (mainPath, provider)
   );`,
  `ALTER TABLE agent_sessions ADD COLUMN cwd TEXT;`,
];

export type Db = BetterSQLite3Database;

export function resolveDataDir(): string {
  return resolve(
    process.env.ACC_DATA_DIR ||
      join(homedir(), 'Library', 'Application Support', 'Agent Control Center'),
  );
}

export function getRetentionDays(): number {
  const days = Number(process.env.ACC_RETENTION_DAYS);
  return Number.isSafeInteger(days) && days > 0 ? days : 90;
}

export function connect(dataDir: string) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const sqlite = new Database(join(dataDir, 'tracker.sqlite3'), { timeout: 1500 });
  try {
    sqlite.pragma('foreign_keys = ON');
    sqlite.pragma('journal_mode = WAL');
    const db = drizzle(sqlite);
    const retention = getRetentionDays() * 86_400_000;
    sqlite
      .transaction(() => {
        // Check inside the writer lock. Two Codex processes may launch together.
        const version = Number(sqlite.pragma('user_version', { simple: true }));
        if (version > migrations.length)
          throw new Error('Tracker database requires a newer release');
        for (const migration of migrations.slice(version)) sqlite.exec(migration);
        if (version < migrations.length) sqlite.pragma(`user_version = ${migrations.length}`);
        db.delete(events)
          .where(lt(events.createdAt, Date.now() - retention))
          .run();
      })
      .immediate();
    return { sqlite, db };
  } catch (error) {
    sqlite.close();
    throw error;
  }
}
