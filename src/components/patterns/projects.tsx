'use client';

import { useRef, useState, type FormEvent, type RefObject } from 'react';
import { Ellipsis, Folder } from 'lucide-react';
import { Button, Dialog, IconButton, Menu, Select, TextField } from '@/components/ui';
import { isFolderPath, type ProjectAction, type ProjectCatalog } from '@/domain/projects';
import s from './projects.module.css';

export type UpdateProject = (action: ProjectAction, revision: number) => Promise<void>;
type Project = ProjectCatalog['projects'][number];
type Editor = { revision: number } & (
  { type: 'create' } | { type: 'rename' | 'merge' | 'delete'; project: Project }
);

const labels = {
  create: ['New project', 'Create project'],
  rename: ['Rename project', 'Save changes'],
  merge: ['Merge projects', 'Merge projects'],
  delete: ['Delete project?', 'Delete project'],
};

function count(n: number, unit: string) {
  return n + ' ' + unit + (n === 1 ? '' : 's');
}

function option(project: Project) {
  const { name, hidden } = project;
  const suffix = hidden ? ' (hidden)' : name === 'Unassigned' ? ' (project)' : '';
  return { id: name, label: name + suffix };
}

function message(error: unknown) {
  return error instanceof Error ? error.message : 'Could not save the project changes. Try again.';
}

