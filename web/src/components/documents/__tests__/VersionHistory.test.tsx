// VersionHistory — focused tests on the named-versions inline edit
// (Phase 9). The label PATCH endpoint is permission-guarded server-
// side (backend requires "edit" on the document); the FE shows the
// affordance to everyone and surfaces 403/etc. via readErrorMessage.
// These tests pin the API call shape + the error-surfacing contract.
// The second half covers the explorer pane's additions: the history
// rows, Restore, "Upload new version" and the legal-hold block.

import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from 'i18next'
import type { ReactNode } from 'react'

import { notify } from '@/lib/notify'
import { useAuthStore } from '@/store/authStore'
import type { User } from '@/types/api'
import { formatDate, formatFileSize } from '@/lib/formatters'
import { inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'
import { axeInModes } from '@/components/explorer/__tests__/harness'

import { VersionHistory } from '../VersionHistory'

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}))

vi.mock('@/lib/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

const uploadVersionMock = vi.fn()
vi.mock('@/hooks/useUpload', () => ({
  useUpload: () => ({ uploadVersion: uploadVersionMock, uploadFiles: vi.fn() }),
}))

vi.mock('@/api/client', () => ({
  readErrorMessage: (e: unknown) => {
    const d = (e as { response?: { data?: { error?: string } } })?.response?.data
    return d?.error ?? null
  },
}))

const getVersionsMock = vi.fn()
const setVersionLabelMock = vi.fn()
const restoreVersionMock = vi.fn()

vi.mock('@/api/documents', () => ({
  getVersions: (id: string, opts?: unknown) => getVersionsMock(id, opts),
  setVersionLabel: (docId: string, verId: string, label: string) =>
    setVersionLabelMock(docId, verId, label),
  restoreVersion: (docId: string, verId: string, opts?: unknown) => restoreVersionMock(docId, verId, opts),
}))

function wrap(children: ReactNode) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>
}

const versionRow = {
  id: 'ver-1',
  document_id: 'doc-1',
  version_number: 3,
  size_bytes: 2048,
  created_by: 'u-1',
  created_by_name: 'Alice',
  created_at: '2026-05-22T00:00:00Z',
}

beforeEach(async () => {
  getVersionsMock.mockReset()
  setVersionLabelMock.mockReset()
  restoreVersionMock.mockReset()
  uploadVersionMock.mockReset()
  for (const fn of Object.values(notify)) vi.mocked(fn).mockClear()
  // Reset shared toast spies so each test starts with a clean
  // call log — without this, success counts leak across tests.
  const { toast } = await import('sonner')
  ;(toast.error as ReturnType<typeof vi.fn>).mockClear()
  ;(toast.success as ReturnType<typeof vi.fn>).mockClear()
})

