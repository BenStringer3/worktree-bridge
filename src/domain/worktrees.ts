export interface Worktree {
  readonly path: string;
  /** Short branch name, or undefined when HEAD is detached or the worktree is bare. */
  readonly branch?: string;
  readonly head?: string;
  readonly bare: boolean;
  readonly detached: boolean;
  readonly locked: boolean;
  readonly prunable: boolean;
}

/** Parses `git worktree list --porcelain`. The first entry is the main worktree. */
export function parseWorktreeList(porcelain: string): Worktree[] {
  const worktrees: Worktree[] = [];
  for (const block of porcelain.split(/\n\s*\n/)) {
    const lines = block.split('\n').filter((l) => l !== '');
    if (lines.length === 0) continue;
    const first = lines[0]!;
    if (!first.startsWith('worktree ')) {
      throw new Error(`unexpected git worktree list output: ${JSON.stringify(first)}`);
    }
    let branch: string | undefined;
    let head: string | undefined;
    let bare = false;
    let detached = false;
    let locked = false;
    let prunable = false;
    for (const line of lines.slice(1)) {
      const [key] = line.split(' ', 1);
      const value = line.slice((key ?? '').length + 1);
      switch (key) {
        case 'HEAD':
          head = value;
          break;
        case 'branch':
          branch = value.replace(/^refs\/heads\//, '');
          break;
        case 'bare':
          bare = true;
          break;
        case 'detached':
          detached = true;
          break;
        case 'locked':
          locked = true;
          break;
        case 'prunable':
          prunable = true;
          break;
      }
    }
    worktrees.push({
      path: first.slice('worktree '.length),
      ...(branch !== undefined ? { branch } : {}),
      ...(head !== undefined ? { head } : {}),
      bare,
      detached,
      locked,
      prunable,
    });
  }
  return worktrees;
}
