export type GitInfo = {
  path: string;
  mainPath: string;
  repository: string;
  linked: boolean;
  branch: string | null;
  commit: string | null;
  changed: number;
  upstream: string | null;
  ahead: number | null;
  behind: number | null;
};

export const terminals = ['warp', 'iterm', 'terminal'] as const;
export type Terminal = (typeof terminals)[number];
export type TerminalMode = 'tab' | 'window';