describe('<VersionHistory> — named versions', () => {
  it('shows the "Name this version" CTA on unlabelled rows and reveals the input on click', async () => {
    getVersionsMock.mockResolvedValue([versionRow])

    render(wrap(<VersionHistory documentId="doc-1" />))

    const cta = await screen.findByTestId(`version-name-cta-${versionRow.id}`)
    expect(cta).toHaveTextContent(/name this version/i)
    fireEvent.click(cta)

    const input = await screen.findByTestId(`version-label-input-${versionRow.id}`) as HTMLInputElement
    expect(input).toBeInTheDocument()
    expect(input.value).toBe('')
  })

  it('rendering a labelled version shows the label badge and a pencil edit button (no CTA)', async () => {
    getVersionsMock.mockResolvedValue([{ ...versionRow, label: 'Q1 final' }])

    render(wrap(<VersionHistory documentId="doc-1" />))

    const badge = await screen.findByTestId(`version-label-${versionRow.id}`)
    expect(badge).toHaveTextContent('Q1 final')
    expect(screen.queryByTestId(`version-name-cta-${versionRow.id}`)).not.toBeInTheDocument()
    expect(screen.getByTestId(`version-label-edit-${versionRow.id}`)).toBeInTheDocument()
  })

  it('saving a label calls setVersionLabel with the trimmed value', async () => {
    getVersionsMock.mockResolvedValue([versionRow])
    setVersionLabelMock.mockResolvedValue({
      id: versionRow.id, document_id: 'doc-1', version_number: 3, label: 'Q1 final',
    })

    render(wrap(<VersionHistory documentId="doc-1" />))

    fireEvent.click(await screen.findByTestId(`version-name-cta-${versionRow.id}`))
    const input = await screen.findByTestId(`version-label-input-${versionRow.id}`) as HTMLInputElement
    fireEvent.change(input, { target: { value: '   Q1 final   ' } })
    fireEvent.click(screen.getByTestId(`version-label-save-${versionRow.id}`))

    await waitFor(() => {
      expect(setVersionLabelMock).toHaveBeenCalledWith('doc-1', versionRow.id, 'Q1 final')
    })
  })

  it('SECURITY: backend 403 on label PATCH surfaces the server error via toast (never silent success)', async () => {
    const { toast } = await import('sonner')
    getVersionsMock.mockResolvedValue([versionRow])
    setVersionLabelMock.mockRejectedValue({
      response: { status: 403, data: { error: 'forbidden: requires edit on document' } },
    })

    render(wrap(<VersionHistory documentId="doc-1" />))

    fireEvent.click(await screen.findByTestId(`version-name-cta-${versionRow.id}`))
    const input = await screen.findByTestId(`version-label-input-${versionRow.id}`) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'attempted rename' } })
    fireEvent.click(screen.getByTestId(`version-label-save-${versionRow.id}`))

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('forbidden: requires edit on document')
    })
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('Enter in the input submits; Escape cancels back to the CTA', async () => {
    getVersionsMock.mockResolvedValue([versionRow])
    setVersionLabelMock.mockResolvedValue({
      id: versionRow.id, document_id: 'doc-1', version_number: 3, label: 'via enter',
    })

    render(wrap(<VersionHistory documentId="doc-1" />))

    // Enter submits.
    fireEvent.click(await screen.findByTestId(`version-name-cta-${versionRow.id}`))
    const input = await screen.findByTestId(`version-label-input-${versionRow.id}`) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'via enter' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(setVersionLabelMock).toHaveBeenCalledWith('doc-1', versionRow.id, 'via enter'))

    // Re-open and Escape — should NOT fire a second mutation.
    setVersionLabelMock.mockClear()
    // After the mutation succeeds the row's editing state resets;
    // simulate by clicking the CTA again. (Cache is stale until
    // invalidation refetches, but the input still appears.)
    const inputs = screen.queryAllByTestId(`version-label-input-${versionRow.id}`)
    if (inputs.length === 0) {
      fireEvent.click(screen.getByTestId(`version-name-cta-${versionRow.id}`))
    }
    const input2 = await screen.findByTestId(`version-label-input-${versionRow.id}`) as HTMLInputElement
    fireEvent.change(input2, { target: { value: 'cancelled' } })
    fireEvent.keyDown(input2, { key: 'Escape' })
    // Escape should NOT trigger a save.
    await new Promise((r) => setTimeout(r, 20))
    expect(setVersionLabelMock).not.toHaveBeenCalled()
  })

  it('client clamps label to 200 characters before calling the server', async () => {
    const { toast } = await import('sonner')
    getVersionsMock.mockResolvedValue([versionRow])

    render(wrap(<VersionHistory documentId="doc-1" />))

    fireEvent.click(await screen.findByTestId(`version-name-cta-${versionRow.id}`))
    const input = await screen.findByTestId(`version-label-input-${versionRow.id}`) as HTMLInputElement
    // The <input maxLength={200}> in the component enforces typing
    // limit, but fireEvent.change bypasses native maxLength. We
    // simulate a 201-char payload reaching the submit handler and
    // assert the component's own length check rejects it.
    const tooLong = 'a'.repeat(201)
    fireEvent.change(input, { target: { value: tooLong } })
    fireEvent.click(screen.getByTestId(`version-label-save-${versionRow.id}`))

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/200 characters/i))
    })
    expect(setVersionLabelMock).not.toHaveBeenCalled()
  })
})

