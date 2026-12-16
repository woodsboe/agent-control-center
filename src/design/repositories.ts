import { defaultTerminal, type RepositoryClient, type Checkout } from '@/domain/repositories';
import { terminals } from '@/domain/git';
import { exampleRemote } from './remote';
import { referenceTime } from './example';

export const checkoutExamples: Checkout[] = [
  {
    id: 'frontend',
    taskId: 'a0',
    role: 'Frontend',
    repository: 'montana.next',
    mainPath: '/Users/demo/www/montana.next',
    path: '/Users/demo/.codex/worktrees/8f21/montana.next',
    linked: true,
    branch: 'feature/MON-142',
    originalBranch: 'feature/MON-142',
    commit: 'a3f92bc'.padEnd(40, '0'),
    originalCommit: 'a3f92bc'.padEnd(40, '0'),
    changed: 3,
    upstream: 'origin/feature/MON-142',
    ahead: 2,
    behind: 0,
    checkedAt: referenceTime,
  },
  {
    id: 'backend',
    taskId: 'a0',
    role: 'Backend',
    repository: 'montana.api',
    mainPath: '/Users/demo/www/montana.api',
    path: '/Users/demo/www/montana.api',
    linked: false,
    branch: 'main',
    originalBranch: 'main',
    commit: 'b73e15f'.padEnd(40, '0'),
    originalCommit: 'b73e15f'.padEnd(40, '0'),
    changed: 0,
    upstream: 'origin/main',
    ahead: 0,
    behind: 0,
    checkedAt: referenceTime,
  },
];

// Keep the Storybook examples independent of the host filesystem and application launcher.
export function exampleRepositories(seed = checkoutExamples): RepositoryClient {
  let records = [...seed];
  return {
    async inspect(taskId, change) {
      if (change.action === 'link') {
        if (!change.path.startsWith('~/www/'))
          throw new Error('Choose a folder inside a local Git repository.');
        const path = change.path.replace('~', '/Users/demo');
        const repository = path.split('/').at(-1)!;
        records = [
          ...records.filter((r) => r.path !== path || r.taskId !== taskId),
          {
            ...checkoutExamples[1],
            taskId,
            repository,
            path,
            mainPath: path,
            id: path,
            role: change.role,
          },
        ];
      }
      if (change.action === 'unlink') records = records.filter((r) => r.id !== change.id);
      return {
        repositories: records.filter((r) => r.taskId === taskId),
        terminals: [...terminals],
      };
    },
    terminals: async () => [...terminals],
    test: async () => {},
    open: async () => {},
  };
}
export function exampleDeveloperTools() {
  return {
    client: { ...exampleRepositories(), remote: exampleRemote() },
    preference: defaultTerminal,
    change: () => {},
  };
}
