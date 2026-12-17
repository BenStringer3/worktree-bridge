import * as vscode from 'vscode';
import { stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { activeWorktree, isBridgeWindow, writeBridgeWorkspace } from './bridgeWorkspace';
import { InvalidOpenRequest, parseOpenRequest, remoteTypeOf, type OpenRequest } from './domain/openRequest';
import { EditorMemory, type FocusTarget } from './editorMemory';
import { listWorktrees, worktreeRootOf } from './git';
import { SwitchEngine, type SwitchResult } from './switchEngine';

const PENDING_KEY = 'pendingOpen';
const PENDING_MAX_AGE_MS = 2 * 60_000;

interface PendingOpen extends OpenRequest {
  readonly at: number;
}

export interface WorktreeBridgeApi {
  /** Shows a worktree, or a file in one, in the bridge window. */
  open(request: OpenRequest): Promise<OpenOutcome>;
}

export type OpenOutcome = SwitchResult | { readonly switched: false; readonly reason: 'reloading-into-bridge' };

class UserFacingError extends Error {
  override readonly name = 'UserFacingError';
  constructor(
    message: string,
    readonly action?: { readonly label: string; readonly run: () => Thenable<unknown> },
  ) {
    super(message);
  }
}

export function activate(context: vscode.ExtensionContext): WorktreeBridgeApi {
  const log = vscode.window.createOutputChannel('Worktree Bridge', { log: true });
  const engine = new SwitchEngine(new EditorMemory(context.workspaceState), async (count, worktree) => {
    const save = 'Save and Switch';
    const answer = await vscode.window.showWarningMessage(
      `${count} unsaved file${count === 1 ? '' : 's'} in ${worktree}.`,
      { modal: true, detail: 'Save them before leaving this worktree?' },
      save,
    );
    return answer === save;
  });

  async function open(request: OpenRequest): Promise<OpenOutcome> {
    checkHost(request);
    const target = await existing(request.path);
    const root = await worktreeRootOf(target.path);
    if (root === undefined) throw new UserFacingError(`${request.path} is not inside a git worktree.`);
    const focus: FocusTarget | undefined = target.isFile
      ? {
          uri: vscode.Uri.file(target.path),
          ...(request.line !== undefined ? { line: request.line } : {}),
          ...(request.column !== undefined ? { column: request.column } : {}),
        }
      : undefined;

    if (!isBridgeWindow()) {
      const pending: PendingOpen = { ...request, at: Date.now() };
      await context.globalState.update(PENDING_KEY, pending);
      const workspace = await writeBridgeWorkspace(root);
      const windowIsEmpty = (vscode.workspace.workspaceFolders ?? []).length === 0;
      log.info(`opening the bridge window with ${root}${windowIsEmpty ? '' : ' (new window)'}`);
      await vscode.commands.executeCommand('vscode.openFolder', workspace, { forceNewWindow: !windowIsEmpty });
      return { switched: false, reason: 'reloading-into-bridge' };
    }

    const result = await engine.switchTo(root, focus);
    if (result.switched) {
      const t = result.timing;
      log.info(`${t.from ?? '(none)'} → ${t.to}: first editor ${t.firstEditorMs.toFixed(0)} ms, all ${t.totalMs.toFixed(0)} ms`);
    }
    return result;
  }

  function report(err: unknown): void {
    log.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
    if (err instanceof UserFacingError) {
      const action = err.action;
      void vscode.window.showErrorMessage(err.message, ...(action ? [action.label] : [])).then((picked) => {
        if (action && picked === action.label) return action.run();
        return undefined;
      });
      return;
    }
    void vscode.window.showErrorMessage(`Worktree Bridge: ${err instanceof Error ? err.message : String(err)}`);
  }

  context.subscriptions.push(
    log,
    vscode.window.registerUriHandler({
      handleUri(uri) {
        log.info(`link ${uri.path}?${uri.query}`);
        if (uri.path !== '/open') {
          report(new UserFacingError(`Unknown Worktree Bridge link: ${uri.path}`));
          return;
        }
        let request: OpenRequest;
        try {
          request = parseOpenRequest(uri.query);
        } catch (e) {
          report(e instanceof InvalidOpenRequest ? new UserFacingError(`Bad Worktree Bridge link: ${e.message}`) : e);
          return;
        }
        open(request).catch(report);
      },
    }),
    vscode.window.tabGroups.onDidChangeTabs((e) => {
      // A tab opened by a link arrives in `opened` and becomes active in a later `changed`.
      for (const tab of [...e.opened, ...e.changed]) followExternalFile(tab, engine, log).catch(report);
    }),
    vscode.commands.registerCommand('worktreeBridge.switchWorktree', () => pickWorktree(open).catch(report)),
  );

  resumePending(context, open).catch(report);
  return { open };
}

/** Links carry the authority they were made for; a mismatch means the wrong window got the link. */
function checkHost(request: OpenRequest): void {
  const here = vscode.env.remoteName;
  if (request.authority === undefined) return;
  if (here === undefined) {
    const authority = request.authority;
    const folder = request.line !== undefined ? dirname(request.path) : request.path;
    throw new UserFacingError(`This link is for ${authority}, but this window is local.`, {
      label: `Open ${authority}`,
      run: () =>
        vscode.commands.executeCommand(
          'vscode.openFolder',
          vscode.Uri.from({ scheme: 'vscode-remote', authority, path: folder }),
          { forceNewWindow: true },
        ),
    });
  }
  if (remoteTypeOf(request.authority) !== here) {
    throw new UserFacingError(`This link is for ${request.authority}, but this window is connected through ${here}.`);
  }
}

async function existing(path: string): Promise<{ path: string; isFile: boolean }> {
  try {
    return { path, isFile: (await stat(path)).isFile() };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new UserFacingError(`${path} doesn't exist on this ${vscode.env.remoteName ? 'remote host' : 'machine'}.`);
    }
    throw e;
  }
}

