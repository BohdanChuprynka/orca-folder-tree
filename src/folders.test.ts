import { assert, test } from 'orca/testing'
import { lastCwd, matchTab, parsePs, terminalProcess, type TabProc } from './folders'

const PS = [
  '  100  3138 ttys007  /usr/bin/login -flp user',
  '  101   100 ttys007  -/bin/zsh ORCA_TERMINAL_HANDLE=term_a',
  '  102   101 ttys007  claude --effort high ORCA_TERMINAL_HANDLE=term_a CLAUDE_CONFIG_DIR=/u/.claude-work',
  '  200  3138 ttys008  /usr/bin/login -flp user',
  '  201   200 ttys008  -/bin/zsh ORCA_TERMINAL_HANDLE=term_b',
  '  202   201 ttys008  vim notes.md ORCA_TERMINAL_HANDLE=term_b'
].join('\n')

test('finds the Claude process of a terminal, else its shell', () => {
  const procs = parsePs(PS)
  assert.equal(procs[2].env.CLAUDE_CONFIG_DIR, '/u/.claude-work')
  assert.deepEqual(terminalProcess(procs, 'term_a'), { kind: 'claude', pid: 102 })
  assert.deepEqual(terminalProcess(procs, 'term_b'), { kind: 'shell', pid: 201 })
  assert.equal(terminalProcess(procs, 'term_c'), null)
})

test('the last cwd in a transcript wins', () => {
  assert.equal(lastCwd('{"cwd":"/a"}\n{"cwd":"/b/c d"}\n'), '/b/c d')
  assert.equal(lastCwd('{"cwd":"C:\\\\x"}'), 'C:\\x')
  assert.equal(lastCwd('nothing'), null)
})

test('a tab title finds its terminal; a chat tab finds the newest chat', () => {
  const tab = (id: string, title: string, kind: TabProc['kind']): TabProc => ({ id, title, kind, pid: 1, env: {} })
  const tabs = [tab('a', 'notes', 'claude'), tab('b', 'zsh', 'shell'), tab('c', 'Claude Chat', 'chat')]
  assert.equal(matchTab(tabs, 'notes')?.id, 'a')
  assert.equal(matchTab(tabs, 'zsh')?.id, 'b')
  assert.equal(matchTab(tabs, 'Claude Chat')?.id, 'c')
  assert.equal(matchTab(tabs, 'README.md'), undefined)
})
