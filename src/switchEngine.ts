import * as vscode from 'vscode';
import { ACTIVE_SLOT, activeWorktree } from './bridgeWorkspace';
import { isUnder } from './domain/editorState';
import { EditorMemory, tabsUnder, type FocusTarget } from './editorMemory';

export interface SwitchTiming {
  readonly from: string | undefined;
  readonly to: string;
  /** From the request until the first editor is visible. */
  readonly firstEditorMs: number;
  /** From the request until the folder swap is done and every editor is back. */
  readonly totalMs: number;
}

export type SwitchResult = { readonly switched: true; readonly timing: SwitchTiming } | { readonly switched: false; readonly reason: 'same-worktree' | 'cancelled' };

/**
 * Swaps the worktree in the bridge window's second folder slot and brings its
 * editors back. The first folder never changes, so the extension host keeps running.
 */
export class SwitchEngine {
  private busy = false;

  constructor(
    private readonly memory: EditorMemory,
    private readonly confirmSaveDirty: (count: number, worktree: string) => Promise<boolean>,
  ) {}

  get switching(): boolean {
    return this.busy;
  }

  async switchTo(root: string, focus: FocusTarget | undefined): Promise<SwitchResult> {
    const current = activeWorktree()?.fsPath;
    if (current === root) {
      if (focus !== undefined) await this.memory.restore(root, focus).first;
      return { switched: false, reason: 'same-worktree' };
    }
    if (this.busy) throw new Error('a worktree switch is already running');
    this.busy = true;
    const t0 = performance.now();
    try {
      if (current !== undefined) {
        const dirty = vscode.workspace.textDocuments.filter(
          (d) => d.isDirty && d.uri.scheme === 'file' && isUnder(d.uri.fsPath, current),
        );
        if (dirty.length > 0) {
          if (!(await this.confirmSaveDirty(dirty.length, current))) return { switched: false, reason: 'cancelled' };
          for (const d of dirty) {
            if (!(await d.save())) throw new Error(`could not save ${d.uri.fsPath}`);
          }
        }
        await this.memory.save(current);
        const closed = await vscode.window.tabGroups.close(tabsUnder(current), true);
        if (!closed) throw new Error(`could not close the editors of ${current}`);
      }

      const swapped = new Promise<void>((resolve) => {
        const sub = vscode.workspace.onDidChangeWorkspaceFolders(() => {
          sub.dispose();
          resolve();
        });
      });
      const count = vscode.workspace.workspaceFolders?.length ?? 0;
      const accepted = vscode.workspace.updateWorkspaceFolders(
        ACTIVE_SLOT,
        Math.max(0, count - ACTIVE_SLOT),
        { uri: vscode.Uri.file(root) },
      );
      if (!accepted) throw new Error(`VS Code refused to put ${root} in the workspace`);

      // Editors open by absolute path, so the first one need not wait for the folder swap.
      const { first, rest } = this.memory.restore(root, focus);
      await first;
      const firstEditorMs = performance.now() - t0;
      await Promise.all([swapped, rest]);
      return {
        switched: true,
        timing: { from: current, to: root, firstEditorMs, totalMs: performance.now() - t0 },
      };
    } finally {
      this.busy = false;
    }
  }
}