// ── history rows, Restore, Upload new version, legal hold ──

const ver = (n: number, over: Record<string, unknown> = {}) => ({
  id: `v${n}`,
  document_id: 'd1',
  version_number: n,
  size_bytes: 1024 * n,
  created_by: 'u-1',
  created_by_name: 'Alice',
  created_at: '2026-05-22T00:00:00Z',
  ...over,
})
const THREE = [ver(3), ver(2), ver(1)]

function renderHistory(props: { legalHold?: boolean; wormUntil?: string | null } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const invalidate = vi.spyOn(qc, 'invalidateQueries')
  const user = userEvent.setup()
  const utils = render(
    <QueryClientProvider client={qc}>
      <VersionHistory documentId="d1" {...props} />
    </QueryClientProvider>,
  )
  return { qc, invalidate, user, ...utils }
}

const row = (id: string) => screen.findByTestId(`version-row-${id}`)

describe('<VersionHistory> — the history', () => {
  it('asks for the history with the client\'s own error toast off: the list draws its own error card', async () => {
    getVersionsMock.mockResolvedValue(THREE)
    renderHistory()
    await row('v3')
    expect(getVersionsMock).toHaveBeenCalledWith('d1', { suppressErrorToast: true })
  })

  it('names each row "Version n" and marks only the highest number as Current', async () => {
    getVersionsMock.mockResolvedValue(THREE)
    renderHistory()
    expect(within(await row('v3')).getByText('Version 3')).toBeInTheDocument()
    expect(within(await row('v3')).getByText('Current')).toBeInTheDocument()
    expect(within(await row('v2')).queryByText('Current')).not.toBeInTheDocument()
    expect(within(await row('v1')).queryByText('Current')).not.toBeInTheDocument()
    expect(screen.getAllByText('Current')).toHaveLength(1)
  })

  it('finds the current version by number, not by position', async () => {
    getVersionsMock.mockResolvedValue([ver(1), ver(3), ver(2)])
    renderHistory()
    expect(within(await row('v3')).getByText('Current')).toBeInTheDocument()
    expect(screen.getAllByText('Current')).toHaveLength(1)
  })

  it('shows date, size and author under the title', async () => {
    getVersionsMock.mockResolvedValue(THREE)
    renderHistory()
    const r = await row('v2')
    // jest-dom folds whitespace in what it reads (formatFileSize uses a no-break space), not in what it is given.
    const meta = `${formatDate('2026-05-22T00:00:00Z')} · ${formatFileSize(2048)} · Alice`.replace(/\s+/g, ' ')
    expect(r).toHaveTextContent(meta)
    expect(within(r).getByText('Alice').tagName).toBe('BDI')
  })

  it('has no dangling separator when the author is unknown', async () => {
    getVersionsMock.mockResolvedValue([ver(2, { created_by_name: '' })])
    renderHistory()
    const meta = (await screen.findByText(new RegExp(formatDate('2026-05-22T00:00:00Z')))) as HTMLElement
    expect(meta.textContent!.replace(/\s+/g, ' ').trim()).toBe(
      `${formatDate('2026-05-22T00:00:00Z')} · ${formatFileSize(2048)}`.replace(/\s+/g, ' '),
    )
    expect(meta.querySelector('bdi')).toBeNull()
  })

  it('keeps the upload note (the file name) under the details', async () => {
    getVersionsMock.mockResolvedValue([ver(1, { change_summary: 'contract-v1.pdf' })])
    renderHistory()
    expect(await screen.findByText('contract-v1.pdf')).toHaveAttribute('dir', 'auto')
  })

  it('shows the error state with a Retry that fetches again', async () => {
    getVersionsMock.mockRejectedValueOnce(new Error('bad shape'))
    const { user } = renderHistory()
    expect(await screen.findByText('Could not load version history.')).toBeInTheDocument()
    getVersionsMock.mockResolvedValue(THREE)
    await user.click(screen.getByTestId('versions-retry'))
    expect(await row('v3')).toBeInTheDocument()
    expect(getVersionsMock).toHaveBeenCalledTimes(2)
  })
})

