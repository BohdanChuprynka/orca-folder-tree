// A copy of Orca's file explorer that you can move around in: a click on a folder expands it,
// a double click goes inside, and ← goes up one folder. It shows the folder of the active tab:
// switch tabs, open a terminal, or `cd` in one, and it moves there.
import {
  atom,
  Box,
  Button,
  Callout,
  IconButton,
  Input,
  plugin,
  read,
  Row,
  set,
  Text,
  Tree,
  update,
  type PanelContext,
  type TreeItem
} from 'orca'
import type { Entry } from './protocol'

/** The folder shown, per workspace. */
const folder = atom('folder', '~', { persist: 'workspace' })
const showHidden = atom('showHidden', true, { persist: 'plugin' })

const here = atom('')
const children = atom<Record<string, Entry[]>>({})
const more = atom<Record<string, number>>({})
const expanded = atom<string[]>([])
const selected = atom('')
const query = atom('')
const gotoOpen = atom(false)
/** The active tab and its folder when the panel last moved, so it moves only when either changes. */
let tracked = ''
const gotoDraft = atom('')
const error = atom('')

function parent(path: string): string {
  const cut = path.replace(/\/+$/, '').lastIndexOf('/')
  return cut > 0 ? path.slice(0, cut) : '/'
}

function findEntry(path: string): Entry | undefined {
  for (const list of Object.values(read(children))) {
    const hit = list.find((e) => e.path === path)
    if (hit) return hit
  }
}

async function loadDir(path: string): Promise<string | null> {
  try {
    const answer = await plugin.request('dir.list', { path, hidden: read(showHidden) })
    update(children, (c) => ({ ...c, [answer.path]: answer.entries }))
    update(more, (m) => ({ ...m, [answer.path]: answer.more }))
    set(error, '')
    return answer.path
  } catch (err) {
    set(error, `Cannot open ${path}: ${(err as Error).message}`)
    return null
  }
}

/** Shows the saved folder from scratch. */
async function load(): Promise<void> {
  set(children, {})
  set(more, {})
  set(expanded, [])
  set(selected, '')
  const abs = await loadDir(read(folder))
  if (abs) set(here, abs)
}

async function go(path: string): Promise<void> {
  set(folder, path)
  set(query, '')
  await load()
}

/** Like Finder's Go to Folder: a folder opens; a file opens its folder and selects it. */
async function goTo(raw: string): Promise<void> {
  // Drop pasted line breaks and leading spaces only: a folder name can end in a space.
  const path = raw.replace(/^\s+|[\r\n]+$/g, '')
  if (!path) return
  try {
    const answer = await plugin.request('dir.list', { path, hidden: read(showHidden) })
    set(gotoOpen, false)
    await go(answer.path)
    if (answer.selected) set(selected, answer.selected)
  } catch {
    set(error, `Cannot find ${path}`)
  }
}

async function setOpen(key: string, open: boolean): Promise<void> {
  update(expanded, (list) => (open ? [...list.filter((k) => k !== key), key] : list.filter((k) => k !== key)))
  if (open && !read(children)[key]) await loadDir(key)
}

function onClick({ key }: { key: string }): void {
  set(selected, key)
  if (findEntry(key)?.dir) void setOpen(key, !read(expanded).includes(key))
}

async function onDoubleClick({ key }: { key: string }): Promise<void> {
  const entry = findEntry(key)
  if (!entry) return
  if (entry.dir) return go(key)
  const answer = await plugin.request('file.open', { path: key })
  set(error, answer.opened ? '' : `Cannot open ${key}: ${answer.error ?? 'unknown error'}`)
}

/** Builds the tree; with a search, keeps matches and the folders that lead to them. */
function toItems(path: string, q: string): TreeItem[] {
  const items: TreeItem[] = []
  for (const e of read(children)[path] ?? []) {
    const hit = !q || e.name.toLowerCase().includes(q)
    if (!e.dir) {
      if (hit) items.push({ key: e.path, label: e.name, icon: 'file' })
      continue
    }
    const loaded = read(children)[e.path]
    const kids = loaded ? toItems(e.path, q) : []
    if (!hit && kids.length === 0) continue
    items.push(loaded ? { key: e.path, label: e.name, icon: 'folder', children: kids } : { key: e.path, label: e.name, icon: 'folder', hasChildren: true })
  }
  const rest = read(more)[path] ?? 0
  if (rest && !q) items.push({ key: `${path}#more`, label: `${rest} more not shown`, disabled: true })
  return items
}

