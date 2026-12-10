// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
export {}

export type Entry = { name: string; path: string; dir: boolean }

declare module 'orca' {
  interface PluginRequests {
    /** Lists one folder. `path` may start with `~`; empty means the home folder. A file path lists its folder and sets `selected`. */
    'dir.list': {
      input: { path: string; hidden: boolean }
      output: { path: string; selected?: string; entries: Entry[]; more: number }
    }
    /** The active Orca tab's name, and when it is a terminal or Claude chat of the focused workspace, its id and current folder. */
    'tab.folder': { output: { title: string; id?: string; folder?: string } }
    /** Opens a file in an Orca editor tab. */
    'file.open': { input: { path: string }; output: { opened: boolean; error?: string } }
    /** Puts text on the macOS clipboard. */
    'clipboard.copy': { input: { text: string }; output: { ok: boolean } }
    /** Shows the item in a macOS Finder window. */
    'finder.reveal': { input: { path: string }; output: { ok: boolean } }
  }
  interface PluginPanelEvents {
    /** The worker's push when the active tab or its folder changes. */
    'tab.folder.changed': { title: string; id: string; folder: string }
  }
}