// B-C1 (until DEF-14): restoring a version older than the newest redacted copy makes its
// unredacted content current for everyone, and the server does not stop it. So Restore is hidden
// there from anyone but an owner, admin or compliance officer, who restores it after a confirm.
describe('<VersionHistory> — versions from before a redaction (B-C1)', () => {
  const REDACTED = [ver(4), ver(3), ver(2, { change_summary: 'Redacted version' }), ver(1)]
  const restoreOf = async (id: string) => within(await row(id)).queryByRole('button', { name: /^Restore/ })

  afterEach(() => {
    useAuthStore.setState({ user: null })
  })

  it.each(['member', 'guest', undefined])('hides Restore from a %s on every version older than the redacted copy', async (role) => {
    useAuthStore.setState({ user: role ? ({ id: 'u-9', role } as User) : null })
    getVersionsMock.mockResolvedValue(REDACTED)
    renderHistory()
    expect(await restoreOf('v1')).not.toBeInTheDocument()
    expect(await restoreOf('v2')).toBeInTheDocument()
    expect(await restoreOf('v3')).toBeInTheDocument()
  })

  it('keeps every Restore when no version is a redacted copy', async () => {
    useAuthStore.setState({ user: { id: 'u-9', role: 'member' } as User })
    getVersionsMock.mockResolvedValue(THREE)
    renderHistory()
    expect(await restoreOf('v1')).toBeInTheDocument()
  })

  it.each(['owner', 'admin', 'compliance_officer'])('lets a %s restore one, after a confirm that says what it does', async (role) => {
    useAuthStore.setState({ user: { id: 'u-9', role } as User })
    getVersionsMock.mockResolvedValue(REDACTED)
    restoreVersionMock.mockResolvedValue({})
    const { user } = renderHistory()
    await user.click((await restoreOf('v1'))!)
    const dialog = await screen.findByRole('alertdialog', { name: 'Restore a version from before a redaction?' })
    expect(dialog).toHaveTextContent(
      'Version 1 is older than the redacted copy. Restoring it makes its unredacted content current for everyone who can open this document.',
    )
    expect(restoreVersionMock).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(restoreVersionMock).not.toHaveBeenCalled()

    await user.click((await restoreOf('v1'))!)
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Restore' }))
    await waitFor(() => expect(restoreVersionMock).toHaveBeenCalledWith('d1', 'v1', { suppressErrorToast: true }))
  })

  it('restores a version newer than the redacted copy without asking', async () => {
    useAuthStore.setState({ user: { id: 'u-9', role: 'admin' } as User })
    getVersionsMock.mockResolvedValue(REDACTED)
    restoreVersionMock.mockResolvedValue({})
    const { user } = renderHistory()
    await user.click((await restoreOf('v3'))!)
    await waitFor(() => expect(restoreVersionMock).toHaveBeenCalledWith('d1', 'v3', { suppressErrorToast: true }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })
})

describe('<VersionHistory> — Restore', () => {
  it('is on every older row and not on the current one', async () => {
    getVersionsMock.mockResolvedValue(THREE)
    renderHistory()
    expect(within(await row('v3')).queryByRole('button', { name: /^Restore/ })).not.toBeInTheDocument()
    expect(within(await row('v2')).getByRole('button', { name: 'Restore version 2' })).toBeInTheDocument()
    expect(within(await row('v1')).getByRole('button', { name: 'Restore version 1' })).toBeInTheDocument()
  })

  it('restores the version, says so, and refreshes the versions, the document and the lists', async () => {
    getVersionsMock.mockResolvedValue(THREE)
    restoreVersionMock.mockResolvedValue({})
    const { user, invalidate } = renderHistory()
    await user.click(within(await row('v1')).getByRole('button', { name: 'Restore version 1' }))

    // The call reports a failure itself, so the client's own toast is switched off.
    await waitFor(() => expect(restoreVersionMock).toHaveBeenCalledWith('d1', 'v1', { suppressErrorToast: true }))
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Version 1 restored'))
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['versions', 'd1'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['document', 'd1'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['documents'] })
  })

  it('makes every Restore wait while one runs, so two restores never race', async () => {
    getVersionsMock.mockResolvedValue(THREE)
    let release!: () => void
    restoreVersionMock.mockReturnValue(new Promise((resolve) => { release = () => resolve({}) }))
    const { user } = renderHistory()
    const first = within(await row('v1')).getByRole('button', { name: 'Restore version 1' })
    const second = within(await row('v2')).getByRole('button', { name: 'Restore version 2' })
    expect(first).toBeEnabled()
    expect(second).toBeEnabled()

    await user.click(first)
    await waitFor(() => expect(second).toBeDisabled())
    expect(first).toBeDisabled()
    await user.click(second)
    expect(restoreVersionMock).toHaveBeenCalledTimes(1)

    release()
    await waitFor(() => expect(second).toBeEnabled())
    expect(first).toBeEnabled()
  })

  it('reports a refusal once, with the server\'s words, and no success', async () => {
    const { toast } = await import('sonner')
    getVersionsMock.mockResolvedValue(THREE)
    restoreVersionMock.mockRejectedValue({ response: { status: 403, data: { error: 'forbidden: requires edit' } } })
    const { user } = renderHistory()
    await user.click(within(await row('v2')).getByRole('button', { name: 'Restore version 2' }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith('forbidden: requires edit')
    expect(notify.success).not.toHaveBeenCalled()
  })
})

describe('<VersionHistory> — Upload new version', () => {
  const file = () => new File(['v2 bytes'], 'v2.pdf', { type: 'application/pdf' })

  it('is a full-width outline button that opens the file picker', async () => {
    getVersionsMock.mockResolvedValue(THREE)
    const click = vi.spyOn(HTMLInputElement.prototype, 'click')
    const { user } = renderHistory()
    await row('v3')
    const button = screen.getByRole('button', { name: 'Upload new version' })
    expect(button).toHaveClass('w-full')
    await user.click(button)
    expect(click).toHaveBeenCalledTimes(1)
    click.mockRestore()
  })

  it('hands the chosen file to uploadVersion for this document', async () => {
    getVersionsMock.mockResolvedValue(THREE)
    const { user } = renderHistory()
    await row('v3')
    const f = file()
    await user.upload(screen.getByTestId('version-upload-input'), f)
    expect(uploadVersionMock).toHaveBeenCalledTimes(1)
    expect(uploadVersionMock).toHaveBeenCalledWith(f, 'd1')
  })

  it('is there when the document has no history yet', async () => {
    getVersionsMock.mockResolvedValue([])
    renderHistory()
    expect(await screen.findByRole('button', { name: 'Upload new version' })).toBeInTheDocument()
  })
})

describe('<VersionHistory> — WORM lock', () => {
  const UNTIL = '2099-03-01T00:00:00Z'

  it('says so beside the buttons, with the day', async () => {
    getVersionsMock.mockResolvedValue(THREE)
    renderHistory({ wormUntil: UNTIL })
    expect(await screen.findByTestId('versions-worm-note')).toHaveTextContent('WORM-locked until Mar 1, 2099')
  })

  it('answers Upload with the lock: no file picker, no upload', async () => {
    getVersionsMock.mockResolvedValue(THREE)
    const clicked = vi.spyOn(HTMLInputElement.prototype, 'click')
    const { user } = renderHistory({ wormUntil: UNTIL })
    await user.click(await screen.findByRole('button', { name: 'Upload new version' }))
    expect(notify.info).toHaveBeenCalledWith('WORM-locked until Mar 1, 2099: new versions and restores are refused.')
    expect(clicked).not.toHaveBeenCalled()
    clicked.mockRestore()
  })

  it('answers Restore the same way', async () => {
    getVersionsMock.mockResolvedValue(THREE)
    const { user } = renderHistory({ wormUntil: UNTIL })
    await user.click(within(await row('v1')).getByRole('button', { name: 'Restore version 1' }))
    expect(notify.info).toHaveBeenCalledWith('WORM-locked until Mar 1, 2099: new versions and restores are refused.')
    expect(restoreVersionMock).not.toHaveBeenCalled()
  })

  it('says nothing without a lock', async () => {
    getVersionsMock.mockResolvedValue(THREE)
    renderHistory({ wormUntil: null })
    await screen.findByRole('button', { name: 'Upload new version' })
    expect(screen.queryByTestId('versions-worm-note')).toBeNull()
  })
})

describe('<VersionHistory> — legal hold', () => {
  it('answers Upload with the hold message: no file picker, no upload', async () => {
    getVersionsMock.mockResolvedValue(THREE)
    const click = vi.spyOn(HTMLInputElement.prototype, 'click')
    const { user } = renderHistory({ legalHold: true })
    await row('v3')
    await user.click(screen.getByRole('button', { name: 'Upload new version' }))
    expect(notify.info).toHaveBeenCalledTimes(1)
    expect(notify.info).toHaveBeenCalledWith('1 selected item is under legal hold')
    expect(click).not.toHaveBeenCalled()
    expect(uploadVersionMock).not.toHaveBeenCalled()
    click.mockRestore()
  })

  it('answers Restore the same way, with no request', async () => {
    getVersionsMock.mockResolvedValue(THREE)
    const { user } = renderHistory({ legalHold: true })
    await user.click(within(await row('v1')).getByRole('button', { name: 'Restore version 1' }))
    expect(notify.info).toHaveBeenCalledWith('1 selected item is under legal hold')
    expect(restoreVersionMock).not.toHaveBeenCalled()
    expect(notify.success).not.toHaveBeenCalled()
  })

  it('without a hold, neither button shows that message', async () => {
    getVersionsMock.mockResolvedValue(THREE)
    restoreVersionMock.mockResolvedValue({})
    const { user } = renderHistory()
    await user.click(within(await row('v1')).getByRole('button', { name: 'Restore version 1' }))
    await waitFor(() => expect(restoreVersionMock).toHaveBeenCalled())
    expect(notify.info).not.toHaveBeenCalled()
  })
})

describe('<VersionHistory> — a11y and Arabic', () => {
  it('has no axe violations in light, dark and rtl', async () => {
    getVersionsMock.mockResolvedValue([ver(3, { label: 'Q1 final' }), ver(2), ver(1)])
    await axeInModes(async (mode) => {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      const utils = render(inMode(<QueryClientProvider client={qc}><VersionHistory documentId="d1" /></QueryClientProvider>, mode))
      await utils.findByTestId('version-row-v3')
      return utils
    })
  })

  describe('in Arabic', () => {
    beforeEach(async () => {
      i18n.addResourceBundle('ar', 'common', arCommon, true, true)
      await i18n.changeLanguage('ar')
    })
    afterEach(async () => {
      await i18n.changeLanguage('en')
    })

    it('speaks the explorer.versions strings from the catalogue', async () => {
      getVersionsMock.mockResolvedValue(THREE)
      renderHistory()
      expect(await screen.findByRole('button', { name: arCommon.explorer.versions.upload })).toBeInTheDocument()
      expect(within(await row('v3')).getByText(arCommon.explorer.versions.current)).toBeInTheDocument()
    })
  })
})