/**
 * Apps such as T3 Code open a file with an ordinary editor link
 * (`vscode://vscode-remote/ssh-remote+host/path:line:col`). When that file lies
 * in another worktree, the bridge window moves to that worktree and keeps the
 * cursor where the link put it.
 */
async function followExternalFile(tab: vscode.Tab, engine: SwitchEngine, log: vscode.LogOutputChannel): Promise<void> {
  if (!tab.isActive || engine.switching || !isBridgeWindow()) return;
  if (!vscode.workspace.getConfiguration('worktreeBridge').get<boolean>('followFileLinks', true)) return;
  if (!(tab.input instanceof vscode.TabInputText)) return;
  const uri = tab.input.uri;
  if (uri.scheme !== 'file' || vscode.workspace.getWorkspaceFolder(uri) !== undefined) return;
  if (following.has(uri.toString())) return;
  following.add(uri.toString());
  try {
    await followInto(uri, engine, log);
  } finally {
    following.delete(uri.toString());
  }
}

/** Files whose worktree switch is already under way, so repeated tab events don't start a second one. */
const following = new Set<string>();

/**
 * The tab the link opened stays where it is: it already has the cursor where the
 * link put it, and after the swap it lies inside the active worktree.
 */
async function followInto(uri: vscode.Uri, engine: SwitchEngine, log: vscode.LogOutputChannel): Promise<void> {
  const root = await worktreeRootOf(uri.fsPath);
  if (root === undefined) return;
  log.info(`file link into ${root}: ${uri.fsPath}`);
  const result = await engine.switchTo(root, { uri });
  if (result.switched) {
    log.info(`→ ${root}: first editor ${result.timing.firstEditorMs.toFixed(0)} ms, all ${result.timing.totalMs.toFixed(0)} ms`);
  }
}

async function pickWorktree(open: (r: OpenRequest) => Promise<OpenOutcome>): Promise<void> {
  const current = activeWorktree() ?? vscode.workspace.workspaceFolders?.[0]?.uri;
  if (current === undefined || current.scheme !== 'file') {
    throw new UserFacingError('Open a folder inside a git repository first.');
  }
  const worktrees = await listWorktrees(current.fsPath);
  const items = worktrees
    .filter((w) => !w.bare && !w.prunable)
    .map((w) => ({
      label: w.branch ?? (w.head ? `(detached ${w.head.slice(0, 8)})` : '(detached)'),
      description: w.path === current.fsPath ? `${w.path} · current` : w.path,
      path: w.path,
    }));
  const picked = await vscode.window.showQuickPick(items, { placeHolder: 'Switch this window to a worktree' });
  if (picked !== undefined) await open({ path: picked.path });
}

/** Finishes a link that arrived before this window became the bridge window. */
async function resumePending(
  context: vscode.ExtensionContext,
  open: (r: OpenRequest) => Promise<OpenOutcome>,
): Promise<void> {
  if (!isBridgeWindow()) return;
  const pending = context.globalState.get<PendingOpen>(PENDING_KEY);
  if (pending === undefined) return;
  await context.globalState.update(PENDING_KEY, undefined);
  if (Date.now() - pending.at > PENDING_MAX_AGE_MS) return;
  const { at: _at, ...request } = pending;
  await open(request);
}

export function deactivate(): void {}
