import { useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { readErrorMessage } from '@/api/client'
import { CharCountTextarea } from '@/components/ui/CharCountTextarea'
import { useUpdateDocument } from '@/hooks/useDocuments'
import { notify } from '@/lib/notify'
import type { Document } from '@/types/api'
import { BidiText } from '@/components/shared/BidiText'

/** The description limit, in code points (the counter counts the same way). */
const MAX_DESCRIPTION = 500

/**
 * A draft that has been typed into. It belongs to the document it was started on and keeps that
 * id, so a save that fires after the pane has moved to another file still goes to the file that
 * was edited.
 *   base  the saved text when the draft was started
 *   sent  the last text sent to the server (`base` until a save goes out)
 */
type Draft = { id: string; text: string; base: string; sent: string }

type DescriptionFieldProps = {
  doc: Document
  /** The textarea's id (its label points at it). */
  id: string
  rows?: number
  placeholder?: string
  /** A held or otherwise frozen document: the text is shown, not edited. */
  readOnly?: boolean
}

/**
 * The document description: a counted textarea that saves when it loses focus or on Ctrl/Cmd+Enter,
 * once, and only when the text changed and fits in 500 characters. A save offers Undo (writing the
 * previous text back). The server ignores an empty description, so a field emptied by hand reverts
 * to the saved text with an explanation rather than pretending to have cleared it.
 */
export function DescriptionField({ doc, id, rows = 4, placeholder, readOnly = false }: DescriptionFieldProps) {
  const { t } = useTranslation('common')
  // A failed save, and a failed Undo, are reported once, here, in the user's language (the client's
  // own toast is off).
  const update = useUpdateDocument({
    onError: (e) => notify.error(readErrorMessage(e) ?? t('explorer.pane.description_failed')),
  })
  const saved = doc.description ?? ''
  const [draft, setDraft] = useState<Draft | null>(null)

  // The server's text moved since the draft began (our save landed, an Undo, someone else's edit).
  // A draft with nothing unsaved in it has done its job, so the field follows the document again;
  // one with text still to save stays (typing is never thrown away), rebased on the new saved text.
  if (draft && draft.id === doc.id && draft.base !== saved) {
    setDraft(draft.text.trim() === draft.sent.trim() ? null : { ...draft, base: saved, sent: saved })
  }

  const own = draft && draft.id === doc.id ? draft : null
  const value = own ? own.text : saved

  const onChange = (text: string) =>
    setDraft((cur) => {
      const mine = cur && cur.id === doc.id ? cur : null
      return { id: doc.id, text, base: mine ? mine.base : saved, sent: mine ? mine.sent : saved }
    })

  const undo = (docId: string, previous: string) =>
    // A failed Undo is reported by the update hook; swallowing the rejection keeps it to one toast.
    update.mutateAsync({ id: docId, body: { description: previous } }).then(
      () => undefined,
      () => undefined,
    )

  const commit = () => {
    if (!draft) return
    const { id: docId, base, sent } = draft
    const text = draft.text.trim()
    if (text === sent.trim()) return
    if (Array.from(draft.text).length > MAX_DESCRIPTION) {
      notify.error(t('explorer.pane.description_too_long'))
      return
    }
    if (text === '') {
      // The server ignores an empty description, so there is nothing to send: show the saved text again.
      setDraft(null)
      notify.info(t('explorer.pane.description_clear_unsupported'))
      return
    }

    // From here the draft is on its way. A draft for another file than the open one has nothing
    // left to show (the field already follows the open file), so it goes; this file's draft stays,
    // marked as sent, until the saved text catches up.
    setDraft(docId === doc.id ? { ...draft, sent: text } : null)
    update.mutateAsync({ id: docId, body: { description: text } }).then(
      () => {
        // No Undo when there was nothing before: the server cannot clear a description.
        notify.success(t('explorer.pane.description_saved'), base ? { undo: { onUndo: () => undo(docId, base) } } : undefined)
      },
      () => {
        // The update hook has reported it. Let the next blur try again.
        setDraft((cur) => (cur && cur.id === docId && cur.sent === text ? { ...cur, sent: cur.base } : cur))
      },
    )
  }

  const onKeyDownCapture = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.nativeEvent.isComposing) return
    e.preventDefault()
    commit()
  }

  if (readOnly) {
    return (
      <div className="flex flex-col gap-2" data-testid="description-readonly">
        <div className="text-sm leading-none font-medium">{t('explorer.pane.description')}</div>
        <p dir="auto" className={saved ? 'text-sm whitespace-pre-wrap [overflow-wrap:anywhere]' : 'text-sm text-muted-foreground'}>
          {saved ? <BidiText text={saved} /> : '—'}
        </p>
      </div>
    )
  }

  return (
    <div onKeyDownCapture={onKeyDownCapture}>
      <CharCountTextarea
        id={id}
        label={t('explorer.pane.description')}
        value={value}
        onChange={onChange}
        max={MAX_DESCRIPTION}
        rows={rows}
        placeholder={placeholder ?? t('explorer.pane.description_placeholder')}
        onBlur={commit}
      />
    </div>
  )
}
