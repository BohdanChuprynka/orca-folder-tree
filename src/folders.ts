// Finds the current folder of the terminal or Claude chat behind an Orca tab.
// ponytail: macOS only (ps -E, lsof); reads env from `ps -E`, so a value with spaces is cut.
import { execFile } from 'node:child_process'
import { open, readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const ORCA = '/Applications/Orca.app/Contents/Resources/bin/orca'

export type Proc = { pid: number; ppid: number; tty: string; command: string; env: Record<string, string> }
/** A terminal or chat of a workspace and the process that holds its folder. */
export type TabProc = { id: string; title: string; kind: 'shell' | 'claude' | 'chat'; pid: number; env: Record<string, string> }

/** Parses `ps -axwwE -o pid=,ppid=,tty=,command=`. */
export function parsePs(out: string): Proc[] {
  const procs: Proc[] = []
  for (const line of out.split('\n')) {
    const m = line.match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/)
    if (!m) continue
    const env: Record<string, string> = {}
    for (const tok of m[4].split(' ')) {
      const eq = tok.indexOf('=')
      if (eq > 0 && /^[A-Z_][A-Z0-9_]*$/.test(tok.slice(0, eq))) env[tok.slice(0, eq)] = tok.slice(eq + 1)
    }
    procs.push({ pid: +m[1], ppid: +m[2], tty: m[3], command: m[4], env })
  }
  return procs
}

const isClaude = (p: Proc) => /(^|\/)claude(\s|$)/.test(p.command)

/** On a terminal's tty: its Claude process if one runs, else its shell (the child of login). */
export function terminalProcess(procs: Proc[], handle: string): { kind: 'claude' | 'shell'; pid: number } | null {
  const tty = procs.find((p) => p.env.ORCA_TERMINAL_HANDLE === handle && p.tty !== '??')?.tty
  if (!tty) return null
  const onTty = procs.filter((p) => p.tty === tty)
  const claude = onTty.find(isClaude)
  if (claude) return { kind: 'claude', pid: claude.pid }
  const login = onTty.find((p) => p.command.startsWith('/usr/bin/login'))
  const shell = onTty.find((p) => login && p.ppid === login.pid)
  return shell ? { kind: 'shell', pid: shell.pid } : null
}

/** The tab with this title: a terminal of that name, else for a chat tab the newest chat. */
export function matchTab(tabs: readonly TabProc[], title: string): TabProc | undefined {
  return tabs.find((t) => t.kind !== 'chat' && t.title === title) ?? (/chat/i.test(title) ? tabs.find((t) => t.kind === 'chat') : undefined)
}

/** The last `"cwd":"..."` in a Claude transcript tail: where its shell is now. */
export function lastCwd(text: string): string | null {
  const all = [...text.matchAll(/"cwd":"((?:[^"\\]|\\.)*)"/g)]
  return all.length ? JSON.parse(`"${all[all.length - 1][1]}"`) : null
}

async function processCwd(pid: number): Promise<string | null> {
  try {
    const { stdout } = await run('/usr/sbin/lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'])
    return stdout.split('\n').find((l) => l.startsWith('n'))?.slice(1) ?? null
  } catch {
    return null
  }
}

async function tail(path: string, bytes = 256 * 1024): Promise<string> {
  const fh = await open(path, 'r')
  try {
    const { size } = await fh.stat()
    const start = Math.max(0, size - bytes)
    const buf = Buffer.alloc(size - start)
    await fh.read(buf, 0, buf.length, start)
    return buf.toString('utf8')
  } finally {
    await fh.close()
  }
}

const transcripts = new Map<string, string>()

async function claudeSession(pid: number, env: Record<string, string>): Promise<{ cwd: string; transcript: string | null } | null> {
  const dir = env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
  try {
    const s = JSON.parse(await readFile(join(dir, 'sessions', `${pid}.json`), 'utf8'))
    let transcript = transcripts.get(s.sessionId) ?? null
    if (!transcript) {
      for (const p of await readdir(join(dir, 'projects'))) {
        const f = join(dir, 'projects', p, `${s.sessionId}.jsonl`)
        if (await stat(f).then(() => true, () => false)) transcript = f
      }
      if (transcript) transcripts.set(s.sessionId, transcript)
    }
    return { cwd: s.cwd, transcript }
  } catch {
    return null
  }
}

/** A shell's folder follows `cd`; Claude Code's process stays put, but its transcript records each `cd`. */
export async function folderOf(tab: TabProc): Promise<string | null> {
  if (tab.kind === 'shell') return processCwd(tab.pid)
  const s = await claudeSession(tab.pid, tab.env)
  if (!s) return processCwd(tab.pid)
  const text = s.transcript ? await tail(s.transcript).catch(() => '') : ''
  return lastCwd(text) ?? s.cwd
}

type OrcaTerminal = { handle: string; title?: string; worktreePath: string }

// ponytail: processes and terminals are cached 30 s; a title with no match refreshes them, at most every 3 s.
let cache: { at: number; procs: Proc[]; terminals: OrcaTerminal[] } | null = null
async function snapshot(fresh: boolean) {
  if (cache && Date.now() - cache.at < (fresh ? 3_000 : 30_000)) return cache
  const [{ stdout: ps }, { stdout: list }] = await Promise.all([
    run('/bin/ps', ['-axwwE', '-o', 'pid=,ppid=,tty=,command='], { maxBuffer: 64 * 1024 * 1024 }),
    run(ORCA, ['terminal', 'list', '--json'], { maxBuffer: 16 * 1024 * 1024 })
  ])
  cache = { at: Date.now(), procs: parsePs(ps), terminals: JSON.parse(list).result.terminals }
  return cache
}

/** The terminals and Claude chats of the workspace at `workspacePath`. */
export async function workspaceTabs(workspacePath: string, fresh = false): Promise<TabProc[]> {
  const { procs, terminals } = await snapshot(fresh)
  const tabs: TabProc[] = []
  for (const t of terminals.filter((t) => t.worktreePath === workspacePath)) {
    const tp = terminalProcess(procs, t.handle)
    const proc = tp && procs.find((p) => p.pid === tp.pid)
    if (tp && proc) tabs.push({ id: t.handle, title: t.title || 'Terminal', kind: tp.kind, pid: tp.pid, env: proc.env })
  }
  // Orca chats run Claude with no terminal; each process names its chat session. Newest first.
  const chats = procs.filter((p) => p.env.ORCA_STRUCTURED_SESSION === '1' && p.env.ORCA_AGENT_SESSION_ID && isClaude(p)).sort((a, b) => b.pid - a.pid)
  for (const p of chats) {
    const s = await claudeSession(p.pid, p.env)
    if (s?.cwd === workspacePath) tabs.push({ id: p.env.ORCA_AGENT_SESSION_ID, title: 'Claude Chat', kind: 'chat', pid: p.pid, env: p.env })
  }
  return tabs
}

/** The folder of the tab titled `title` in the workspace, or null when no terminal or chat matches. */
export async function tabFolder(workspacePath: string, title: string): Promise<{ id: string; folder: string } | null> {
  let tab = matchTab(await workspaceTabs(workspacePath), title)
  if (!tab) tab = matchTab(await workspaceTabs(workspacePath, true), title)
  const folder = tab && (await folderOf(tab))
  return tab && folder ? { id: tab.id, folder } : null
}
