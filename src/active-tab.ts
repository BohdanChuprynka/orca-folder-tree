// Tells which Orca tab is active. Orca gives plugins no focus API, so a small Swift helper reads
// Orca's window through macOS accessibility (Orca already has that permission) and prints the
// active tab's title each time it changes. The active tab is the tab button with Orca's
// `text-tab-active-foreground` class.
// ponytail: depends on that CSS class name; if an Orca update renames it, the helper prints nothing.
import { spawn, execFile, type ChildProcess } from 'node:child_process'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'

const run = promisify(execFile)

const SWIFT = `
import ApplicationServices
import AppKit
func attr(_ e: AXUIElement, _ a: String) -> AnyObject? { var v: AnyObject?; AXUIElementCopyAttributeValue(e, a as CFString, &v); return v }
// Other draggable ("sortable") items exist, such as sidebar rows, so a tab is a sortable with Orca's tab class.
func isActiveTab(_ e: AXUIElement) -> Bool {
  guard (attr(e, kAXRoleDescriptionAttribute) as? String) == "sortable", let classes = attr(e, "AXDOMClassList") as? [String] else { return false }
  return classes.contains("text-tab-active-foreground")
}
/** The element that holds the active tab button: found by a full search, then reused. */
func findBar() -> AXUIElement? {
  guard let app = NSRunningApplication.runningApplications(withBundleIdentifier: "com.stablyai.orca").first else { return nil }
  var queue: [AXUIElement] = [AXUIElementCreateApplication(app.processIdentifier)]; var seen = 0
  while !queue.isEmpty && seen < 5000 {
    let e = queue.removeFirst(); seen += 1
    guard let kids = attr(e, kAXChildrenAttribute) as? [AXUIElement] else { continue }
    if kids.contains(where: isActiveTab) { return e }
    queue.append(contentsOf: kids)
  }
  return nil
}
/** nil when the bar is gone or no longer holds the active tab (Orca redrew it, or a workspace switch). */
func activeTitle(_ bar: AXUIElement) -> String? {
  guard let kids = attr(bar, kAXChildrenAttribute) as? [AXUIElement], let e = kids.first(where: isActiveTab) else { return nil }
  let title = attr(e, kAXTitleAttribute) as? String ?? ""
  // The title reads "<status> <name> Close tab <name>"; the name after "Close tab " is clean.
  if let r = title.range(of: "Close tab ", options: .backwards) { return String(title[r.upperBound...]) }
  return title
}
setvbuf(stdout, nil, _IOLBF, 0)
var last = "\\u{0}"
var bar: AXUIElement? = nil
while getppid() != 1 {
  var t = bar.flatMap(activeTitle)
  if t == nil {
    // One full search when the remembered bar stops working; "" when no tab is active anywhere.
    bar = findBar()
    t = bar.flatMap(activeTitle)
  }
  if (t ?? "") != last { last = t ?? ""; print(last) }
  usleep(bar == nil ? 500_000 : 100_000)
}
`

const DIR = join(homedir(), 'Library', 'Caches', 'orca-folder-tree')
const BIN = join(DIR, 'active-tab-v3')

let child: ChildProcess | null = null
let title = ''
let onChange: (title: string) => void = () => {}

/** Calls `fn` each time the active tab changes. */
export function onActiveTab(fn: (title: string) => void): void {
  onChange = fn
}
let ready: Promise<void> | null = null

async function compile(): Promise<void> {
  if (await stat(BIN).then(() => true, () => false)) return
  await mkdir(DIR, { recursive: true })
  await writeFile(join(DIR, 'active-tab-v3.swift'), SWIFT)
  await run('/usr/bin/swiftc', ['-O', join(DIR, 'active-tab-v3.swift'), '-o', BIN], { timeout: 120_000 })
}

/** Starts the helper once; resolves after its first line, so the first answer is already right. */
export function startActiveTab(log: (m: string) => void): Promise<void> {
  if (child && ready) return ready
  ready = compile().then(
    () =>
      new Promise<void>((resolve) => {
        child = spawn(BIN, [], { stdio: ['ignore', 'pipe', 'pipe'] })
        createInterface({ input: child.stdout! }).on('line', (line) => {
          title = line
          resolve()
          onChange(line)
        })
        child.stderr!.on('data', (d) => log(`active-tab: ${d}`))
        child.on('exit', (code) => {
          log(`active-tab helper exited (${code})`)
          child = null
          ready = null
          resolve()
        })
        setTimeout(resolve, 3000)
      })
  )
  return ready
}

/** The active tab's name, or '' when it is not known. */
export function activeTabTitle(): string {
  return title
}
