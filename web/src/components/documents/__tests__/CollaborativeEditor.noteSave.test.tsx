// A note's text is saved as a document version (owner decision 5): the editor's Save, and the state
// line every editor shows — Saved, Saving…, Unsaved changes, Saved automatically at 10:42 — read
// from the room's shared `meta` map, which the collaboration service's automatic save writes too.
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import * as awarenessProtocol from 'y-protocols/awareness'

import i18n from 'i18next'

import arCommon from '../../../../public/locales/ar/common.json'
import arDocuments from '../../../../public/locales/ar/documents.json'
import { renderWithProviders } from '@/test/renderWithProviders'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }))
const { handleRef } = vi.hoisted(() => ({ handleRef: { current: null as unknown } }))
vi.mock('@/lib/useYDoc', () => ({ useYDoc: () => handleRef.current }))
vi.mock('@/api/permissions', () => ({ checkPermission: vi.fn() }))
vi.mock('@/api/documents', () => ({ saveNoteVersion: vi.fn() }))

import { toast } from 'sonner'
import { checkPermission } from '@/api/permissions'
import { saveNoteVersion, type NoteVersionSaved } from '@/api/documents'
import { CollaborativeEditor } from '@/components/documents/CollaborativeEditor'
import { formatTime } from '@/lib/formatters'
import { useAuthStore } from '@/store/authStore'

const DOC = '0190c0de-0000-7000-8000-0000000000aa'
const V1 = '0190c0de-0000-7000-8000-0000000000b1'

let ydoc: Y.Doc
let awareness: awarenessProtocol.Awareness

beforeEach(() => {
  ydoc = new Y.Doc()
  awareness = new awarenessProtocol.Awareness(ydoc)
  handleRef.current = { ydoc, awareness, provider: {}, status: 'connected' }
  vi.mocked(checkPermission).mockReset().mockResolvedValue(true)
  vi.mocked(saveNoteVersion).mockReset()
  vi.mocked(toast.error).mockReset()
  useAuthStore.setState({
    user: { id: 'u-1', email: 'a@x.test', display_name: 'Ana', role: 'member', tenant_id: 't' } as never,
    tenantId: 't', isAuthenticated: true, isHydrating: false, hydrationPromise: null,
  })
})

const meta = () => ydoc.getMap('meta')
const status = () => screen.getByTestId('note-save-status')
const saveButton = () => screen.getByRole('button', { name: 'Save' })

function renderNote(docType: 'note' | 'wiki' | 'file' = 'note') {
  return renderWithProviders(<CollaborativeEditor documentId={DOC} docType={docType} />)
}

async function typeText(value: string) {
  const box = await screen.findByRole('textbox')
  await waitFor(() => expect(box).not.toHaveAttribute('readonly'))
  fireEvent.change(box, { target: { value } })
  return box
}

/** A write that reaches this editor from the room: a peer's, or the server's automatic save. */
function remote(fn: () => void) {
  act(() => ydoc.transact(fn, 'remote'))
}

