import * as vscode from 'vscode';
import { editorsUnder, firstTab, isUnder, type SavedEditors, type SavedTab } from './domain/editorState';

const KEY_PREFIX = 'editors:';

function pathOf(uri: string): string | undefined {
  const u = vscode.Uri.parse(uri);
  return u.scheme === 'file' ? u.fsPath : undefined;
}

function toSavedTab(tab: vscode.Tab): SavedTab | undefined {
  const common = { active: tab.isActive, pinned: tab.isPinned };
  if (tab.input instanceof vscode.TabInputText) {
    return { kind: 'text', uri: tab.input.uri.toString(), ...common };
  }
  if (tab.input instanceof vscode.TabInputTextDiff) {
    return {
      kind: 'diff',
      original: tab.input.original.toString(),
      modified: tab.input.modified.toString(),
      label: tab.label,
      ...common,
    };
  }
  return undefined;
}

/** The tabs open in the window whose files lie in `root`. */
export function tabsUnder(root: string): vscode.Tab[] {
  return vscode.window.tabGroups.all.flatMap((g) =>
    g.tabs.filter((t) => {
      const saved = toSavedTab(t);
      if (saved === undefined) return false;
      const p = pathOf(saved.kind === 'text' ? saved.uri : saved.modified);
      return p !== undefined && isUnder(p, root);
    }),
  );
}

export class EditorMemory {
  constructor(private readonly store: vscode.Memento) {}

  async save(root: string): Promise<void> {
    const layout: unknown = await vscode.commands.executeCommand('vscode.getEditorLayout');
    const all: SavedEditors = {
      layout,
      groups: vscode.window.tabGroups.all.map((g) => ({
        viewColumn: g.viewColumn,
        active: g.isActive,
        tabs: g.tabs.map(toSavedTab).filter((t): t is SavedTab => t !== undefined),
      })),
    };
    await this.store.update(KEY_PREFIX + root, editorsUnder(all, root, pathOf));
  }

  get(root: string): SavedEditors | undefined {
    return this.store.get<SavedEditors>(KEY_PREFIX + root);
  }

  /**
   * Shows the first editor as soon as possible: the saved active tab, or `focus`
   * when given. Resolves when that editor is visible; `rest` resolves when every
   * saved tab is back in its group and position.
   */
  restore(root: string, focus: FocusTarget | undefined): { first: Promise<void>; rest: Promise<void> } {
    const saved = this.get(root);
    const first = (async () => {
      if (saved !== undefined && saved.groups.length > 0) {
        await vscode.commands.executeCommand('vscode.setEditorLayout', saved.layout);
      }
      if (focus !== undefined) {
        await showAt(focus, firstTab(saved ?? { layout: undefined, groups: [] })?.group.viewColumn);
        return;
      }
      const lead = saved === undefined ? undefined : firstTab(saved);
      if (lead !== undefined) await openTab(lead.tab, lead.group.viewColumn, false);
    })();
    const rest = first.then(() => (saved === undefined ? undefined : this.reopenInOrder(saved, focus)));
    return { first, rest };
  }

  private async reopenInOrder(saved: SavedEditors, focus: FocusTarget | undefined): Promise<void> {
    const active = firstTab(saved)?.group;
    const groups = [...saved.groups.filter((g) => g !== active), ...(active ? [active] : [])];
    for (const group of groups) {
      for (let i = 0; i < group.tabs.length; i++) {
        const tab = group.tabs[i]!;
        await openTab(tab, group.viewColumn, false);
        await vscode.commands.executeCommand('moveActiveEditor', { to: 'position', by: 'tab', value: i + 1 });
        if (tab.pinned) await vscode.commands.executeCommand('workbench.action.pinEditor');
      }
      const activeTab = group.tabs.find((t) => t.active);
      if (activeTab !== undefined) await openTab(activeTab, group.viewColumn, false);
    }
    if (focus !== undefined) await showAt(focus, active?.viewColumn);
  }
}

export interface FocusTarget {
  readonly uri: vscode.Uri;
  readonly line?: number;
  readonly column?: number;
}

/**
 * Shows the focus file. A file that is already open is shown in its own group;
 * without a line it keeps its cursor and scroll position.
 */
async function showAt(focus: FocusTarget, viewColumn: number | undefined): Promise<void> {
  const openIn = vscode.window.tabGroups.all.find((g) =>
    g.tabs.some((t) => t.input instanceof vscode.TabInputText && t.input.uri.toString() === focus.uri.toString()),
  )?.viewColumn;
  const column = openIn ?? viewColumn;
  const selection =
    focus.line === undefined
      ? undefined
      : new vscode.Range(focus.line - 1, Math.max(0, (focus.column ?? 1) - 1), focus.line - 1, Math.max(0, (focus.column ?? 1) - 1));
  await vscode.window.showTextDocument(focus.uri, {
    ...(column !== undefined ? { viewColumn: column } : {}),
    preview: false,
    ...(selection !== undefined ? { selection } : {}),
  });
}

async function openTab(tab: SavedTab, viewColumn: number, preserveFocus: boolean): Promise<void> {
  const options: vscode.TextDocumentShowOptions = { viewColumn, preview: false, preserveFocus };
  if (tab.kind === 'text') {
    await vscode.window.showTextDocument(vscode.Uri.parse(tab.uri), options);
    return;
  }
  await vscode.commands.executeCommand(
    'vscode.diff',
    vscode.Uri.parse(tab.original),
    vscode.Uri.parse(tab.modified),
    tab.label,
    options,
  );
}
