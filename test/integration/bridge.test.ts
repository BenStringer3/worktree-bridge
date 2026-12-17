import * as assert from 'node:assert/strict';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { WorktreeBridgeApi } from '../../src/extension';

const fixture = process.env['WORKTREE_BRIDGE_FIXTURE']!;
const wtA = join(fixture, 'wt-a');
const wtB = join(fixture, 'wt-b');
const file = (wt: string, name: string) => vscode.Uri.file(join(wt, 'src', name));

function folders(): string[] {
  return (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
}

function layout(): string[][] {
  return vscode.window.tabGroups.all.map((g) =>
    g.tabs.map((t) => {
      const uri = (t.input as vscode.TabInputText).uri.fsPath;
      return `${uri.slice(fixture.length)}${t.isActive ? '*' : ''}`;
    }),
  );
}

async function waitFor(what: string, check: () => boolean, timeoutMs = 10_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

suite('Worktree Bridge', () => {
  let api: WorktreeBridgeApi;
  let anchor: string;

  suiteSetup(async () => {
    const ext = vscode.extensions.getExtension<WorktreeBridgeApi>('benstringer3.worktree-bridge');
    assert.ok(ext, 'extension not found');
    api = await ext.activate();
    anchor = folders()[0]!;
    assert.deepEqual(folders().slice(1), [wtA], 'fixture should open the bridge window on wt-a');
  });

  teardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  test('swaps the worktree in place, leaving the anchor folder alone', async () => {
    const result = await api.open({ path: wtB });
    assert.equal(result.switched, true);
    assert.deepEqual(folders(), [anchor, wtB]);
    // The tests run inside the extension host, so reaching this line means it did not restart.
    await api.open({ path: wtA });
    assert.deepEqual(folders(), [anchor, wtA]);
  });

  test('brings back each worktree’s editors, split groups and tab order', async () => {
    await vscode.window.showTextDocument(file(wtA, 'm1.ts'), { viewColumn: 1, preview: false });
    await vscode.window.showTextDocument(file(wtA, 'm2.ts'), { viewColumn: 1, preview: false });
    await vscode.window.showTextDocument(file(wtA, 'm3.ts'), { viewColumn: 2, preview: false });
    await vscode.window.showTextDocument(file(wtA, 'm1.ts'), { viewColumn: 1, preview: false });
    const inA = layout();
    assert.deepEqual(inA, [['/wt-a/src/m1.ts*', '/wt-a/src/m2.ts'], ['/wt-a/src/m3.ts*']]);

    await api.open({ path: wtB });
    assert.deepEqual(layout().flat(), [], 'wt-b has no saved editors yet');
    await vscode.window.showTextDocument(file(wtB, 'm4.ts'), { preview: false });

    for (let i = 0; i < 3; i++) {
      await api.open({ path: wtA });
      assert.deepEqual(layout(), inA);
      await api.open({ path: wtB });
      assert.deepEqual(layout(), [['/wt-b/src/m4.ts*']]);
    }
  });

  test('opens a file in another worktree at its line and column', async () => {
    await api.open({ path: wtA });
    const result = await api.open({ path: join(wtB, 'src', 'm2.ts'), line: 2, column: 10 });
    assert.equal(result.switched, true);
    assert.deepEqual(folders(), [anchor, wtB]);
    const editor = vscode.window.activeTextEditor;
    assert.equal(editor?.document.uri.fsPath, join(wtB, 'src', 'm2.ts'));
    assert.deepEqual([editor.selection.active.line, editor.selection.active.character], [1, 9]);
  });

  test('follows a file from another worktree opened by an outside link', async () => {
    await api.open({ path: wtA });
    const target = file(wtB, 'm3.ts');
    const at = new vscode.Position(1, 4);
    await vscode.window.showTextDocument(target, { selection: new vscode.Range(at, at), preview: false });
    await waitFor('the window to move to wt-b', () => folders()[1] === wtB);
    await waitFor('the file to be active again', () => vscode.window.activeTextEditor?.document.uri.fsPath === target.fsPath);
    const editor = vscode.window.activeTextEditor!;
    assert.deepEqual([editor.selection.active.line, editor.selection.active.character], [1, 4]);
    assert.equal(
      vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => (t.input as vscode.TabInputText).uri.fsPath === target.fsPath).length,
      1,
      'the file is open once',
    );
  });

  test('refuses paths that are missing or outside git', async () => {
    await assert.rejects(api.open({ path: join(fixture, 'not-git') }), /not inside a git worktree/);
    await assert.rejects(api.open({ path: join(fixture, 'missing') }), /doesn't exist/);
  });

  test('refuses a link made for a remote host when the window is local', async () => {
    await assert.rejects(api.open({ path: wtB, authority: 'ssh-remote+elsewhere' }), /this window is local/);
  });
});
