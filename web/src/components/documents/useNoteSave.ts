// Saving a note's text as a document version (owner decision 5), and what the editor says about it.
//
// The note's text lives in its collaborative room. Two things save it as a version: the editor's
// Save (here: POST /notes/{id}/versions, as the signed-in user), and the collaboration service's
// automatic save after 3 minutes without edits, which also runs after everyone has left. Both write
// the outcome to the room's shared `meta` map, so every open editor shows the same state:
//   dirty          the text has changes no version holds; every edit sets it
//   baseVersionId  the version the text is at
//   savedAt        when the last version was made from the editor; savedAuto: by the automatic save
//   autosaveError  why the last automatic save was refused ('locked' | 'refused' | 'failed')
// While the automatic save runs, the server's awareness state carries `autosave: 'saving'`.
//
// A note that has text and no version yet (one written before notes were saved) counts as unsaved:
// its first save makes its first version.
import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { readErrorMessage } from '@/api/client'
import { saveNoteVersion } from '@/api/documents'
import { invalidateDocuments } from '@/hooks/queryInvalidation'
import { formatTime } from '@/lib/formatters'
import { notify } from '@/lib/notify'
import type { YDocHandle } from '@/lib/useYDoc'
import type { Document } from '@/types/api'

export type NoteSaveView = 'saving' | 'unsaved' | 'saved' | 'saved_auto' | 'not_saved'

interface MetaSnapshot {
  dirty: boolean
  baseVersionId?: string
  savedAt?: string
  savedAuto: boolean
  autosaveError?: string
  hasText: boolean
}

const EMPTY: MetaSnapshot = { dirty: false, savedAuto: false, hasText: false }

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined)

export function isNoteDocType(docType: string | null | undefined): boolean {
  return docType === 'note' || docType === 'wiki'
}

export interface NoteSave {
  view: NoteSaveView
  /** The state line, in the reader's language. */
  label: string
  /** There is text no version holds, and no save of it is running. */
  canSave: boolean
  save(): Promise<void>
}

export function useNoteSave({
  handle,
  documentId,
  enabled,
}: {
  handle: YDocHandle | null
  documentId: string
  /** A note or a wiki page. Nothing is read or written for anything else. */
  enabled: boolean
}): NoteSave {
  const { t } = useTranslation('documents')
  const qc = useQueryClient()
  const [snap, setSnap] = useState<MetaSnapshot>(EMPTY)
  const [serverSaving, setServerSaving] = useState(false)
  const [saving, setSaving] = useState(false)
  const inFlight = useRef(false)
  const mounted = useRef(true)
  useEffect(() => () => {
    mounted.current = false
  }, [])

  const ydoc = handle?.ydoc
  const awareness = handle?.awareness

  useEffect(() => {
    if (!ydoc || !enabled) return
    const meta = ydoc.getMap('meta')
    const text = ydoc.getText('content')
    const read = () =>
      setSnap({
        dirty: meta.get('dirty') === true,
        baseVersionId: str(meta.get('baseVersionId')),
        savedAt: str(meta.get('savedAt')),
        savedAuto: meta.get('savedAuto') === true,
        autosaveError: str(meta.get('autosaveError')),
        hasText: text.length > 0,
      })
    read()
    meta.observe(read)
    text.observe(read)
    return () => {
      meta.unobserve(read)
      text.unobserve(read)
    }
  }, [ydoc, enabled])

  // The collaboration service says "saving" in its own awareness state while its save runs.
  useEffect(() => {
    if (!awareness || !enabled) return
    const read = () => {
      let on = false
      awareness.getStates().forEach((state, clientID) => {
        if (clientID !== awareness.clientID && (state as { autosave?: unknown })?.autosave === 'saving') on = true
      })
      setServerSaving(on)
    }
    read()
    awareness.on('change', read)
    return () => awareness.off('change', read)
  }, [awareness, enabled])

  const refresh = useCallback(() => {
    const doc = qc.getQueryData<Document>(['document', documentId])
    void Promise.all([
      qc.invalidateQueries({ queryKey: ['document', documentId] }),
      qc.invalidateQueries({ queryKey: ['versions', documentId] }),
      invalidateDocuments(qc, { workspaceId: doc?.workspace_id, folderId: doc?.folder_id }),
    ])
  }, [qc, documentId])

  // A version made by someone else (a peer's Save, the automatic save) moves the base: the page's
  // document, its versions and the lists that show it are read again, so the new version can be
  // downloaded, found and submitted for approval without a reload.
  const seenBase = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!snap.baseVersionId) return
    if (seenBase.current !== undefined && seenBase.current !== snap.baseVersionId) refresh()
    seenBase.current = snap.baseVersionId
  }, [snap.baseVersionId, refresh])

  const save = useCallback(async () => {
    if (!ydoc || !enabled || inFlight.current) return
    const text = ydoc.getText('content')
    const content = text.toString()
    if (content === '') return
    inFlight.current = true
    setSaving(true)
    try {
      // No base version: the person pressing Save means this text to be the next version.
      const res = await saveNoteVersion(documentId, { content }, { suppressErrorToast: true })
      ydoc.transact(() => {
        const meta = ydoc.getMap('meta')
        meta.set('baseVersionId', res.version_id)
        // Someone typed while the save ran: that text is not in the version.
        if (text.toString() === content) meta.set('dirty', false)
        if (res.created) {
          meta.set('savedAt', res.created_at)
          meta.set('savedAuto', false)
        }
        if (meta.has('autosaveError')) meta.delete('autosaveError')
      })
      seenBase.current = res.version_id
      refresh()
    } catch (e) {
      // The text stays in the editor, unsaved; the reason is the server's own.
      notify.error(readErrorMessage(e) ?? t('viewer.note_save.save_failed'))
    } finally {
      inFlight.current = false
      if (mounted.current) setSaving(false)
    }
  }, [ydoc, enabled, documentId, refresh, t])

  const unsaved = snap.dirty || (!snap.baseVersionId && snap.hasText)
  const view: NoteSaveView = saving || serverSaving
    ? 'saving'
    : unsaved
      ? 'unsaved'
      : snap.savedAt
        ? snap.savedAuto ? 'saved_auto' : 'saved'
        : snap.baseVersionId ? 'saved' : 'not_saved'

  let label: string
  switch (view) {
    case 'saving':
      label = t('viewer.note_save.saving')
      break
    case 'unsaved':
      label = snap.autosaveError === 'locked'
        ? t('viewer.note_save.locked')
        : snap.autosaveError
          ? t('viewer.note_save.autosave_failed')
          : t('viewer.note_save.unsaved')
      break
    case 'saved_auto':
      label = t('viewer.note_save.saved_auto', { time: formatTime(snap.savedAt) })
      break
    case 'saved':
      label = t('viewer.note_save.saved')
      break
    default:
      label = t('viewer.note_save.not_saved')
  }

  return { view, label, canSave: enabled && !saving && unsaved && snap.hasText, save }
}
