import { defineConfig } from '@vscode/test-cli';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A repository with two worktrees, and a bridge window already set up on wt-a.
const root = mkdtempSync(join(tmpdir(), 'worktree-bridge-test-'));
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' });
const repo = join(root, 'repo');
mkdirSync(join(repo, 'src'), { recursive: true });
for (let i = 1; i <= 4; i++) {
  writeFileSync(join(repo, 'src', `m${i}.ts`), `export function f${i}(x: number): number {\n  return x + ${i};\n}\n`);
}
git(repo, 'init', '-q', '-b', 'main');
git(repo, 'add', '-A');
git(repo, '-c', 'user.name=test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'init');
git(repo, 'worktree', 'add', '-q', '-b', 'a', join(root, 'wt-a'));
git(repo, 'worktree', 'add', '-q', '-b', 'b', join(root, 'wt-b'));
mkdirSync(join(root, 'not-git'));

const stateHome = join(root, 'state');
const stateDir = join(stateHome, 'worktree-bridge');
mkdirSync(join(stateDir, 'anchor'), { recursive: true });
const workspaceFile = join(stateDir, 'bridge.code-workspace');
writeFileSync(
  workspaceFile,
  JSON.stringify({
    folders: [{ path: join(stateDir, 'anchor'), name: 'Worktree Bridge' }, { path: join(root, 'wt-a') }],
    settings: { 'scm.repositories.selectionMode': 'single' },
  }),
);

export default defineConfig({
  files: 'out/test/integration/**/*.test.js',
  workspaceFolder: workspaceFile,
  env: { XDG_STATE_HOME: stateHome, WORKTREE_BRIDGE_FIXTURE: root },
  launchArgs: ['--disable-extensions', '--ozone-platform-hint=auto', '--disable-workspace-trust'],
  mocha: { ui: 'tdd', timeout: 30_000 },
  ...(process.env.VSCODE_TEST_EXECUTABLE ? { useInstallation: { fromPath: process.env.VSCODE_TEST_EXECUTABLE } } : {}),
});
