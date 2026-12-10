# Folder Tree for Orca

A file explorer panel for [Orca](https://www.onorca.dev) that follows your terminals.

Orca's built-in explorer always shows the workspace folder. Folder Tree shows the folder of the
tab you are on instead:

- Switch to another terminal tab, and the panel moves to that terminal's folder.
- Open a new terminal, and the panel shows the folder it started in.
- Run `cd` or `z` in a shell, or let Claude Code change folder, and the panel follows.
- Browse freely in between: the panel only moves when the tab or its folder changes.

It looks and works like Orca's explorer:

- Click a folder to expand it. Double-click a folder to go inside it. Double-click a file to open it in Orca.
- `←` goes up one folder. The bottom row shows the full path of the selected item, with a **Copy** button.
- **Go to folder** takes a pasted path, like Cmd+Shift+G in Finder. A file path opens its folder and selects the file.
- Search filters the items you have loaded. A button shows or hides dotfiles.

## Install

```sh
orca plugin install BohdanChuprynka/orca-folder-tree
```

Orca asks you to approve the plugin, because it runs its own code. Then open **Folder Tree** in the right sidebar.

Requirements: macOS and Orca 1.4.257 or newer. The first start compiles a small Swift helper, so it needs Apple's command line tools (`xcode-select --install`).

## How it works

Orca does not tell plugins which tab is active, or which folder a terminal is in. Folder Tree finds both on its own:

- **Active tab.** A small Swift helper reads Orca's window through macOS accessibility, which Orca already has permission for, and reports the active tab's name each time it changes. It is compiled once into `~/Library/Caches/orca-folder-tree/` and stops when the panel's worker stops.
- **A shell's folder.** The plugin finds the terminal's processes through their `ORCA_TERMINAL_HANDLE` variable and reads the shell's current folder with `lsof`.
- **Claude Code's folder.** Claude Code's process stays in the folder it started in, so the plugin reads the newest `cwd` from the session's transcript.

Everything stays on your Mac. The plugin makes no network requests.

## Limits

- macOS only.
- The panel tracks tabs only while the Orca window is on the current macOS Space.
- Tabs are matched by name. If two terminals in a workspace have the same name, the panel can show the wrong one; renaming a tab fixes it.
- With several Claude chats in one workspace, a chat tab shows the newest chat's folder.
- Active-tab detection depends on a CSS class in Orca's tab bar. If an Orca update renames it, tab tracking stops until the plugin is updated; the rest of the panel keeps working.

## Develop

```sh
orca plugin validate .
orca plugin test .
orca plugin dev watch .    # loads this folder into Orca and reloads it on save; Ctrl-C unloads it
```

Orca transpiles the TypeScript when it loads, so there is no build step. `src/panel.tsx` is the panel, `src/worker.ts` the worker, `src/folders.ts` finds a tab's folder, and `src/active-tab.ts` holds the Swift helper.

## License

MIT
