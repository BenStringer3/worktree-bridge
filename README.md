# Worktree Bridge

One VS Code window for all your git worktrees.

Agent apps (T3 Code, Claude, Codex, Conductor…) run each chat in its own git worktree. Their "Open in VS Code" opens a new window per worktree. Worktree Bridge keeps **one window** and moves it to the worktree you click, in place:

- **Instant.** The extension host, terminals and language servers keep running. Switching between worktrees shows the first editor in 40–60 ms, locally and over Remote-SSH (measured on a LAN). A file link that also opens a new tab takes longer, up to about half a second.
- **Each worktree keeps its editors**: tabs, split groups, tab order, pinned and diff tabs.
- **Remote-SSH works.** The extension runs on the host where the worktrees live.
- **Works with links apps already make.** When the window gets a file from another worktree (for example T3 Code's *Open in VS Code* on a file), it moves to that worktree and keeps the cursor where the link put it.

## Use it

1. Install the extension. For Remote-SSH, install it in the remote window (*Install in SSH: host*).
2. Trigger a switch any of these ways:
   - **Command:** *Worktree Bridge: Switch Worktree…* lists the worktrees of the current repository.
   - **A file link from your agent app**, such as `vscode://vscode-remote/ssh-remote+myhost/home/me/repo-wt/src/app.ts:42:5` or `vscode://file/home/me/repo-wt/src/app.ts:42`.
   - **A Worktree Bridge link**, for buttons and scripts:

     ```
     vscode://benstringer3.worktree-bridge/open?path=/home/me/repo-wt
     vscode://benstringer3.worktree-bridge/open?path=/home/me/repo-wt/src/app.ts&line=42&col=5
     vscode://benstringer3.worktree-bridge/open?authority=ssh-remote%2Bmyhost&path=/home/me/repo-wt
     ```

     `path` is absolute on the host the window is connected to. `authority` is optional and lets the window refuse a link meant for another host.

The first switch turns the window into the **bridge window** and reloads it once. After that, switches happen in place.

On Linux, `xdg-open 'vscode://…'` sends a link from a script.

VS Code asks once before opening a link from another app. To skip that, add `benstringer3.worktree-bridge` to `extensions.confirmedUriHandlerExtensionIds`. For `vscode-remote` file links, tick *Allow opening remote paths without asking*.

## Settings

| Setting | Default | |
|---|---|---|
| `worktreeBridge.followFileLinks` | `true` | Move the bridge window when a file from another worktree is opened in it |

## How it works

The bridge window is a workspace with two folders. Folder 1 is an empty anchor that never changes; folder 2 is the active worktree. A switch replaces only folder 2 (`updateWorkspaceFolders`), and VS Code restarts extensions only when the *first* folder changes. Before the swap the extension saves the worktree's editors; after it, it opens the saved active editor first, then puts the rest back in order.

The bridge workspace lives in the state folder of the host the window is connected to (`$XDG_STATE_HOME/worktree-bridge` on Linux).

VS Code 1.149 added a native way to move a folder between worktrees in place (*Folder Location*), but only for its own agent chats and local folders. If it opens up to extensions and remote folders ([microsoft/vscode#354018](https://github.com/microsoft/vscode/issues/354018)), Worktree Bridge will use it.

## Limitations

- The window is a two-folder workspace, so settings that assume a single folder (`${workspaceFolder}` in `launch.json`) need the folder named.
- Unsaved files in the worktree you leave are saved first, after you confirm.
- One bridge window per host.

## Develop

```sh
npm install
npm test            # typecheck, unit tests, integration tests in VS Code
npm run package     # builds worktree-bridge-<version>.vsix
```

Integration tests download VS Code unless `VSCODE_TEST_EXECUTABLE` points at an installed one.

## License

MIT
