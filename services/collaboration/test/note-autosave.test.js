/**
 * Automatic note versions (owner decision 5, 2026-11-08): a room whose note
 * has unsaved changes is saved as a new document version once nobody has
 * edited it for the idle period, as the user who edited it, including after
 * every client has left. The room's shared `meta` map says what is saved:
 *   dirty          the text has changes no version holds (editors set it)
 *   baseVersionId  the version the text is at
 *   savedAt        when the last version was made from the editor
 *   savedAuto      whether that version was the automatic save
 *   autosaveError  why the last automatic save was refused, until one works
 */

import { describe, expect, test } from 'vitest'
import * as Y from 'yjs'

import { startYjsServer, YjsTestClient, installFetchMock, TENANT_ID, roomKey, toId } from './yjs-harness.js'
import { createYjsService } from '../src/yjs-server.js'

const IDLE_MS = 150
const RETRY_MS = 60

async function poll(pred, timeoutMs = 3000, label = 'condition') {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const v = pred()
    if (v) return v
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`)
    await new Promise((r) => setTimeout(r, 10))
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function memoryPersistence({ failLoad = false } = {}) {
  const store = new Map()
  return {
    FLUSH_EVERY: 1000,
    store,
    loadSnapshot: async (t, d) => {
      if (failLoad) throw new Error('db down')
      return store.get(`${t}:${d}`) ?? null
    },
    saveSnapshot: async (t, d, ydoc) => {
      store.set(`${t}:${d}`, Y.encodeStateAsUpdate(ydoc))
      return true
    },
  }
}

/** A scripted document service: answers in order, then the last one forever. */
function scriptedSaves(...answers) {
  const calls = []
  let n = 0
  const saveVersion = async (req) => {
    calls.push(req)
    const a = answers[Math.min(n, answers.length - 1)]
    n++
    return typeof a === 'function' ? a(req, n) : a
  }
  return { calls, saveVersion }
}

const saved = (versionId, createdAt = '2026-11-08T10:42:00Z') => ({ kind: 'saved', versionId, created: true, createdAt })

async function setup({ saves, persistence = memoryPersistence(), fetchOpts = {} } = {}) {
  installFetchMock({ userId: 'user-editor', ...fetchOpts })
  const service = createYjsService({
    persistence,
    noteAutosave: { saveVersion: saves.saveVersion, idleMs: IDLE_MS, retryMs: RETRY_MS, retryMax: 2 },
  })
  const server = await startYjsServer({ service })
  return { service, server, persistence }
}

/** A note editor's keystroke: the text and the dirty flag in one transaction. */
function type(client, text) {
  client.doc.transact(() => {
    const t = client.text()
    t.insert(t.length, text)
    client.doc.getMap('meta').set('dirty', true)
  })
}

const meta = (client) => client.doc.getMap('meta')

describe('automatic note versions', () => {
  test('an idle note with unsaved changes becomes one version, made as the editing user', async () => {
    const saves = scriptedSaves(saved('v-1'))
    const { service, server } = await setup({ saves })
    const doc = 'note-a'
    const c = await new YjsTestClient(server.yjsURL(TENANT_ID, doc)).open()
    await poll(() => service.rooms.get(roomKey(TENANT_ID, doc))?.clients.size === 1, 3000, 'join')

    type(c, 'Agenda: budget')
    await poll(() => saves.calls.length === 1, 3000, 'the automatic save')
    expect(saves.calls[0]).toEqual({
      tenantId: toId(TENANT_ID),
      docId: toId(doc),
      userId: 'user-editor',
      content: 'Agenda: budget',
      baseVersionId: undefined,
    })

    // Every client learns that the text is saved, and how.
    await c.waitUntil((x) => meta(x).get('dirty') === false)
    expect(meta(c).get('baseVersionId')).toBe('v-1')
    expect(meta(c).get('savedAt')).toBe('2026-11-08T10:42:00Z')
    expect(meta(c).get('savedAuto')).toBe(true)

    // Nothing changed since: no further version.
    await sleep(IDLE_MS * 3)
    expect(saves.calls).toHaveLength(1)
  })

  test('each edit restarts the idle period, and the next version is based on the last', async () => {
    const saves = scriptedSaves(saved('v-1'), saved('v-2'))
    const { service, server } = await setup({ saves })
    const doc = 'note-b'
    const c = await new YjsTestClient(server.yjsURL(TENANT_ID, doc)).open()
    await poll(() => service.rooms.get(roomKey(TENANT_ID, doc))?.clients.size === 1)

    for (const word of ['one ', 'two ', 'three ']) {
      type(c, word)
      await sleep(IDLE_MS / 3)
    }
    expect(saves.calls).toHaveLength(0)
    await poll(() => saves.calls.length === 1)
    expect(saves.calls[0].content).toBe('one two three ')
    await c.waitUntil((x) => meta(x).get('baseVersionId') === 'v-1')

    type(c, 'four')
    await poll(() => saves.calls.length === 2)
    expect(saves.calls[1]).toMatchObject({ content: 'one two three four', baseVersionId: 'v-1' })
  })

  test('opening a note without editing it saves nothing', async () => {
    const saves = scriptedSaves(saved('v-1'))
    const { service, server } = await setup({ saves })
    const doc = 'note-c'
    const c = await new YjsTestClient(server.yjsURL(TENANT_ID, doc)).open()
    await poll(() => service.rooms.get(roomKey(TENANT_ID, doc))?.clients.size === 1)
    await sleep(IDLE_MS * 3)
    c.close()
    await poll(() => !service.rooms.has(roomKey(TENANT_ID, doc)), 3000, 'eviction')
    expect(saves.calls).toHaveLength(0)
  })

  test('when every client has left with unsaved changes, the room stays until the version is made', async () => {
    const saves = scriptedSaves(saved('v-1'))
    const { service, server, persistence } = await setup({ saves })
    const doc = 'note-d'
    const key = roomKey(TENANT_ID, doc)
    const c = await new YjsTestClient(server.yjsURL(TENANT_ID, doc)).open()
    await poll(() => service.rooms.get(key)?.clients.size === 1)
    type(c, 'written, then the tab closed')
    await poll(() => service.rooms.get(key)?.ydoc.getText('content').toString() === 'written, then the tab closed')
    c.close()

    // The last client is gone, the text is in the snapshot, and the room waits for its version.
    await poll(() => service.rooms.get(key)?.clients.size === 0)
    await sleep(20)
    expect(service.rooms.has(key)).toBe(true)
    expect(saves.calls).toHaveLength(0)

    await poll(() => saves.calls.length === 1, 3000, 'the save after everyone left')
    expect(saves.calls[0]).toMatchObject({ userId: 'user-editor', content: 'written, then the tab closed' })
    await poll(() => !service.rooms.has(key), 3000, 'eviction after the save')

    // The stored state says it is saved, so the next visitor sees "Saved".
    const stored = new Y.Doc()
    Y.applyUpdate(stored, persistence.store.get(key))
    expect(stored.getText('content').toString()).toBe('written, then the tab closed')
    expect(stored.getMap('meta').get('dirty')).toBe(false)
    expect(stored.getMap('meta').get('baseVersionId')).toBe('v-1')
  })

  test('an edit made while the save runs keeps the note dirty and is saved next', async () => {
    let release
    const gate = new Promise((r) => { release = r })
    const saves = scriptedSaves(async () => { await gate; return saved('v-1') }, saved('v-2'))
    const { service, server } = await setup({ saves })
    const doc = 'note-e'
    const c = await new YjsTestClient(server.yjsURL(TENANT_ID, doc)).open()
    await poll(() => service.rooms.get(roomKey(TENANT_ID, doc))?.clients.size === 1)

    type(c, 'first')
    await poll(() => saves.calls.length === 1)
    type(c, ' and more')
    await poll(() => service.rooms.get(roomKey(TENANT_ID, doc)).ydoc.getText('content').toString() === 'first and more')
    release()

    await c.waitUntil((x) => meta(x).get('baseVersionId') === 'v-1')
    expect(meta(c).get('dirty')).toBe(true)
    await poll(() => saves.calls.length === 2)
    expect(saves.calls[1]).toMatchObject({ content: 'first and more', baseVersionId: 'v-1' })
    await c.waitUntil((x) => meta(x).get('dirty') === false)
  })

  test('an edit whose dirty flag lost to a save on the wire is still saved', async () => {
    const saves = scriptedSaves(saved('v-1'), saved('v-2'))
    const { service, server } = await setup({ saves })
    const doc = 'note-l'
    const c = await new YjsTestClient(server.yjsURL(TENANT_ID, doc)).open()
    await poll(() => service.rooms.get(roomKey(TENANT_ID, doc))?.clients.size === 1)
    type(c, 'first')
    await c.waitUntil((x) => meta(x).get('dirty') === false)

    // The text changes and the flag reads false: what a concurrent "clean" leaves.
    c.text().insert(c.text().length, ' second')
    await poll(() => saves.calls.length === 2)
    expect(saves.calls[1]).toMatchObject({ content: 'first second', baseVersionId: 'v-1' })
  })

  test('an edited room no note editor marked is released at once, as before', async () => {
    const saves = scriptedSaves(saved('v-1'))
    const { service, server } = await setup({ saves })
    const doc = 'plain-room'
    const key = roomKey(TENANT_ID, doc)
    const c = await new YjsTestClient(server.yjsURL(TENANT_ID, doc)).open()
    await poll(() => service.rooms.get(key)?.clients.size === 1)
    c.text().insert(0, 'no meta at all')
    await poll(() => service.rooms.get(key)?.ydoc.getText('content').toString() === 'no meta at all')
    c.close()
    await poll(() => !service.rooms.has(key), 1000, 'eviction')
    await sleep(IDLE_MS * 2)
    expect(saves.calls).toHaveLength(0)
  })

  test('a refused save keeps the text dirty, says why, and waits for the next edit', async () => {
    const saves = scriptedSaves({ kind: 'refused', reason: 'locked', status: 423 }, saved('v-1'))
    const { service, server } = await setup({ saves })
    const doc = 'note-f'
    const c = await new YjsTestClient(server.yjsURL(TENANT_ID, doc)).open()
    await poll(() => service.rooms.get(roomKey(TENANT_ID, doc))?.clients.size === 1)

    type(c, 'on hold')
    await c.waitUntil((x) => meta(x).get('autosaveError') === 'locked')
    expect(meta(c).get('dirty')).toBe(true)
    expect(c.text().toString()).toBe('on hold')
    await sleep(IDLE_MS * 3)
    expect(saves.calls).toHaveLength(1)

    type(c, '!')
    await poll(() => saves.calls.length === 2)
    await c.waitUntil((x) => meta(x).get('dirty') === false)
    expect(meta(c).get('autosaveError')).toBeUndefined()
  })

  test('a document service outage is retried, then given up', async () => {
    const saves = scriptedSaves({ kind: 'transient' }, { kind: 'transient' }, { kind: 'transient' }, saved('v-1'))
    const { service, server } = await setup({ saves })
    const doc = 'note-g'
    const c = await new YjsTestClient(server.yjsURL(TENANT_ID, doc)).open()
    await poll(() => service.rooms.get(roomKey(TENANT_ID, doc))?.clients.size === 1)

    type(c, 'x')
    // The first attempt and retryMax (2) retries.
    await poll(() => saves.calls.length === 3)
    await c.waitUntil((x) => meta(x).get('autosaveError') === 'failed')
    await sleep(RETRY_MS * 4)
    expect(saves.calls).toHaveLength(3)
  })

  test('a document that is not a note is never saved automatically again', async () => {
    const saves = scriptedSaves({ kind: 'not_note' })
    const { service, server } = await setup({ saves })
    const doc = 'text-file'
    const c = await new YjsTestClient(server.yjsURL(TENANT_ID, doc)).open()
    await poll(() => service.rooms.get(roomKey(TENANT_ID, doc))?.clients.size === 1)

    type(c, 'a')
    await poll(() => saves.calls.length === 1)
    type(c, 'b')
    await sleep(IDLE_MS * 3)
    expect(saves.calls).toHaveLength(1)
    expect(meta(c).get('autosaveError')).toBeUndefined()
  })

  test('a room whose stored state could not be read never makes a version of what it holds', async () => {
    const saves = scriptedSaves(saved('v-1'))
    const { service, server } = await setup({ saves, persistence: memoryPersistence({ failLoad: true }) })
    const doc = 'note-h'
    const c = await new YjsTestClient(server.yjsURL(TENANT_ID, doc)).open()
    await poll(() => service.rooms.get(roomKey(TENANT_ID, doc))?.clients.size === 1)
    type(c, 'only the new part')
    await sleep(IDLE_MS * 3)
    expect(saves.calls).toHaveLength(0)
  })

  test('the editor who typed is the author, not a reader in the room', async () => {
    const saves = scriptedSaves(saved('v-1'))
    installFetchMock({
      userId: 'unused',
      editAllowed: (cookie) => cookie.includes('editor'),
    })
    // Two users: the fetch mock answers /auth/me per cookie below.
    const realFetch = globalThis.fetch
    globalThis.fetch = async (url, opts = {}) => {
      if (String(url).includes('/api/v1/auth/me')) {
        const cookie = opts.headers?.Cookie || ''
        return new Response(JSON.stringify({ id: cookie.includes('editor') ? 'user-editor' : 'user-reader', tenant_id: toId(TENANT_ID) }), { status: 200 })
      }
      return realFetch(url, opts)
    }
    const service = createYjsService({
      persistence: memoryPersistence(),
      noteAutosave: { saveVersion: saves.saveVersion, idleMs: IDLE_MS, retryMs: RETRY_MS, retryMax: 2 },
    })
    const server = await startYjsServer({ service })
    const doc = 'note-i'
    const editor = await new YjsTestClient(server.yjsURL(TENANT_ID, doc), { cookie: 'dms_session=editor' }).open()
    const reader = await new YjsTestClient(server.yjsURL(TENANT_ID, doc), { cookie: 'dms_session=reader' }).open()
    await poll(() => service.rooms.get(roomKey(TENANT_ID, doc))?.clients.size === 2)

    type(editor, 'by the editor')
    await reader.waitForText('by the editor')
    // The reader's writes are dropped; it cannot become the author.
    type(reader, ' (reader)')
    await poll(() => saves.calls.length === 1)
    expect(saves.calls[0]).toMatchObject({ userId: 'user-editor', content: 'by the editor' })
  })

  test('a shutdown makes the pending version before the final snapshot', async () => {
    const saves = scriptedSaves(saved('v-1'))
    installFetchMock({ userId: 'user-editor' })
    const persistence = memoryPersistence()
    const service = createYjsService({
      persistence,
      noteAutosave: { saveVersion: saves.saveVersion, idleMs: 60_000, retryMs: RETRY_MS, retryMax: 2 },
    })
    const server = await startYjsServer({ service })
    const doc = 'note-j'
    const key = roomKey(TENANT_ID, doc)
    const c = await new YjsTestClient(server.yjsURL(TENANT_ID, doc)).open()
    await poll(() => service.rooms.get(key)?.clients.size === 1)
    type(c, 'deploying now')
    await poll(() => service.rooms.get(key)?.ydoc.getText('content').toString() === 'deploying now')

    service.stopIntake()
    const res = await service.flushAll({ timeoutMs: 3000 })
    expect(res.timedOut).toBe(false)
    expect(saves.calls).toHaveLength(1)
    const stored = new Y.Doc()
    Y.applyUpdate(stored, persistence.store.get(key))
    expect(stored.getMap('meta').get('dirty')).toBe(false)
    expect(stored.getMap('meta').get('baseVersionId')).toBe('v-1')
    service.close()
  })

  test('while the automatic save runs, the room says so', async () => {
    let release
    const gate = new Promise((r) => { release = r })
    const saves = scriptedSaves(async () => { await gate; return saved('v-1') })
    const { service, server } = await setup({ saves })
    const doc = 'note-k'
    const c = await new YjsTestClient(server.yjsURL(TENANT_ID, doc)).open()
    await poll(() => service.rooms.get(roomKey(TENANT_ID, doc))?.clients.size === 1)

    const autosaveStates = () => [...c.awareness.getStates().values()].map((s) => s.autosave).filter(Boolean)
    type(c, 'x')
    await c.waitUntil(() => autosaveStates().includes('saving'))
    release()
    await c.waitUntil(() => autosaveStates().length === 0)
    expect(meta(c).get('dirty')).toBe(false)
  })
})