describe('note editor: saving the text as a version', () => {
  it('marks the note dirty for everyone in the same change as the edit', async () => {
    renderNote()
    await typeText('Agenda')
    expect(ydoc.getText('content').toString()).toBe('Agenda')
    expect(meta().get('dirty')).toBe(true)
    expect(status()).toHaveTextContent('Unsaved changes')
  })

  it('saves the current text as a version, and every editor then reads Saved', async () => {
    let finish!: (v: NoteVersionSaved) => void
    vi.mocked(saveNoteVersion).mockImplementation(() => new Promise((r) => { finish = r }))
    renderNote()
    await typeText('Agenda: budget')

    fireEvent.click(saveButton())
    expect(saveNoteVersion).toHaveBeenCalledWith(DOC, { content: 'Agenda: budget' }, { suppressErrorToast: true })
    await waitFor(() => expect(status()).toHaveTextContent('Saving…'))

    await act(async () => {
      finish({ version_id: V1, version_number: 1, created: true, created_at: '2026-11-08T10:42:00Z' })
    })
    await waitFor(() => expect(status()).toHaveTextContent(/^Saved$/))
    expect(meta().get('dirty')).toBe(false)
    expect(meta().get('baseVersionId')).toBe(V1)
    expect(meta().get('savedAuto')).toBe(false)
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true')
  })

  it('keeps a change typed while the save ran as unsaved', async () => {
    let finish!: (v: NoteVersionSaved) => void
    vi.mocked(saveNoteVersion).mockImplementation(() => new Promise((r) => { finish = r }))
    renderNote()
    const box = await typeText('first')
    fireEvent.click(saveButton())
    fireEvent.change(box, { target: { value: 'first and more' } })
    await act(async () => {
      finish({ version_id: V1, version_number: 1, created: true, created_at: '2026-11-08T10:42:00Z' })
    })
    await waitFor(() => expect(meta().get('baseVersionId')).toBe(V1))
    expect(meta().get('dirty')).toBe(true)
    expect(status()).toHaveTextContent('Unsaved changes')
  })

  it('shows a refusal and keeps the text', async () => {
    vi.mocked(saveNoteVersion).mockRejectedValue({
      isAxiosError: true,
      response: { status: 423, data: { type: 'LEGAL_HOLD', message: 'document is under legal hold' } },
    })
    renderNote()
    const box = await typeText('held text')
    fireEvent.click(saveButton())
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(String(vi.mocked(toast.error).mock.calls[0][0])).toContain('legal hold')
    expect(box).toHaveValue('held text')
    expect(ydoc.getText('content').toString()).toBe('held text')
    expect(meta().get('dirty')).toBe(true)
    expect(status()).toHaveTextContent('Unsaved changes')
  })

  it('says when the server saved it automatically, with the time', async () => {
    renderNote()
    await screen.findByRole('textbox')
    remote(() => {
      ydoc.getText('content').insert(0, 'typed earlier')
      meta().set('dirty', false)
      meta().set('baseVersionId', V1)
      meta().set('savedAt', '2026-11-08T10:42:00Z')
      meta().set('savedAuto', true)
    })
    await waitFor(() =>
      expect(status()).toHaveTextContent(`Saved automatically at ${formatTime('2026-11-08T10:42:00Z')}`),
    )
  })

  it('says Saving… while the automatic save runs', async () => {
    renderNote()
    await typeText('x')
    const server = new awarenessProtocol.Awareness(new Y.Doc())
    server.setLocalStateField('autosave', 'saving')
    act(() => {
      awarenessProtocol.applyAwarenessUpdate(
        awareness,
        awarenessProtocol.encodeAwarenessUpdate(server, [server.clientID]),
        'remote',
      )
    })
    await waitFor(() => expect(status()).toHaveTextContent('Saving…'))
    server.destroy()
  })

  it('says why the automatic save did not happen', async () => {
    renderNote()
    await typeText('x')
    remote(() => meta().set('autosaveError', 'locked'))
    await waitFor(() => expect(status()).toHaveTextContent('Not saved: this note is locked'))
    remote(() => meta().set('autosaveError', 'failed'))
    await waitFor(() => expect(status()).toHaveTextContent("Couldn't save automatically"))
  })

  it('counts an existing note that has text but no version as unsaved', async () => {
    remote(() => ydoc.getText('content').insert(0, 'written before notes had versions'))
    renderNote()
    // Edit rights arrive first; until then the box is read-only and offers no Save.
    const button = await screen.findByRole('button', { name: 'Save' })
    expect(status()).toHaveTextContent('Unsaved changes')
    expect(button).not.toHaveAttribute('aria-disabled')
  })

  it('offers nothing to save for an empty new note', async () => {
    renderNote()
    const button = await screen.findByRole('button', { name: 'Save' })
    expect(status()).toHaveTextContent('Not saved yet')
    expect(button).toHaveAttribute('aria-disabled', 'true')
  })

  it('saves with Ctrl+S', async () => {
    vi.mocked(saveNoteVersion).mockResolvedValue({ version_id: V1, version_number: 1, created: true, created_at: '2026-11-08T10:42:00Z' })
    renderNote()
    const box = await typeText('quick')
    const event = fireEvent.keyDown(box, { key: 's', ctrlKey: true })
    expect(event).toBe(false) // the browser's own Save page dialog is held back
    await waitFor(() => expect(saveNoteVersion).toHaveBeenCalledTimes(1))
  })

  it('says the state in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      renderNote()
      await typeText('ملاحظة')
      expect(status()).toHaveTextContent('تغييرات غير محفوظة')
      expect(screen.getByRole('button', { name: 'حفظ' })).toBeInTheDocument()
      remote(() => {
        meta().set('dirty', false)
        meta().set('baseVersionId', V1)
        meta().set('savedAt', '2026-11-08T10:42:00Z')
        meta().set('savedAuto', true)
      })
      await waitFor(() => expect(status()).toHaveTextContent(`حُفظ تلقائيًا في ${formatTime('2026-11-08T10:42:00Z')}`))
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })

  it('gives a reader no Save button', async () => {
    vi.mocked(checkPermission).mockResolvedValue(false)
    renderNote()
    await screen.findByRole('textbox')
    await waitFor(() => expect(checkPermission).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
  })

  it('leaves a text file as it was: no Save, no dirty flag', async () => {
    renderNote('file')
    await typeText('typed into a .txt')
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    expect(screen.queryByTestId('note-save-status')).toBeNull()
    expect(meta().get('dirty')).toBeUndefined()
  })
})
