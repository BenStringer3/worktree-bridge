import { describe, expect, it } from 'vitest';
import { editorsUnder, firstTab, isUnder, type SavedEditors } from '../../src/domain/editorState';
import { InvalidOpenRequest, parseOpenRequest, remoteTypeOf } from '../../src/domain/openRequest';
import { parseWorktreeList } from '../../src/domain/worktrees';

describe('parseOpenRequest', () => {
  it.each([
    ['path=/r/wt-a', { path: '/r/wt-a' }],
    ['path=/r/wt-a/src/x.ts&line=42&col=7', { path: '/r/wt-a/src/x.ts', line: 42, column: 7 }],
    // vscode.Uri#query is already decoded, so the "+" in an authority arrives literally.
    ['authority=ssh-remote+box&path=/home/me/wt', { authority: 'ssh-remote+box', path: '/home/me/wt' }],
    ['path=/a b/c&line=1', { path: '/a b/c', line: 1 }],
    ['path=C:/work/wt&line=3', { path: 'C:/work/wt', line: 3 }],
    ['path=/x&authority=', { path: '/x' }],
  ])('%s', (query, expected) => {
    expect(parseOpenRequest(query)).toEqual(expected);
  });

  it.each([
    ['', /"path" must be an absolute path/],
    ['path=relative/x', /"path" must be an absolute path/],
    ['path=/x&line=0', /"line" must be a positive integer/],
    ['path=/x&line=2.5', /"line" must be a positive integer/],
    ['path=/x&col=3', /"col" needs "line"/],
  ])('rejects %j', (query, message) => {
    expect(() => parseOpenRequest(query)).toThrow(InvalidOpenRequest);
    expect(() => parseOpenRequest(query)).toThrow(message);
  });

  it('reads the remote type of an authority', () => {
    expect(remoteTypeOf('ssh-remote+box')).toBe('ssh-remote');
    expect(remoteTypeOf('wsl+Ubuntu')).toBe('wsl');
    expect(remoteTypeOf('tunnel')).toBe('tunnel');
  });
});

describe('parseWorktreeList', () => {
  it('parses main, branch, detached, locked, prunable and bare entries', () => {
    const out = [
      'worktree /r/main',
      'HEAD 1111111111111111111111111111111111111111',
      'branch refs/heads/main',
      '',
      'worktree /r/wt-a',
      'HEAD 2222222222222222222222222222222222222222',
      'branch refs/heads/feature/a',
      'locked',
      '',
      'worktree /r/wt-b',
      'HEAD 3333333333333333333333333333333333333333',
      'detached',
      'prunable gitdir file points to non-existent location',
      '',
      'worktree /r/bare.git',
      'bare',
      '',
    ].join('\n');
    expect(parseWorktreeList(out)).toEqual([
      { path: '/r/main', head: '1'.repeat(40), branch: 'main', bare: false, detached: false, locked: false, prunable: false },
      { path: '/r/wt-a', head: '2'.repeat(40), branch: 'feature/a', bare: false, detached: false, locked: true, prunable: false },
      { path: '/r/wt-b', head: '3'.repeat(40), bare: false, detached: true, locked: false, prunable: true },
      { path: '/r/bare.git', bare: true, detached: false, locked: false, prunable: false },
    ]);
  });

  it('fails on output it does not understand', () => {
    expect(() => parseWorktreeList('fatal: not a git repository')).toThrow(/unexpected git worktree list output/);
  });
});

describe('editor state', () => {
  const pathOf = (uri: string) => (uri.startsWith('file://') ? uri.slice('file://'.length) : undefined);
  const saved: SavedEditors = {
    layout: { orientation: 0, groups: [{}, {}] },
    groups: [
      {
        viewColumn: 1,
        active: false,
        tabs: [
          { kind: 'text', uri: 'file:///r/wt-a/x.ts', active: true, pinned: true },
          { kind: 'text', uri: 'file:///r/wt-ab/y.ts', active: false, pinned: false },
          { kind: 'text', uri: 'untitled:Untitled-1', active: false, pinned: false },
        ],
      },
      {
        viewColumn: 2,
        active: true,
        tabs: [
          { kind: 'diff', original: 'git:/r/wt-a/z.ts', modified: 'file:///r/wt-a/z.ts', label: 'z.ts', active: false, pinned: false },
          { kind: 'text', uri: 'file:///r/wt-a/w.ts', active: true, pinned: false },
        ],
      },
      { viewColumn: 3, active: false, tabs: [{ kind: 'text', uri: 'file:///etc/hosts', active: true, pinned: false }] },
    ],
  };

  it('treats a sibling with a shared prefix as outside the root', () => {
    expect(isUnder('/r/wt-a/x.ts', '/r/wt-a')).toBe(true);
    expect(isUnder('/r/wt-a', '/r/wt-a/')).toBe(true);
    expect(isUnder('/r/wt-ab/y.ts', '/r/wt-a')).toBe(false);
  });

  it('keeps only tabs in the worktree and drops emptied groups', () => {
    const kept = editorsUnder(saved, '/r/wt-a', pathOf);
    expect(kept.layout).toBe(saved.layout);
    expect(kept.groups.map((g) => g.viewColumn)).toEqual([1, 2]);
    expect(kept.groups[0]!.tabs).toHaveLength(1);
    expect(kept.groups[1]!.tabs.map((t) => t.kind)).toEqual(['diff', 'text']);
  });

  it('shows the active tab of the active group first', () => {
    const lead = firstTab(editorsUnder(saved, '/r/wt-a', pathOf));
    expect(lead?.group.viewColumn).toBe(2);
    expect(lead?.tab).toMatchObject({ kind: 'text', uri: 'file:///r/wt-a/w.ts' });
    expect(firstTab({ layout: undefined, groups: [] })).toBeUndefined();
  });
});