function ProjectDialog({
  editor,
  projects,
  revision,
  updateProject,
  close,
  fallback,
}: {
  editor: Editor;
  projects: Project[];
  revision: number;
  updateProject: UpdateProject;
  close: () => void;
  fallback: RefObject<HTMLButtonElement | null>;
}) {
  const { type } = editor;
  const [title, submitLabel] = labels[type];
  const [value, setValue] = useState(type === 'rename' ? editor.project.name : '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const project = type === 'create' ? undefined : editor.project;
  const current = projects.find((p) => p.name === project?.name);
  const changed =
    revision !== editor.revision || (!!project && current?.assignments !== project.assignments);
  const naming = type === 'create' || type === 'rename';
  const disabled =
    saving ||
    changed ||
    (type !== 'delete' && !value.trim()) ||
    (type === 'rename' && value.trim() === editor.project.name);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    setSaving(true);
    setError('');
    try {
      const action: ProjectAction =
        type === 'create'
          ? { type, name: value.trim() }
          : type === 'delete'
            ? { type, name: editor.project.name }
            : { type, name: editor.project.name, to: type === 'rename' ? value.trim() : value };
      await updateProject(action, editor.revision);
      close();
    } catch (reason) {
      setError(message(reason));
      setSaving(false);
    }
  }

  return (
    <Dialog
      title={title}
      isOpen
      onOpenChange={(open) => {
        if (!open && !saving) close();
      }}
      restoreFocus={({ defaultTarget }) =>
        defaultTarget?.isConnected ? defaultTarget : fallback.current
      }
    >
      <form className={s.form} onSubmit={submit} noValidate>
        {type === 'rename' && (
          <p>
            Future assignments using “{editor.project.name}” will also appear under the new name.
          </p>
        )}
        {type === 'delete' && (
          <p>
            Delete “{editor.project.name}”? It has no assignments or folders. This can’t be undone.
          </p>
        )}
        {type === 'merge' && (
          <>
            <p>
              Move {count(editor.project.assignments, 'assignment')} and{' '}
              {count(editor.project.folders.length, 'folder')} from “{editor.project.name}”. History
              stays intact. Future work using this name will follow the destination. This can’t be
              undone.
            </p>
            <Select
              label="Merge into"
              hideLabel={false}
              placeholder="Choose a project"
              options={projects.filter((p) => p.name !== editor.project.name).map(option)}
              onChange={(to) => {
                setValue(to);
                setError('');
              }}
              isDisabled={saving || changed}
            />
          </>
        )}
        {naming && (
          <TextField
            label="Project name"
            autoFocus
            autoComplete="off"
            maxLength={240}
            isReadOnly={saving || changed}
            value={value}
            onChange={(name) => {
              setValue(name);
              setError('');
            }}
            validationBehavior="aria"
            errorMessage={changed ? undefined : error}
          />
        )}
        {changed ? (
          <p role="alert">
            Projects changed. Cancel and review the latest details before trying again.
          </p>
        ) : (
          !naming && error && <p role="alert">{error}</p>
        )}
        <div className={s.actions}>
          <Button
            variant="secondary"
            autoFocus={type === 'delete'}
            isDisabled={saving}
            onPress={close}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            variant={type === 'delete' ? 'danger' : 'primary'}
            isDisabled={disabled}
            aria-live="polite"
          >
            {saving ? 'Saving…' : submitLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function ProjectManager({
  catalog,
  revision,
  updateProject,
}: {
  catalog: ProjectCatalog;
  revision: number;
  updateProject: UpdateProject;
}) {
  const { projects, folders } = catalog;
  const [editor, setEditor] = useState<Editor>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{ section: 'projects' | 'folders'; message: string }>();
  const create = useRef<HTMLButtonElement>(null);

  async function save(action: ProjectAction) {
    if (pending) return;
    setPending(true);
    setError(undefined);
    try {
      await updateProject(action, revision);
    } catch (reason) {
      setError({
        section: action.type === 'assign' ? 'folders' : 'projects',
        message: message(reason),
      });
    } finally {
      setPending(false);
    }
  }

  const options = [{ id: '', label: 'Unassigned' }, ...projects.map(option)];
  return (
    <div className={s.manager}>
      <section className={s.panel} aria-label="Projects">
        <div className={s.row}>
          <h2>Projects</h2>
          <Button
            ref={create}
            isDisabled={pending}
            onPress={() => setEditor({ type: 'create', revision })}
          >
            New project
          </Button>
        </div>
        <p>Hidden projects stay in All projects. Only empty projects can be deleted.</p>
        {error?.section === 'projects' && <p role="alert">{error.message}</p>}
        {!projects.length && <p>Create a project or register an assignment to get started.</p>}
        {projects.map((project) => {
          const { name, hidden, assignments, folders } = project;
          const visibility = hidden ? 'Show' : 'Hide';
          return (
            <div key={name} className={s.item}>
              <Folder className={s.icon} aria-hidden size={16} />
              <div className={s.details}>
                <strong>{name}</strong>
                <small>
                  {count(assignments, 'assignment')} · {count(folders.length, 'folder')}
                </small>
              </div>
              <div className={s.actions}>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={visibility + ' ' + name}
                  isDisabled={pending}
                  onPress={() => save({ type: 'visibility', name, hidden: !hidden })}
                >
                  {visibility}
                </Button>
                <Menu
                  label={'Project actions for ' + name}
                  trigger={
                    <IconButton
                      size="sm"
                      aria-label={'Project actions for ' + name}
                      isDisabled={pending}
                    >
                      <Ellipsis size={16} />
                    </IconButton>
                  }
                  items={[
                    { id: 'rename', label: 'Rename' },
                    { id: 'merge', label: 'Merge into…', isDisabled: projects.length < 2 },
                    {
                      id: 'delete',
                      label: 'Delete…',
                      isDisabled: !!(assignments || folders.length),
                    },
                  ]}
                  onAction={(type) => {
                    if (type === 'rename' || type === 'merge' || type === 'delete')
                      setEditor({ type, project, revision });
                  }}
                />
              </div>
            </div>
          );
        })}
      </section>
      <section className={s.panel} aria-label="Session folders">
        <h2>Session folders</h2>
        <p>
          Each rule matches one exact folder path. Sessions without a recorded path stay in Agents.
        </p>
        {error?.section === 'folders' && <p role="alert">{error.message}</p>}
        {!folders.length && <p>Folder paths appear when Codex reports a session.</p>}
        {folders.map(({ name, sessions, project }) => {
          const known = isFolderPath(name);
          return (
            <div className={s.item + (known ? ' ' + s.folder : '')} key={name}>
              <div className={s.details}>
                <code>{name}</code>
                {(known || sessions > 0) && (
                  <small>
                    {count(sessions, 'session')}
                    {!known && ' · Path unavailable'}
                  </small>
                )}
                {!known && project && (
                  <small>Old rule for {project} · Inactive until you assign a full path.</small>
                )}
              </div>
              {known ? (
                <Select
                  className={s.select}
                  label={'Assign ' + name}
                  options={options}
                  value={project ?? ''}
                  isDisabled={pending || !projects.length}
                  onChange={(to) => save({ type: 'assign', folder: name, project: to || null })}
                />
              ) : (
                project && (
                  <Button
                    variant="ghost"
                    size="sm"
                    isDisabled={pending}
                    aria-label={'Remove old rule for ' + name}
                    onPress={() => save({ type: 'assign', folder: name, project: null })}
                  >
                    Remove
                  </Button>
                )
              )}
            </div>
          );
        })}
      </section>
      {editor && (
        <ProjectDialog
          editor={editor}
          projects={projects}
          revision={revision}
          updateProject={updateProject}
          close={() => setEditor(undefined)}
          fallback={create}
        />
      )}
    </div>
  );
}
