// Automatic note versions (owner decision 5, 2026-11-08).
//
// A note's text is saved as a document version by the editor's Save (the
// browser calls the document service itself) and, here, automatically: once
// nobody has edited the room's text for `idleMs` (3 minutes) while it has
// changes no version holds. This lives in the collaboration service, not in
// the browser, because it must also happen after every client has left: a
// closing tab cannot be relied on to send anything, and the room — which
// holds the text — is here. The room stays in memory until its save is done.
//
// What is saved, and whether, is shared through the room's `meta` map, which
// every editor reads and which is persisted with the room's snapshot:
//   dirty          true when the text has changes no version holds. Editors
//                  set it with each edit; a save clears it when the text is
//                  still what was saved.
//   baseVersionId  the version the text is at (sent as the save's base, so a
//                  file uploaded over the note meanwhile is never buried).
//   savedAt        when the last version was made from the editor.
//   savedAuto      whether that version was this automatic save.
//   autosaveError  'locked' (legal hold, record, WORM), 'refused' or
//                  'failed', until an automatic save works again.
// While a save runs, the room's own awareness state carries
// `autosave: 'saving'`, so every editor can say "Saving…".
//
// Who a version is saved as: the last user whose own edit reached this room
// through their own authenticated connection (the transaction origin is that
// connection). Nothing a client writes can name another user. Edits relayed
// from another instance only keep the room from being idle; that instance
// saves them as its own editor. Text equal to the current version's makes no
// version on the document side, so two instances saving one room make one.
//
// A room whose stored state failed to load is never saved: it may hold only
// the edits made since, and a version of that would look like the note lost
// its text.

import { saveNoteVersion } from './note-versions.js'

export const AUTOSAVE_IDLE_MS = 3 * 60_000
// A document service outage is retried this often, this many times.
export const AUTOSAVE_RETRY_MS = 60_000
export const AUTOSAVE_RETRY_MAX = 5
// At shutdown a pending save gets at most this long (index.js gives the whole
// shutdown flush 10 s).
export const AUTOSAVE_SHUTDOWN_MS = 5_000
/** Origin of the meta writes a save makes; never counts as an edit. */
export const AUTOSAVE_ORIGIN = Symbol('note-autosave')

/**
 * @param {object} [opts]
 * @param {typeof saveNoteVersion} [opts.saveVersion]
 * @param {number} [opts.idleMs]
 * @param {number} [opts.retryMs]
 * @param {number} [opts.retryMax]
 * @param {unknown[]} [opts.ignoredOrigins] transaction origins that are not
 *   edits (a snapshot being loaded)
 * @param {(room: object) => void} [opts.onSettled] called after every save
 *   attempt, so a room nobody is in can be released
 */
