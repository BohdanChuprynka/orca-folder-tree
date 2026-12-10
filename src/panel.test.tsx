import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'

test('click expands, double click goes inside, back arrow goes up, copy copies the path', async () => {
  const asked: string[] = []
  const copied: string[] = []
  const host = mockHost({
    requests: {
      'dir.list': ({ path }) => {
        asked.push(path)
        if (path === '/missing') throw new Error('ENOENT')
        if (path === '/home/a.md') return { path: '/home', selected: '/home/a.md', entries: [{ name: 'a.md', path: '/home/a.md', dir: false }], more: 0 }
        const abs = path === '~' ? '/home' : path
        return { path: abs, entries: [{ name: 'notes', path: `${abs}/notes`, dir: true }, { name: 'a.md', path: `${abs}/a.md`, dir: false }], more: 0 }
      },
      'tab.folder': () => ({ title: 'Settings' }),
      'clipboard.copy': ({ text }) => (copied.push(text), { ok: true })
    }
  })
  const view = await mount(panel, { host })
  const tree = { role: 'tree' } as const
  assert.equal(asked.at(-1), '~')

  await view.selectItem(tree, '/home/notes')
  assert.equal(asked.at(-1), '/home/notes')
  assert.ok(view.expandedOf(tree).includes('/home/notes'))

  await view.press({ text: 'Copy' })
  assert.deepEqual(copied, ['/home/notes'])

  await view.activateItem(tree, '/home/notes')
  assert.equal(asked.at(-1), '/home/notes')
  assert.equal(view.persisted.workspace.folder, '/home/notes')

  await view.press({ text: '←' })
  assert.equal(asked.at(-1), '/home')

  await view.type({ label: 'Search' }, 'a.m')
  assert.deepEqual(view.summary(), ['Tree "/home": 1 top-level item(s)'])
  await view.press({ label: 'Go to folder' })
  await view.type({ label: 'Folder path' }, '/home/notes', { submit: true })
  assert.equal(view.persisted.workspace.folder, '/home/notes')
  await view.press({ label: 'Go to folder' })
  await view.type({ label: 'Folder path' }, '/home/a.md', { submit: true })
  assert.equal(view.persisted.workspace.folder, '/home')
  assert.ok(view.find({ text: '/home/a.md' }))
  await view.press({ label: 'Go to folder' })
  await view.type({ label: 'Folder path' }, '/missing', { submit: true })
  assert.ok(view.find({ text: 'Cannot find /missing' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('shows the folder of the active tab, and moves at once when the worker pushes a change', async () => {
  const host = mockHost({
    requests: {
      'dir.list': ({ path }) => ({ path: path === '~' ? '/home' : path, entries: [{ name: 'sub', path: `${path}/sub`, dir: true }], more: 0 }),
      'tab.folder': () => ({ title: 'notes', id: 't1', folder: '/home/notes' })
    }
  })
  const view = await mount(panel, { host })
  try {
    await view.settled()
    assert.equal(view.persisted.workspace.folder, '/home/notes')
    // Browsing stays until the tab or its folder changes.
    await view.activateItem({ role: 'tree' }, '/home/notes/sub')
    assert.equal(view.persisted.workspace.folder, '/home/notes/sub')
    await view.post('tab.folder.changed', { title: 'api', id: 't2', folder: '/home/api' })
    await view.settled()
    assert.equal(view.persisted.workspace.folder, '/home/api')
    await view.post('tab.folder.changed', { title: 'api', id: 't2', folder: '/home/api/src' })
    await view.settled()
    assert.equal(view.persisted.workspace.folder, '/home/api/src')
    await view.post('tab.folder.changed', { title: 'notes', id: 't1', folder: '/home/notes' })
    await view.settled()
    assert.equal(view.persisted.workspace.folder, '/home/notes')
    assert.deepEqual(view.errors, [])
  } finally {
    await view.unmount()
  }
})
