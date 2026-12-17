import * as vscode from 'vscode';
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * The bridge window opens a `.code-workspace` with two folders:
 *   0  an empty anchor folder that never changes
 *   1  the active worktree, swapped in place
 * VS Code restarts the extension host only when folder 0 changes, so swapping
 * folder 1 keeps extensions, terminals and language servers running.
 *
 * Both live in the user's state folder on the host the window is connected to.
 */
export function stateDir(): string {
  switch (process.platform) {
    case 'darwin':
      return join(homedir(), 'Library', 'Application Support', 'worktree-bridge');
    case 'win32':
      return join(process.env['LOCALAPPDATA'] ?? join(homedir(), 'AppData', 'Local'), 'worktree-bridge');
    default:
      return join(process.env['XDG_STATE_HOME'] || join(homedir(), '.local', 'state'), 'worktree-bridge');
  }
}

export const ANCHOR_NAME = 'Worktree Bridge';

function anchorPath(): string {
  return join(stateDir(), 'anchor');
}

function workspaceFilePath(): string {
  return join(stateDir(), 'bridge.code-workspace');
}

export const ACTIVE_SLOT = 1;

/** True when this window is the bridge window: our workspace file with the anchor first. */
export function isBridgeWindow(): boolean {
  const file = vscode.workspace.workspaceFile;
  const folders = vscode.workspace.workspaceFolders ?? [];
  return (
    file?.scheme === 'file' &&
    file.fsPath === workspaceFilePath() &&
    folders[0]?.uri.scheme === 'file' &&
    folders[0].uri.fsPath === anchorPath()
  );
}

/** The worktree in the swappable slot, when this is the bridge window. */
export function activeWorktree(): vscode.Uri | undefined {
  if (!isBridgeWindow()) return undefined;
  return vscode.workspace.workspaceFolders?.[ACTIVE_SLOT]?.uri;
}

/** Writes the bridge workspace with `worktree` in the slot and returns its URI. */
export async function writeBridgeWorkspace(worktree: string): Promise<vscode.Uri> {
  await mkdir(anchorPath(), { recursive: true });
  const workspace = {
    folders: [{ path: anchorPath(), name: ANCHOR_NAME }, { path: worktree }],
    settings: {
      'scm.repositories.selectionMode': 'single',
    },
  };
  await writeFile(workspaceFilePath(), JSON.stringify(workspace, null, 2) + '\n', 'utf8');
  return vscode.Uri.file(workspaceFilePath());
}