export function createNoteAutosave({
  saveVersion = saveNoteVersion,
  idleMs = AUTOSAVE_IDLE_MS,
  retryMs = AUTOSAVE_RETRY_MS,
  retryMax = AUTOSAVE_RETRY_MAX,
  ignoredOrigins = [],
  onSettled = () => {},
} = {}) {
  const ignored = new Set([...ignoredOrigins, AUTOSAVE_ORIGIN])

  function stateOf(room) {
    if (!room.autosave) {
      room.autosave = { timer: null, running: null, editor: null, edited: false, noteRoom: false, disabled: false, failures: 0, disposed: false }
    }
    return room.autosave
  }

  function arm(room, ms) {
    const st = stateOf(room)
    if (st.disposed || st.disabled) return
    if (st.timer) clearTimeout(st.timer)
    st.timer = setTimeout(() => {
      st.timer = null
      run(room).catch((err) => console.error(`note autosave: run failed doc=${room.docId}: ${err && err.message}`))
    }, ms)
    st.timer.unref?.()
  }

  /**
   * Watch the room's text: every edit restarts the idle period. Only a note's
   * room is watched: one where a note editor has marked the text dirty, or a
   * save has recorded its version. From then on every edit counts, whatever
   * the flag says when it arrives (an edit that crossed a save's "clean" on
   * the wire is saved by the next idle period anyway).
   */
  function track(room) {
    const st = stateOf(room)
    const meta = room.ydoc.getMap('meta')
    room.ydoc.getText('content').observe((_event, tr) => {
      if (ignored.has(tr.origin)) return
      if (!st.noteRoom && (meta.get('dirty') === true || meta.has('baseVersionId'))) st.noteRoom = true
      if (!st.noteRoom) return
      const userId = tr.origin && typeof tr.origin === 'object' ? tr.origin.userId : undefined
      if (typeof userId === 'string' && userId !== '') st.editor = userId
      st.edited = true
      st.failures = 0
      arm(room, idleMs)
    })
  }

  function setSaving(room, on) {
    if (room.destroyed) return
    try {
      room.awareness.setLocalStateField('autosave', on ? 'saving' : null)
    } catch {
      /* awareness already destroyed */
    }
  }

  function writeMeta(room, fn) {
    if (room.destroyed) return
    room.ydoc.transact(() => fn(room.ydoc.getMap('meta')), AUTOSAVE_ORIGIN)
  }

  async function attempt(room, st) {
    if (room.destroyed || st.disposed || st.disabled) return
    if (!room.hydrated || !room.canPersist) return
    const meta = room.ydoc.getMap('meta')
    if (!st.edited && meta.get('dirty') !== true) return
    if (!st.editor) return
    const ytext = room.ydoc.getText('content')
    const content = ytext.toString()
    // Nothing to keep. An emptied note stays unsaved until it has text again.
    if (content === '') {
      st.edited = false
      return
    }
    const base = meta.get('baseVersionId')
    st.edited = false
    setSaving(room, true)
    let res
    try {
      res = await saveVersion({
        tenantId: room.tenantId,
        docId: room.docId,
        userId: st.editor,
        content,
        baseVersionId: typeof base === 'string' && base !== '' ? base : undefined,
      })
    } catch (err) {
      console.error(`note autosave: save threw doc=${room.docId}: ${err && err.message}`)
      res = { kind: 'transient' }
    } finally {
      setSaving(room, false)
    }
    if (room.destroyed || st.disposed) return

    switch (res && res.kind) {
      case 'saved':
        st.failures = 0
        writeMeta(room, (m) => {
          m.set('baseVersionId', res.versionId)
          // An edit that arrived during the save is not in this version.
          if (ytext.toString() === content) m.set('dirty', false)
          if (res.created) {
            m.set('savedAt', res.createdAt || new Date().toISOString())
            m.set('savedAuto', true)
          }
          if (m.has('autosaveError')) m.delete('autosaveError')
        })
        return
      case 'not_note':
        // A text file in the live editor: its content is its uploaded file.
        st.disabled = true
        return
      case 'refused':
        // Asking again will not change the answer; the next edit will try.
        writeMeta(room, (m) => m.set('autosaveError', res.reason === 'locked' ? 'locked' : 'refused'))
        return
      case 'unconfigured':
        writeMeta(room, (m) => m.set('autosaveError', 'failed'))
        return
      default:
        st.edited = true
        st.failures++
        if (st.failures <= retryMax) {
          arm(room, retryMs)
          return
        }
        st.edited = false
        console.error(`note autosave: giving up on doc=${room.docId} after ${st.failures} failed saves; the text stays in the room`)
        writeMeta(room, (m) => m.set('autosaveError', 'failed'))
    }
  }

  /** Run one save now; saves for one room never overlap. Never rejects. */
  async function run(room) {
    const st = stateOf(room)
    if (st.running) return st.running
    st.running = attempt(room, st).catch((err) => {
      console.error(`note autosave: failed doc=${room.docId}: ${err && err.message}`)
    })
    try {
      await st.running
    } finally {
      st.running = null
    }
    if (!st.disposed) {
      try {
        onSettled(room)
      } catch (err) {
        console.error(`note autosave: settle hook failed doc=${room.docId}: ${err && err.message}`)
      }
    }
  }

  /** True while a save is waiting for its idle period, or running. */
  function pending(room) {
    const st = room.autosave
    return Boolean(st && !st.disposed && (st.timer || st.running))
  }

  /** Shutdown: make the pending save now instead of waiting. Never rejects. */
  function runNow(room) {
    const st = room.autosave
    if (!st || st.disposed) return Promise.resolve()
    if (st.running) return st.running
    if (!st.timer) return Promise.resolve()
    clearTimeout(st.timer)
    st.timer = null
    return run(room)
  }

  /** The room is gone: no more timers, no more saves. */
  function dispose(room) {
    const st = room.autosave
    if (!st) return
    st.disposed = true
    if (st.timer) clearTimeout(st.timer)
    st.timer = null
  }

  return { track, pending, runNow, dispose }
}
