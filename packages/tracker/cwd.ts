import { isAbsolute, normalize, parse, sep } from 'node:path';

// Keep the directory Codex reported, including symlinks. Never resolve a
// relative path against the hook process or read the filesystem.
export function normalizedCwd(value: unknown): string | undefined {
  if (
    typeof value !== 'string' ||
    value.length > 4096 ||
    /[\x00-\x1f\x7f]/.test(value) ||
    !isAbsolute(value)
  )
    return;
  const path = normalize(value);
  return path.endsWith(sep) && path !== parse(path).root ? path.slice(0, -1) : path;
}
