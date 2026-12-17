import type { Assignment, Snapshot } from './types';

type Project = {
  name: string;
  hidden: boolean;
  aliases: string[];
  folders: string[];
};
export type ProjectSettings = { revision: number; projects: Project[]; hiddenFolders?: string[] };
export type ProjectAction =
  | { type: 'create'; name: string }
  | { type: 'rename'; name: string; to: string }
  | { type: 'merge'; name: string; to: string }
  | { type: 'visibility'; name: string; hidden: boolean }
  | { type: 'folderVisibility'; folder: string; hidden: boolean }
  | { type: 'delete'; name: string }
  | { type: 'assign'; folder: string; project: string | null };

// Keep Jira and tracker evidence intact. Future registrations under an old
// name follow the same local rename or merge as existing assignments.
export function assignmentProject(task: Assignment, settings?: ProjectSettings) {
  const name = task.jira?.project || task.project;
  return settings?.projects.find((project) => project.aliases.includes(name))?.name ?? name;
}

const blank = (name: string): Project => ({ name, hidden: false, aliases: [], folders: [] });
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

// Name-only settings from the previous dashboard must never match by suffix.
export function isFolderPath(value: string) {
  return (
    value.startsWith('/') &&
    value.length <= 4096 &&
    !/[\x00-\x1f\x7f]/.test(value) &&
    (value === '/' ||
      !value
        .slice(1)
        .split('/')
        .some((part) => !part || part === '.' || part === '..'))
  );
}

export function projectCatalog(data: Snapshot) {
  const projects = new Map<string, Project & { assignments: number }>();
  const folders = new Map<string, { name: string; sessions: number; project: string | null }>();
  const hiddenFolders = new Set(data.projectSettings?.hiddenFolders?.filter(isFolderPath));
  // An unassigned folder must remain restorable after its last session disappears.
  for (const name of hiddenFolders) folders.set(name, { name, sessions: 0, project: null });
  for (const project of data.projectSettings?.projects ?? []) {
    projects.set(project.name, { ...project, assignments: 0 });
    for (const name of project.folders)
      folders.set(name, { name, sessions: 0, project: project.name });
  }
  for (const task of data.assignments) {
    const name = assignmentProject(task, data.projectSettings);
    const project = projects.get(name) ?? { ...blank(name), assignments: 0 };
    project.assignments++;
    projects.set(name, project);
  }
  // Skip pathless sessions here so saved rules remain available for removal.
  for (const session of data.sessions) {
    const name = session.cwd;
    if (!name || !isFolderPath(name)) continue;
    const folder = folders.get(name) ?? { name, sessions: 0, project: null };
    folder.sessions++;
    folders.set(name, folder);
  }
  return {
    projects: [...projects.values()].sort(byName),
    hiddenFolders,
    folders: [...folders.values()].sort(
      (a, b) => Number(isFolderPath(b.name)) - Number(isFolderPath(a.name)) || byName(a, b),
    ),
  };
}
export type ProjectCatalog = ReturnType<typeof projectCatalog>;

export class ProjectError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 409,
  ) {
    super(message);
  }
}

export function applyProjectAction(data: Snapshot, action: ProjectAction): ProjectSettings {
  const { projects, folders, hiddenFolders } = projectCatalog(data);
  // Save only edited projects. An untouched Jira label should disappear if
  // its last issue moves to another project on the next sync.
  const saved = new Map(data.projectSettings?.projects.map((p) => [p.name, p]));

  function existing(name: string) {
    const project = projects.find((p) => p.name === name);
    if (!project) throw new ProjectError('Project not found. Check the latest list.', 404);
    return project;
  }

  function available(input: string, current?: string) {
    const name = input.trim();
    if (!name || name.length > 240 || /[\x00-\x1f\x7f]/.test(name))
      throw new ProjectError('Enter a project name of up to 240 characters.', 400);
    if (projects.some((p) => p.name !== current && (p.name === name || p.aliases.includes(name))))
      throw new ProjectError('This name is already in use. Choose another name.');
    return name;
  }

  function save({ name, hidden, aliases, folders }: Project) {
    saved.set(name, { name, hidden, aliases, folders });
  }

  if (action.type === 'create') {
    save(blank(available(action.name)));
  } else if (action.type === 'folderVisibility') {
    if (!isFolderPath(action.folder))
      throw new ProjectError('Choose an absolute folder path.', 400);
    if (action.hidden) hiddenFolders.add(action.folder);
    else hiddenFolders.delete(action.folder);
  } else if (action.type === 'assign') {
    const { folder, project } = action;
    const from = folders.find((item) => item.name === folder)?.project;
    if (!isFolderPath(folder) && !(from && project === null))
      throw new ProjectError('Choose an absolute folder path.', 400);
    if (from && from !== project) {
      const owner = existing(from);
      save({ ...owner, folders: owner.folders.filter((f) => f !== folder) });
    }
    if (project !== null && from !== project) {
      const target = existing(project);
      save({ ...target, folders: [...target.folders, folder].sort() });
    }
  } else {
    const project = existing(action.name);
    switch (action.type) {
      case 'visibility':
        save({ ...project, hidden: action.hidden });
        break;
      case 'delete':
        if (project.assignments || project.folders.length)
          throw new ProjectError('Only projects without assignments or folders can be deleted.');
        saved.delete(project.name);
        break;
      case 'rename': {
        const name = available(action.to, project.name);
        saved.delete(project.name);
        // Renaming back to a former name must not create a cycle.
        const aliases = [...project.aliases, project.name].filter((alias) => alias !== name);
        save({ ...project, name, aliases });
        break;
      }
      case 'merge': {
        const target = existing(action.to);
        if (target === project) throw new ProjectError('Choose a different project to merge into.');
        saved.delete(project.name);
        save({
          ...target,
          aliases: [...target.aliases, project.name, ...project.aliases],
          folders: [...target.folders, ...project.folders].sort(),
        });
        break;
      }
    }
  }
  return {
    revision: (data.projectSettings?.revision ?? 0) + 1,
    projects: [...saved.values()],
    ...(hiddenFolders.size > 0 && { hiddenFolders: [...hiddenFolders].sort() }),
  };
}
