import { describe, it, expect, beforeEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { UploadProgress } from '../UploadProgress'
import { useUploadStore } from '@/store/uploadStore'

// UX audit finding: useUpload's setStatus(id, 'failed', detail) already
// persists WHY an upload failed (virus scan rejection, policy refusal,
// humanized backend error — see useUpload.ts's catch block), but
// UploadProgress only ever rendered a bare red icon for a failed row.
// The reason was in the store the whole time; nothing read it.
//
// Retry is intentionally NOT asserted here: useUpload's uploadFiles()
// requires a workspaceId (it toasts and no-ops without one), and
// UploadItem does not carry the workspaceId/folderId an upload was
// started with — UploadProgress is mounted once, globally, aggregating
// rows from every workspace-scoped upload call site. Reaching a retry
// from here would mean adding that field to the store/UploadItem (out
// of this task's file scope, and a materially different fix). See the
// task report for the full reasoning.
describe('UploadProgress — failure visibility', () => {
  beforeEach(() => {
    useUploadStore.setState({ uploads: new Map() }, false)
  })

  it('shows the stored failure reason for a failed upload', () => {
    const file = new File(['%PDF-1.4'], 'contract.pdf', { type: 'application/pdf' })
    const { addUpload, setStatus } = useUploadStore.getState()

    addUpload({ id: 'u1', file, progress: 0, status: 'pending' })
    setStatus('u1', 'failed', 'Virus scan rejected the file')

    render(<UploadProgress />)

    expect(screen.getByText(/Virus scan rejected the file/i)).toBeInTheDocument()
  })
})

// QA 2026-11-07: the header said "Uploading 1 file" while a file only waited for the user's answer,
// and a skip left nothing behind. A skipped file is finished, and the header says what happened.
describe('UploadProgress — the header', () => {
  const pdf = (name = 'contract.pdf') => new File(['%PDF-1.4'], name, { type: 'application/pdf' })
  const add = (id: string, status: 'pending' | 'uploading' | 'waiting' | 'completed' | 'failed' | 'skipped') =>
    useUploadStore.getState().addUpload({ id, file: pdf(`${id}.pdf`), progress: 0, status })

  beforeEach(() => {
    useUploadStore.setState({ uploads: new Map() }, false)
  })

  it('counts what is uploading', () => {
    add('a', 'uploading')
    add('b', 'pending')
    render(<UploadProgress />)
    expect(screen.getByRole('button', { name: /Uploading 2 files/ })).toBeInTheDocument()
  })

  it('says a file waiting for an answer is waiting, not uploading', () => {
    add('a', 'waiting')
    render(<UploadProgress />)
    expect(screen.getByRole('button', { name: /1 file waiting for your answer/ })).toBeInTheDocument()
    expect(screen.queryByText(/Uploading/)).toBeNull()
    expect(screen.getByText('Waiting for your answer')).toBeInTheDocument()
  })

  it('counts a skipped file as finished, and can be cleared', async () => {
    add('a', 'skipped')
    const { container } = render(<UploadProgress />)
    expect(screen.getByRole('button', { name: /^1 skipped/ })).toBeInTheDocument()
    expect(screen.getByText('Skipped')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(container).toBeEmptyDOMElement()
  })

  it('sums up a mixed batch', () => {
    add('a', 'completed')
    add('b', 'skipped')
    add('c', 'failed')
    render(<UploadProgress />)
    expect(screen.getByRole('button', { name: /1 uploaded · 1 skipped · 1 failed/ })).toBeInTheDocument()
  })

  it('still says the batch is complete when all went through', () => {
    add('a', 'completed')
    render(<UploadProgress />)
    expect(screen.getByRole('button', { name: /Uploads complete/ })).toBeInTheDocument()
  })

  it('moves on as a row finishes', () => {
    add('a', 'waiting')
    render(<UploadProgress />)
    act(() => useUploadStore.getState().setStatus('a', 'skipped'))
    expect(screen.getByRole('button', { name: /^1 skipped/ })).toBeInTheDocument()
  })

  it('keeps the whole of a long name on the row', () => {
    const name = `qa_${'a'.repeat(248)}.txt`
    useUploadStore.getState().addUpload({ id: 'a', file: pdf(name), progress: 0, status: 'skipped' })
    render(<UploadProgress />)
    expect(screen.getByText(name)).toHaveAttribute('title', name)
  })
})
