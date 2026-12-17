/**
 * The editors that belong to one worktree, as saved when the window leaves it.
 * URIs are strings so the state can be stored in `Memento`.
 */
export type SavedTab =
  | { readonly kind: 'text'; readonly uri: string; readonly active: boolean; readonly pinned: boolean }
  | {
      readonly kind: 'diff';
      readonly original: string;
      readonly modified: string;
      readonly label: string;
      readonly active: boolean;
      readonly pinned: boolean;
    };

export interface SavedGroup {
  readonly viewColumn: number;
  readonly active: boolean;
  readonly tabs: readonly SavedTab[];
}

export interface SavedEditors {
  /** The value of `vscode.getEditorLayout`, passed back to `vscode.setEditorLayout` as is. */
  readonly layout: unknown;
  readonly groups: readonly SavedGroup[];
}

/** True when `path` is `root` or inside it. Both are absolute paths with `/` separators. */
export function isUnder(path: string, root: string): boolean {
  const r = root.endsWith('/') ? root.slice(0, -1) : root;
  return path === r || path.startsWith(r + '/');
}

/** The path a tab is judged by: the file for text tabs, the modified side for diffs. */
export function tabPath(tab: SavedTab, pathOf: (uri: string) => string | undefined): string | undefined {
  return pathOf(tab.kind === 'text' ? tab.uri : tab.modified);
}

/** Keeps only the tabs whose file lies in `root`, and drops groups left empty. */
export function editorsUnder(
  saved: SavedEditors,
  root: string,
  pathOf: (uri: string) => string | undefined,
): SavedEditors {
  const groups = saved.groups
    .map((g) => ({
      ...g,
      tabs: g.tabs.filter((t) => {
        const p = tabPath(t, pathOf);
        return p !== undefined && isUnder(p, root);
      }),
    }))
    .filter((g) => g.tabs.length > 0);
  return { layout: saved.layout, groups };
}

/** The tab to show first: the active tab of the active group, else the first tab anywhere. */
export function firstTab(saved: SavedEditors): { group: SavedGroup; tab: SavedTab } | undefined {
  const group = saved.groups.find((g) => g.active) ?? saved.groups[0];
  if (group === undefined) return undefined;
  const tab = group.tabs.find((t) => t.active) ?? group.tabs[0];
  return tab === undefined ? undefined : { group, tab };
}
