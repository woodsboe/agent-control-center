'use client';
import { useRef, useState, type ReactNode } from 'react';
import {
  Activity,
  Bot,
  Folder,
  Inbox,
  Layers,
  LayoutDashboard,
  ListTodo,
  Menu,
  Moon,
  PanelLeft,
  Plus,
  Settings,
  Sun,
  Unplug,
  type LucideIcon,
} from 'lucide-react';
import {
  Button,
  IconButton,
  Badge,
  EmptyState,
  Dialog,
  Select,
  Table,
  TableHeader,
  TableBody,
  Column,
  Row,
  Cell,
  Switch,
  Skeleton,
} from '@/components/ui';
import { collect, sessionLabel, type Work } from '@/domain/view';
import {
  assignmentProject,
  folderLabel,
  isFolderPath,
  projectCatalog,
  type ProjectCatalog,
} from '@/domain/projects';
import type { Workspace as Model } from '@/domain/workspace';
import { AssignmentDetails, AssignmentList, type LoadHistory } from './assignments';
import { AddJiraIssueDialog, type AddJiraIssue } from './add-jira-issue';
import type { CompleteAssignment } from './assignment-completion';
import { DeveloperTools, type DeveloperToolsProps } from './developer-tools';
import { ProjectManager, type UpdateProject } from './projects';
import { Connections } from './remote-settings';
import { ActivityTimeline, AttentionQueue, Handoff, StatusIndicator, TimeAgo } from './activity';
import s from './workspace.module.css';

