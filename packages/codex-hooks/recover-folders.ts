import Database from 'better-sqlite3';
import { basename, join } from 'node:path';
import { normalizedCwd } from '../tracker/cwd';
import { resolveDataDir } from '../tracker/database';
import { codexHome } from './config';

// Optional upgrade for sessions recorded before hooks retained full paths.
// Keep the Codex metadata dependency out of the dashboard and hook processes.
export function recoverFolders(dryRun: boolean) {
  const state = new Database(join(codexHome(), 'state_5.sqlite'), { readonly: true });
  try {
    const lookup = state.prepare<[string], { cwd: unknown }>(
      'SELECT cwd FROM threads WHERE id = ?',
    );
    const tracker = new Database(join(resolveDataDir(), 'tracker.sqlite3'), {
      readonly: dryRun,
      fileMustExist: true,
      timeout: 1500,
    });
    try {
      const missing = tracker
        .prepare<[], { id: string; parentId: string | null; project: string }>(
          'SELECT id, parentId, project FROM agent_sessions WHERE cwd IS NULL',
        )
        .all();
      const matches: { id: string; project: string; cwd: string }[] = [];
      for (const { id, parentId, project } of missing) {
        const key = parentId ? id.slice(parentId.length + 1) : id;
        const cwd = normalizedCwd(lookup.get(key)?.cwd);
        if (cwd && basename(cwd) === project) matches.push({ id, project, cwd });
      }
      if (dryRun) return matches.length;
      // Concurrent hooks take precedence over a historical match.
      const fill = tracker.prepare(
        'UPDATE agent_sessions SET cwd = @cwd WHERE id = @id AND project = @project AND cwd IS NULL',
      );
      return tracker
        .transaction(() => matches.reduce((n, match) => n + fill.run(match).changes, 0))
        .immediate();
    } finally {
      tracker.close();
    }
  } finally {
    state.close();
  }
}