/** Moves to the active tab's folder when you switch tabs or its terminal changes folder. */
async function trackTab(): Promise<void> {
  showTab(await plugin.request('tab.folder'))
}

function showTab(answer: { id?: string; folder?: string }): void {
  if (!answer.id || !answer.folder) return
  const mark = `${answer.id}|${answer.folder}`
  if (mark === tracked) return
  tracked = mark
  if (answer.folder !== read(here)) void go(answer.folder)
}

export function setup(ctx: PanelContext): void {
  void load().then(trackTab)
  // The worker pushes each change at once; this slow request only keeps the worker running.
  ctx.subscriptions.push(plugin.on('tab.folder.changed', showTab))
  const timer = setInterval(() => {
    if (read(ctx.visible)) void trackTab().catch(() => {})
  }, 5000)
  ctx.subscriptions.push({ dispose: () => clearInterval(timer) })
}

export default function Panel() {
  const root = read(here)
  const name = root.split('/').filter(Boolean).at(-1) ?? '/'
  const sel = read(selected)
  const shown = sel && findEntry(sel) ? sel : root
  return (
    <Box gap="sm" height="100%">
      <Row align="center" justify="between">
        <Row gap="xs" align="center">
          <Button variant="ghost" size="xs" tooltip="Up one folder" disabled={root === '/'} onPress={() => go(parent(root))}>
            ←
          </Button>
          <Text weight="semibold" truncate>{name}</Text>
        </Row>
        <Row gap="none">
          <IconButton
            icon="filter"
            label={read(showHidden) ? 'Hide hidden files' : 'Show hidden files'}
            size="xs"
            variant="ghost"
            tone={read(showHidden) ? 'neutral' : 'accent'}
            onPress={() => {
              set(showHidden, !read(showHidden))
              void load()
            }}
          />
          <IconButton
            icon="folder"
            label="Go to folder"
            tooltip="Go to folder: paste a full path (like Cmd+Shift+G in Finder)"
            size="xs"
            variant="ghost"
            tone={read(gotoOpen) ? 'accent' : 'neutral'}
            onPress={() => {
              set(gotoDraft, '')
              set(gotoOpen, !read(gotoOpen))
            }}
          />
          <IconButton icon="collapse" label="Collapse all" size="xs" variant="ghost" onPress={() => set(expanded, [])} />
          <IconButton icon="refresh" label="Reload" size="xs" variant="ghost" onPress={load} />
        </Row>
      </Row>
      {read(gotoOpen) ? (
        <Input
          label="Folder path"
          labelHidden
          placeholder="Paste a path, e.g. ~/Documents/... and press Enter"
          value={read(gotoDraft)}
          onChange={(v) => set(gotoDraft, v)}
          onSubmit={(v) => void goTo(v)}
        />
      ) : null}
      <Input label="Search" labelHidden type="search" placeholder="Search" value={read(query)} onChange={(v) => set(query, v)} />
      {read(error) ? <Callout tone="danger">{read(error)}</Callout> : null}
      <Box grow shrink minHeight={0} scroll="y">
        <Tree
          maxHeight="none"
          label={root || 'Folder'}
          items={toItems(root, read(query).trim().toLowerCase())}
          expanded={read(expanded)}
          selected={sel}
          onSelect={onClick}
          onToggle={({ key, expanded: open }) => void setOpen(key, open)}
          onAction={(item) => void onDoubleClick(item)}
        />
      </Box>
      <Row gap="xs" align="center" justify="between">
        <Text muted size="xs" truncate>{shown}</Text>
        <Button size="xs" variant="outline" icon="copy" onPress={() => plugin.request('clipboard.copy', { text: shown })}>
          Copy
        </Button>
      </Row>
    </Box>
  )
}