export const views = {
  Overview: LayoutDashboard,
  Assignments: ListTodo,
  Agents: Bot,
  'Needs attention': Inbox,
  Activity: Activity,
  Projects: Folder,
  Settings: Settings,
};
export type View = keyof typeof views;
// Tracker and Jira labels can contain punctuation, including a literal '*'.
const all = '';
function NavigationItem({
  selected,
  icon: Icon,
  label,
  action,
  count,
}: {
  selected: boolean;
  icon: LucideIcon;
  label: string;
  action: () => void;
  count?: number;
}) {
  return (
    <Button
      variant="ghost"
      className={s.navItem}
      aria-current={selected ? 'page' : undefined}
      onPress={action}
    >
      <Icon size={16} />
      <span>{label}</span>
      {!!count && <small>{count}</small>}
    </Button>
  );
}
function Navigation({
  view,
  goto,
  project,
  projects,
  paths,
  choose,
  count,
}: {
  view: View;
  goto: (v: View) => void;
  project: string;
  projects: ProjectCatalog['projects'];
  paths: string[];
  choose: (p: string) => void;
  count: number;
}) {
  return (
    <div className={s.navigation}>
      <div className={s.brand}>
        <span>
          <Layers size={17} />
        </span>{' '}
        Control Center
      </div>
      <nav aria-label="Workspace">
        {(Object.keys(views) as View[])
          .filter((v) => v !== 'Settings' && v !== 'Projects')
          .map((v) => (
            <NavigationItem
              key={v}
              label={v}
              selected={view === v}
              icon={views[v]}
              action={() => goto(v)}
              count={v === 'Needs attention' ? count : 0}
            />
          ))}
      </nav>
      <nav aria-label="Projects" className={s.projects}>
        <div className={s.projectHeading}>
          <h2>Projects</h2>
          <Button
            aria-label="Manage projects"
            aria-current={view === 'Projects' ? 'page' : undefined}
            variant="ghost"
            size="sm"
            onPress={() => goto('Projects')}
          >
            Manage
          </Button>
        </div>
        {projects.map(({ name, folders }) => (
          <div key={name}>
            <NavigationItem
              label={name}
              selected={name === project}
              icon={Folder}
              action={() => choose(name === project ? all : name)}
            />
            {folders.length > 0 && (
              <ul aria-label={'Folders in ' + name}>
                {folders.map((folder) => (
                  <li key={folder} title={folder}>
                    {folderLabel(folder, paths)}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </nav>
      <footer>
        <NavigationItem
          label="Settings"
          icon={Settings}
          action={() => goto('Settings')}
          selected={view === 'Settings'}
        />
        <div>Local workspace</div>
      </footer>
    </div>
  );
}
function Panel({ title, children, count }: { title: string; children: ReactNode; count?: number }) {
  return (
    <section className={s.panel}>
      <h2>
        {title}
        {count !== undefined && <code>{count}</code>}
      </h2>
      {children}
    </section>
  );
}
function Summary({
  items,
  sessions,
  attention,
}: {
  items: Work[];
  sessions: Model['sessions'];
  attention: Model['attention'];
}) {
  const stats = [
    ['Assignments', items.length],
    ['Running', sessions.filter((a) => a.state === 'running').length],
    ['Waiting', attention.filter((a) => a.kind !== 'review').length],
    ['In review', attention.filter((a) => a.kind === 'review').length],
  ];
  return (
    <dl className={s.stats}>
      {stats.map(([name, total]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{total}</dd>
        </div>
      ))}
    </dl>
  );
}
export function AgentTable({
  sessions,
  items,
  open,
  now,
}: {
  sessions: Model['sessions'];
  items: Work[];
  open: (id: string) => void;
  now: number;
}) {
  return sessions.length ? (
    <Table aria-label="Agent sessions">
      <TableHeader>
        <Column isRowHeader>Agent</Column>
        <Column>Assignment</Column>
        <Column>Status</Column>
        <Column>Latest</Column>
        <Column>Conversation</Column>
      </TableHeader>
      <TableBody>
        {sessions.map((agent) => {
          const tasks = items.filter((t) => t.contributions.some((r) => r.sessionId === agent.id));
          return (
            <Row key={agent.id} id={agent.id} textValue={sessionLabel(agent)}>
              <Cell>
                <strong>{sessionLabel(agent)}</strong>
                <small className={s.parent} title={agent.cwd}>
                  {agent.parentId ? 'Child of ' + agent.parentId.slice(-6) : agent.project}
                </small>
              </Cell>
              <Cell>
                {tasks.length
                  ? tasks.map((t) => (
                      <Button
                        variant="plain"
                        key={t.id}
                        className={s.link}
                        onPress={() => open(t.id)}
                      >
                        {t.title}
                      </Button>
                    ))
                  : 'Unassigned'}
              </Cell>
              <Cell>
                <StatusIndicator state={agent.state} />
              </Cell>
              <Cell>
                <TimeAgo time={agent.updatedAt} now={now} />
              </Cell>
              <Cell>
                <Handoff session={agent} />
              </Cell>
            </Row>
          );
        })}
      </TableBody>
    </Table>
  ) : (
    <EmptyState
      title="No agent sessions yet"
      icon={<Bot />}
      description="New local sessions will appear once the Codex hooks are enabled."
    />
  );
}
function Preferences({
  data,
  dark,
  toggleTheme,
  refresh,
  developerTools,
}: {
  data: Model;
  developerTools: DeveloperToolsProps;
  dark: boolean;
  toggleTheme: () => void;
  refresh?: () => Promise<void>;
}) {
  const [feedback, setFeedback] = useState('');
  const { tracking, jira } = data;
  const rows = [
    ['Lifecycle hooks', tracking.hooksEnabled && tracking.hooksInstalled],
    ['MCP server', tracking.mcpInstalled],
    ['Reporting instructions', tracking.instructionsInstalled],
  ] as const;
  return (
    <div className={s.preferences}>
      <Panel title="Appearance">
        <Switch isSelected={dark} onChange={toggleTheme}>
          Dark mode
        </Switch>
      </Panel>
      <Panel title="Developer tools">
        <DeveloperTools {...developerTools} />
      </Panel>
      {developerTools.client.remote && <Connections client={developerTools.client.remote} />}
      <Panel title="Codex tracking">
        {rows.map(([name, ok]) => (
          <div className={s.prefRow} key={name}>
            {name}
            <Badge tone={ok ? 'success' : 'neutral'}>{ok ? 'Configured' : 'Not configured'}</Badge>
          </div>
        ))}
        {tracking.error && <p role="alert">{tracking.error}</p>}
        <p>
          Run <code>pnpm tracker install</code> in the project directory. Review the hooks in Codex,
          then restart Codex. Check the configuration with <code>pnpm tracker doctor</code>.
        </p>
        <p>
          Activity history is retained for {data.retentionDays} days. Configure retention with{' '}
          <code>ACC_RETENTION_DAYS</code>.
        </p>
      </Panel>
      <Panel title="Jira Cloud">
        <div className={s.prefRow}>
          {jira.site || 'Not connected'}
          <Badge>Read only</Badge>
        </div>
        {jira.site ? (
          <>
            <p>
              Linked issues refresh every five minutes.{' '}
              {jira.lastAttempt && 'Last attempt ' + new Date(jira.lastAttempt).toLocaleString()}
            </p>
            <Button
              variant="secondary"
              isDisabled={!refresh || jira.refreshing || feedback === 'Refreshing…'}
              onPress={async () => {
                setFeedback('Refreshing…');
                try {
                  await refresh?.();
                  setFeedback('Refresh complete');
                } catch {
                  setFeedback('Refresh failed. Check your connection and credentials.');
                }
              }}
            >
              Refresh linked issues
            </Button>
            <p role="status">{feedback}</p>
          </>
        ) : (
          <p>
            Run <code>pnpm jira setup</code> in a terminal to store your scoped API token in macOS
            Keychain.
          </p>
        )}
      </Panel>
    </div>
  );
}
export function Loading({ failed = false }: { failed?: boolean }) {
  return (
    <main className={s.loading}>
      {failed ? (
        <EmptyState
          icon={<Unplug />}
          title="Reconnecting to the tracker"
          description="Keep the local server running. This view will retry automatically."
        />
      ) : (
        <div role="status" aria-busy="true" aria-label="Loading workspace">
          <Skeleton width="32%" height={26} />
          <Skeleton height={86} />
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} height={54} />
          ))}
        </div>
      )}
    </main>
  );
}

export type WorkspaceProps = {
  data: Model;
  developerTools: DeveloperToolsProps;
  now: number;
  connected: boolean;
  dark: boolean;
  toggleTheme: () => void;
  initialView?: View;
  addIssue: AddJiraIssue;
  completeAssignment: CompleteAssignment;
  updateProject: UpdateProject;
  refresh?: () => Promise<void>;
  loadHistory?: LoadHistory;
};
export function Workspace({
  data,
  developerTools,
  now,
  connected,
  dark,
  toggleTheme,
  initialView = 'Overview',
  addIssue,
  completeAssignment,
  updateProject,
  refresh,
  loadHistory,
}: WorkspaceProps) {
  const [view, setView] = useState<View>(initialView),
    [project, setProject] = useState(all),
    [collapsed, setCollapsed] = useState(false),
    [mobile, setMobile] = useState(false),
    [adding, setAdding] = useState(false),
    [listVersion, resetFilters] = useState(0),
    [details, setDetails] = useState<{ id: string; fromJira?: boolean }>();
  const addButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const tasks = collect(data);
  const catalog = projectCatalog(data);
  const paths = catalog.folders.map((folder) => folder.name).filter(isFolderPath);
  const projects = catalog.projects
    .filter((p) => !p.hidden)
    .map((p) => ({
      ...p,
      folders: p.folders.filter(isFolderPath),
    }));
  const filter = projects.find((p) => p.name === project || p.aliases.includes(project));
  const selected = filter?.name ?? all;
  const items = tasks.filter((t) => selected === all || t.project === selected);
  const active = items.filter((t) => !t.complete);
  const ids = new Set(items.map((t) => t.id)),
    bound = new Set(items.flatMap((t) => t.contributions.map((r) => r.sessionId)));
  const sessions = data.sessions.filter(
    (a) => !filter || (a.cwd && filter.folders.includes(a.cwd)) || bound.has(a.id),
  );
  const matches = (e: { taskId?: string; sessionId?: string }) =>
    selected === all || (e.taskId ? ids.has(e.taskId) : sessions.some((a) => a.id === e.sessionId));
  const attention = data.attention.filter(matches),
    events = data.events.filter(matches);
  const current = tasks.find((t) => t.id === details?.id);
  function open(id: string) {
    setDetails({ id });
  }
  function goto(next: View) {
    if (next === 'Projects') setProject(all);
    setView(next);
    setMobile(false);
  }
  function choose(p: string) {
    setProject(p);
    setMobile(false);
    if (view === 'Settings' || view === 'Projects') goto('Overview');
  }
  const navigation = (
    <Navigation
      {...{ view, goto, choose, projects, paths, project: selected, count: attention.length }}
    />
  );
  const overview = view === 'Overview';
  const status = connected ? 'Live' : 'Reconnecting';
  const Theme = dark ? Sun : Moon;
  const empty = (
    <EmptyState
      icon={<ListTodo size={22} />}
      title={items.length ? 'No active assignments' : 'No assignments yet'}
      description={
        items.length
          ? 'All assignments in this project are complete.'
          : data.jira.site
            ? 'Add a Jira issue or ask Codex to register a task.'
            : data.tracking.mcpInstalled
              ? 'Ask Codex to register a task to start tracking progress.'
              : 'Connect Codex to track your Jira and standalone work.'
      }
    >
      <Button variant="secondary" onPress={() => goto(items.length ? 'Assignments' : 'Settings')}>
        {items.length ? 'View completed work' : 'Tracking settings'}
      </Button>
    </EmptyState>
  );
  return (
    <div className={s.shell}>
      {!collapsed && <aside className={s.sidebar}>{navigation}</aside>}
      {mobile && (
        <Dialog title="Navigation" isOpen onOpenChange={setMobile}>
          {navigation}
        </Dialog>
      )}
      <div className={s.page}>
        <header className={s.toolbar}>
          <IconButton
            className={s.desktop}
            aria-label="Toggle sidebar"
            onPress={() => setCollapsed(!collapsed)}
          >
            <PanelLeft size={17} />
          </IconButton>
          <IconButton
            className={s.mobile}
            aria-label="Open navigation"
            onPress={() => setMobile(true)}
          >
            <Menu size={17} />
          </IconButton>
          <strong>{view}</strong>
          <span role="status">
            <Badge dot tone={connected ? 'success' : 'warning'}>
              {status}
            </Badge>
          </span>
          <IconButton aria-label={dark ? 'Use light mode' : 'Use dark mode'} onPress={toggleTheme}>
            <Theme size={17} />
          </IconButton>
        </header>
        <main className={s.content}>
          <div className={s.title}>
            <h1 ref={heading} tabIndex={-1}>
              {overview ? 'Workspace overview' : view === 'Projects' ? 'Manage projects' : view}
            </h1>
            {view !== 'Settings' && view !== 'Projects' && (
              <div className={s.titleActions}>
                <Select
                  label="Project"
                  options={[
                    { id: all, label: 'All projects' },
                    ...projects.map(({ name }) => ({
                      id: name,
                      label: name === 'All projects' ? name + ' (project)' : name,
                    })),
                  ]}
                  value={selected}
                  onChange={choose}
                />
                {(overview || view === 'Assignments') && (
                  <Button ref={addButton} onPress={() => setAdding(true)}>
                    <Plus aria-hidden size={16} /> Add Jira issue
                  </Button>
                )}
              </div>
            )}
          </div>
          {data.jira.error && (
            <p className={s.warn} role="alert">
              {data.jira.error}
            </p>
          )}
          {overview && <Summary items={active} sessions={sessions} attention={attention} />}
          {(overview || view === 'Assignments') && (
            <div className={overview ? s.columns : s.single}>
              <section>
                {overview && (
                  <div className={s.sectionHead}>
                    <h2>Active assignments</h2>
                    <Button variant="ghost" size="sm" onPress={() => goto('Assignments')}>
                      View all →
                    </Button>
                  </div>
                )}
                <AssignmentList
                  key={view + selected + ':' + listVersion}
                  items={overview ? active : items}
                  agents={sessions}
                  {...{ now, open, empty }}
                />
              </section>
              {overview && (
                <div className={s.rail}>
                  <Panel title="Needs attention" count={attention.length}>
                    <AttentionQueue data={data} items={attention.slice(0, 3)} open={open} />
                    {attention.length > 3 && (
                      <Button variant="ghost" onPress={() => goto('Needs attention')}>
                        Show all requests
                      </Button>
                    )}
                  </Panel>
                  <Panel title="Recent activity">
                    <ActivityTimeline data={data} events={events.slice(0, 5)} {...{ now, open }} />
                  </Panel>
                </div>
              )}
            </div>
          )}
          {view === 'Agents' && <AgentTable {...{ sessions, open, now }} items={tasks} />}
          {view === 'Needs attention' && (
            <AttentionQueue data={data} items={attention} open={open} />
          )}
          {view === 'Activity' && <ActivityTimeline {...{ events, now, data, open }} />}
          {view === 'Projects' && (
            <ProjectManager
              catalog={catalog}
              revision={data.projectSettings?.revision ?? 0}
              updateProject={updateProject}
            />
          )}
          {view === 'Settings' && (
            <Preferences {...{ data, dark, toggleTheme, refresh, developerTools }} />
          )}
        </main>
      </div>
      {adding && (
        <AddJiraIssueDialog
          site={data.jira.site}
          assignments={data.assignments}
          addIssue={addIssue}
          onClose={() => setAdding(false)}
          onSettings={() => {
            setAdding(false);
            goto('Settings');
          }}
          onSelect={(task) => {
            setAdding(false);
            if (selected !== all && selected !== assignmentProject(task, data.projectSettings))
              choose(all);
            if (overview && tasks.find((t) => t.id === task.id)?.complete) goto('Assignments');
            resetFilters((version) => version + 1);
            // The import dialog's trigger is also the return target for the drawer.
            setDetails({ id: task.id, fromJira: true });
          }}
        />
      )}
      {current && (
        <AssignmentDetails
          key={current.id}
          developerTools={developerTools}
          data={data}
          task={current}
          now={now}
          loadHistory={loadHistory}
          completeAssignment={completeAssignment}
          restoreFocus={
            details?.fromJira ? addButton : ({ defaultTarget }) => defaultTarget ?? heading.current
          }
          close={() => setDetails(undefined)}
        />
      )}
    </div>
  );
}
