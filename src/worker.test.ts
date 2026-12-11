import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
import * as main from './worker'

test('lists folders first, hides dotfiles unless asked, expands ~', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ft-'))
  mkdirSync(join(dir, 'zeta'))
  writeFileSync(join(dir, 'alpha.md'), '')
  writeFileSync(join(dir, '.secret'), '')
  const worker = await mountWorker(main, { host: mockHost({}) })
  const shown = await worker.request('dir.list', { path: dir, hidden: false })
  assert.deepEqual(shown.entries.map((e) => [e.name, e.dir]), [['zeta', true], ['alpha.md', false]])
  const all = await worker.request('dir.list', { path: dir, hidden: true })
  assert.equal(all.entries.length, 3)
  assert.equal(main.expand('~'), homedir())
  assert.equal(main.expand('~/x'), join(homedir(), 'x'))
  await worker.deactivate()
})

test('a file path lists its folder and selects the file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ft-'))
  writeFileSync(join(dir, 'note.md'), '')
  const answer = await main.listDir(join(dir, 'note.md'), false)
  assert.equal(answer.selected, join(answer.path, 'note.md'))
  assert.deepEqual(answer.entries.map((e) => e.name), ['note.md'])
})

test('opens a folder whose name ends in a space', async () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'ft-')), 'Acme Group ')
  mkdirSync(dir)
  writeFileSync(join(dir, 'a.md'), '')
  const answer = await main.listDir(dir, false)
  assert.equal(answer.path, dir)
  assert.deepEqual(answer.entries.map((e) => e.name), ['a.md'])
})

test('a symlink to a folder shows as a folder', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ft-'))
  mkdirSync(join(dir, 'real'))
  symlinkSync(join(dir, 'real'), join(dir, 'link'))
  symlinkSync(join(dir, 'gone'), join(dir, 'broken'))
  const answer = await main.listDir(dir, false)
  assert.deepEqual(answer.entries.map((e) => [e.name, e.dir]), [['link', true], ['real', true], ['broken', false]])
})

test('opens a file through the workspace that holds it, with a relative path', () => {
  const list = [
    { id: 'home', path: '/Users/me' },
    { id: 'api', path: '/Users/me/api' },
    { id: 'other', path: '/Users/me/ap' }
  ]
  assert.equal(main.pickWorkspace(list, '/Users/me/api/dash/icon.png')?.id, 'api')
  assert.equal(main.pickWorkspace(list, '/Users/me/api/dash/icon.png', 'home')?.id, 'home')
  assert.equal(main.pickWorkspace(list, '/etc/hosts'), undefined)
})
