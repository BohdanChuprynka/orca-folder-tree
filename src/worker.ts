// Reads folders from disk for the panel and opens files. Trusted worker: runs as the user.
import type { OrcaWorkerApi } from 'orca/worker'
import type { Entry } from './protocol'
import { tabFolder } from './folders'
import { activeTabTitle, onActiveTab, startActiveTab } from './active-tab'
import { execFile, spawn } from 'node:child_process'
import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'

// ponytail: cap per folder keeps the panel under Orca's 5000-node render limit.
export const MAX_ENTRIES = 400

/** Never trims: folder names can end in a space. */
export function expand(p: string): string {
  if (!p.trim() || p === '~') return homedir()
  if (p.startsWith('~/')) return join(homedir(), p.slice(2))
  return resolve(p)
}

export async function listDir(path: string, hidden: boolean) {
  let abs = expand(path)
  // A file path lists its folder and names the file, like Finder's Go to Folder.
  let selected: string | undefined
  if (!(await stat(abs)).isDirectory()) {
    selected = abs
    abs = dirname(abs)
  }
  const dirents = await readdir(abs, { withFileTypes: true })
  const entries: Entry[] = (
    await Promise.all(
      dirents
        .filter((d) => hidden || !d.name.startsWith('.'))
        .map(async (d) => {
          const path = join(abs, d.name)
          // A symlink counts as a folder when it points to one; a broken link stays a file.
          const dir = d.isSymbolicLink() ? await stat(path).then((s) => s.isDirectory(), () => false) : d.isDirectory()
          return { name: d.name, path, dir }
        })
    )
  ).sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) : a.dir ? -1 : 1))
  return { path: abs, ...(selected ? { selected } : {}), entries: entries.slice(0, MAX_ENTRIES), more: Math.max(0, entries.length - MAX_ENTRIES) }
}

/** The workspace whose folder holds `path`: the focused one if it does, else the deepest one. */
export function pickWorkspace<W extends { id: string; path: string }>(list: readonly W[], path: string, focusedId?: string): W | undefined {
  const holds = list.filter((w) => path.startsWith(w.path.endsWith(sep) ? w.path : w.path + sep))
  return holds.find((w) => w.id === focusedId) ?? holds.sort((a, b) => b.path.length - a.path.length)[0]
}

export default function activate(orca: OrcaWorkerApi): void {
  orca.panels.handle('dir.list', ({ path, hidden }) => listDir(path, hidden))

  /** The active tab and its current folder: `{ title }` alone when it is not a terminal or chat. */
  async function current(): Promise<{ title: string; id?: string; folder?: string }> {
    const title = activeTabTitle()
    const ctx = await orca.host.call('workspace.readContext')
    if (!title || !ctx?.workspaceId) return { title }
    const { workspaces } = await orca.host.call('workspace.list')
    const path = workspaces.find((w) => w.id === ctx.workspaceId)?.path ?? ctx.workspaceId.split('::')[1]
    try {
      const hit = await tabFolder(path, title)
      return hit ? { title, id: hit.id, folder: hit.folder } : { title }
    } catch (err) {
      orca.log(`tab.folder failed: ${(err as Error).message}`)
      return { title }
    }
  }

  // Push, not poll: a tab switch reaches the panel as soon as the helper sees it,
  // and a cd within half a second.
  let pushed = ''
  async function push(): Promise<void> {
    const now = await current()
    if (!now.id || !now.folder) return
    const mark = `${now.id}|${now.folder}`
    if (mark === pushed) return
    pushed = mark
    orca.panels.post('tab.folder.changed', { title: now.title, id: now.id, folder: now.folder })
  }
  onActiveTab(() => void push())
  setInterval(() => void push(), 500).unref()

  orca.panels.handle('tab.folder', async () => {
    await startActiveTab((m) => orca.log(m))
    return current()
  })

  orca.panels.handle('file.open', async ({ path }) => {
    // editor.open takes a path relative to a workspace folder, so find a workspace that holds the file.
    const ctx = await orca.host.call('workspace.readContext')
    const { workspaces } = await orca.host.call('workspace.list')
    const ws = pickWorkspace(workspaces, path, ctx?.workspaceId)
    if (!ws) {
      // No Orca workspace holds the file: open it in its macOS default app instead.
      return new Promise((done) =>
        execFile('/usr/bin/open', [path], (err) => done(err ? { opened: false, error: err.message } : { opened: true }))
      )
    }
    try {
      await orca.host.call('editor.open', { workspaceId: ws.id, path: relative(ws.path, path) })
      return { opened: true }
    } catch (err) {
      orca.log(`editor.open failed for ${path} in ${ws.path}: ${(err as Error).message}`)
      return { opened: false, error: (err as Error).message }
    }
  })

  orca.panels.handle('clipboard.copy', ({ text }) =>
    new Promise((done) => {
      const p = spawn('/usr/bin/pbcopy')
      p.on('close', (code) => done({ ok: code === 0 }))
      p.on('error', () => done({ ok: false }))
      p.stdin.end(text)
    })
  )

  orca.panels.handle('finder.reveal', ({ path }) =>
    new Promise((done) => execFile('/usr/bin/open', ['-R', path], (err) => done({ ok: !err })))
  )
}
