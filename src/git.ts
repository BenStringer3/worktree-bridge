import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { parseWorktreeList, type Worktree } from './domain/worktrees';

export class GitError extends Error {
  override readonly name = 'GitError';
  constructor(
    message: string,
    readonly exitCode: number | undefined,
    readonly stderr: string,
  ) {
    super(message);
  }
}

function git(cwd: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const code = typeof err.code === 'number' ? err.code : undefined;
        reject(new GitError(`git ${args.join(' ')} failed in ${cwd}: ${stderr.trim() || err.message}`, code, stderr));
        return;
      }
      resolve(stdout);
    });
  });
}

/**
 * The root of the worktree that contains `path` (a file or a folder),
 * or undefined when `path` is not inside a git worktree.
 */
export async function worktreeRootOf(path: string): Promise<string | undefined> {
  const dir = (await stat(path)).isDirectory() ? path : dirname(path);
  try {
    return (await git(dir, ['rev-parse', '--show-toplevel'])).trim();
  } catch (e) {
    if (e instanceof GitError && /not a git repository/i.test(e.stderr)) return undefined;
    throw e;
  }
}

/** All worktrees of the repository that `worktreePath` belongs to, main worktree first. */
export async function listWorktrees(worktreePath: string): Promise<Worktree[]> {
  return parseWorktreeList(await git(worktreePath, ['worktree', 'list', '--porcelain']));
}
