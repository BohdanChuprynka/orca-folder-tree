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
func isTab(_ e: AXUIElement) -> Bool { (attr(e, kAXRoleDescriptionAttribute) as? String) == "sortable" }
/** The element that holds the tab buttons: found once by a full search, then reused. */
func findBar() -> AXUIElement? {
  guard let app = NSRunningApplication.runningApplications(withBundleIdentifier: "com.stablyai.orca").first else { return nil }
  var queue: [AXUIElement] = [AXUIElementCreateApplication(app.processIdentifier)]; var seen = 0
  while !queue.isEmpty && seen < 5000 {
    let e = queue.removeFirst(); seen += 1
    guard let kids = attr(e, kAXChildrenAttribute) as? [AXUIElement] else { continue }
    if kids.contains(where: isTab) { return e }
    queue.append(contentsOf: kids)
  }
  return nil
}
/** nil when the bar is gone (Orca redrew it); "" when no tab is active. */
func activeTitle(_ bar: AXUIElement) -> String? {
  guard let kids = attr(bar, kAXChildrenAttribute) as? [AXUIElement], kids.contains(where: isTab) else { return nil }
  for e in kids where isTab(e) {
    if let classes = attr(e, "AXDOMClassList") as? [String], classes.contains("text-tab-active-foreground") {
      let title = attr(e, kAXTitleAttribute) as? String ?? ""
      // The title reads "<status> <name> Close tab <name>"; the name after "Close tab " is clean.
      if let r = title.range(of: "Close tab ", options: .backwards) { return String(title[r.upperBound...]) }
      return title
    }
  }
  return ""
}
setvbuf(stdout, nil, _IOLBF, 0)
var last = "\\u{0}"
var bar: AXUIElement? = nil
while getppid() != 1 {
  if bar == nil { bar = findBar() }
  var t = ""
  if let b = bar { if let found = activeTitle(b) { t = found } else { bar = nil; continue } }
  if t != last { print(t); last = t }
  usleep(bar == nil ? 500_000 : 100_000)
}
`

const DIR = join(homedir(), 'Library', 'Caches', 'orca-folder-tree')
const BIN = join(DIR, 'active-tab-v2')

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
  await writeFile(join(DIR, 'active-tab-v2.swift'), SWIFT)
  await run('/usr/bin/swiftc', ['-O', join(DIR, 'active-tab-v2.swift'), '-o', BIN], { timeout: 120_000 })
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
