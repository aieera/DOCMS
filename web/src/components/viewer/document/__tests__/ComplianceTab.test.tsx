// The Compliance tab (Task 11): the retention exemption, the records and integrity rows, the
// redaction entry point and queue, and the findings. The four intelligence/records parts it hosts
// are stand-ins that expose the props the tab gave them; each is tested with the part itself.
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/documents', () => ({ getVersions: vi.fn() }))
// What stops a burn besides another burn (B-I1): the record, the WORM lock and, for managers, the
// holds placed through the compliance API.
vi.mock('@/api/records', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/records')>()),
  getRecordForDocument: vi.fn(),
}))
vi.mock('@/api/integrity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/integrity')>()),
  getWormStatus: vi.fn(),
}))
vi.mock('@/api/holds', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/holds')>()),
  listActiveHolds: vi.fn(),
}))
vi.mock('@/lib/clipboard', () => ({ copyText: vi.fn() }))
vi.mock('@/lib/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))
vi.mock('@/components/documents/RetentionExemptToggle', () => ({
  RetentionExemptToggle: (p: { canManage: boolean }) => <div data-testid="stub-retention" data-can-manage={String(p.canManage)} />,
}))
vi.mock('@/components/records/RecordStatus', () => ({
  RecordStatus: (p: { documentId: string; canManage: boolean }) => (
    <div data-testid="stub-record" data-document-id={p.documentId} data-can-manage={String(p.canManage)} />
  ),
}))
vi.mock('@/components/records/IntegrityStatus', () => ({
  IntegrityStatus: (p: { documentId: string }) => <div data-testid="stub-integrity" data-document-id={p.documentId} />,
}))
vi.mock('@/components/intelligence/RedactionReviewPanel', () => ({
  RedactionReviewPanel: (p: {
    documentId: string
    versionId?: string
    isAdminCaller: boolean
    applyBlockedReason?: string | false
    reviewBlockedReason?: string
    reserveBurn: (versionId: string) => ((queued: boolean) => void) | null
  }) => {
    // Stands in for the queue's Apply: take the lock as the request goes out, then settle it.
    const send = (queued: boolean) => {
      const settle = p.reserveBurn(p.versionId ?? '')
      document.body.dataset.reserved = settle ? 'yes' : 'refused'
      settle?.(queued)
    }
    return (
      <div
        data-testid="stub-redaction-queue"
        data-document-id={p.documentId}
        data-version-id={p.versionId}
        data-admin={String(p.isAdminCaller)}
        // `false`: unavailable while what stops a burn is still being read.
        data-blocked={p.applyBlockedReason === false ? 'checking' : (p.applyBlockedReason ?? '')}
        data-review-blocked={p.reviewBlockedReason ?? ''}
      >
        <button type="button" onClick={() => send(true)}>
          Queue applied
        </button>
        <button type="button" onClick={() => send(false)}>
          Queue failed
        </button>
      </div>
    )
  },
}))
vi.mock('@/components/intelligence/CompliancePanel', () => ({
  CompliancePanel: (p: { documentId: string; canRescan: boolean }) => (
    <div data-testid="stub-findings" data-document-id={p.documentId} data-can-rescan={String(p.canRescan)} />
  ),
}))

import { getVersions } from '@/api/documents'
import { listActiveHolds, type LegalHold } from '@/api/holds'
import { getWormStatus } from '@/api/integrity'
import { getRecordForDocument, type RecordRow } from '@/api/records'
import { copyText } from '@/lib/clipboard'
import { notify } from '@/lib/notify'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import type { Version } from '@/types/api'
import arCommon from '../../../../../public/locales/ar/common.json'
import arDocuments from '../../../../../public/locales/ar/documents.json'
import { RedactionBurnProvider, useRedactionBurn } from '../redactionBurn'
import { ComplianceTab } from '../tabs/ComplianceTab'
import { typeCapsOf } from '../typeCaps'
import { renderInViewer, type RenderInViewerOptions } from './viewerTestUtils'

const SUM = 'a'.repeat(64)

const version = (over: Partial<Version>): Version => ({
  id: 'v1',
  document_id: 'd1',
  version_number: 1,
  change_summary: '',
  size_bytes: 10,
  created_by: 'u-1',
  created_by_name: 'Sam Rivera',
  created_at: '2026-01-05T09:00:00Z',
  ...over,
})

// The tab reads the viewer's redaction burn (the queue's Apply lock); DocumentViewer provides it.
function StartBurn() {
  const burn = useRedactionBurn()
  return (
    <button
      type="button"
      onClick={() => {
        const id = burn.reserve('regions', undefined, 'v2')
        if (id !== null) burn.confirm(id)
      }}
    >
      Start burn
    </button>
  )
}

const withBurn = (ui: ReactElement) => (
  <RedactionBurnProvider documentId="d1">
    {ui}
    <StartBurn />
  </RedactionBurnProvider>
)

const renderTab = (opts: RenderInViewerOptions = {}) =>
  renderInViewer(withBurn(<ComplianceTab />), { role: 'admin', ...opts, doc: { current_version_id: 'v2', ...opts.doc } })

beforeEach(() => {
  vi.mocked(getVersions).mockReset()
  vi.mocked(getVersions).mockResolvedValue([
    version({ id: 'v1', version_number: 1, change_summary: '' }),
    version({ id: 'v2', version_number: 2, label: 'Signed' }),
  ])
  vi.mocked(copyText).mockReset()
  vi.mocked(copyText).mockResolvedValue(undefined)
  vi.mocked(getRecordForDocument).mockReset().mockResolvedValue(null)
  vi.mocked(getWormStatus).mockReset().mockResolvedValue({ locked: false, worm_retain_until: null })
  vi.mocked(listActiveHolds).mockReset().mockResolvedValue([])
  for (const fn of Object.values(notify)) vi.mocked(fn).mockClear()
})

afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('<ComplianceTab> retention exemption', () => {
  it('is offered to a manager, who may manage it', () => {
    renderTab({ role: 'owner' })
    expect(screen.getByTestId('stub-retention')).toHaveAttribute('data-can-manage', 'true')
  })

  it('is hidden from a member while the document is not exempt (no empty section is left)', () => {
    renderTab({ role: 'member' })
    expect(screen.queryByTestId('stub-retention')).not.toBeInTheDocument()
    expect(screen.queryByTestId('compliance-retention')).not.toBeInTheDocument()
  })

  it('shows a member that the document is exempt, without the right to change it', () => {
    renderTab({ role: 'member', doc: { retention_exempt: true } })
    expect(screen.getByTestId('stub-retention')).toHaveAttribute('data-can-manage', 'false')
  })
})

describe('<ComplianceTab> records and integrity', () => {
  it('names the current version by its label', async () => {
    renderTab()
    expect(await screen.findByText('v2 · Signed')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Records & integrity' })).toBeInTheDocument()
  })

  it('falls back to the change summary, then to "original upload"', async () => {
    vi.mocked(getVersions).mockResolvedValue([
      version({ id: 'v1', version_number: 1 }),
      version({ id: 'v2', version_number: 2, label: '', change_summary: 'Fixed the totals' }),
    ])
    const first = renderTab()
    expect(await screen.findByText('v2 · Fixed the totals')).toBeInTheDocument()
    first.unmount()

    vi.mocked(getVersions).mockResolvedValue([version({ id: 'v1', version_number: 1 }), version({ id: 'v2', version_number: 2 })])
    renderTab()
    expect(await screen.findByText('v2 · original upload')).toBeInTheDocument()
  })

  it('shows a dash while the versions load and when the current one is not among them', async () => {
    renderTab({ doc: { current_version_id: 'v-gone' } })
    await waitFor(() => expect(getVersions).toHaveBeenCalled())
    const row = screen.getByText('Version').closest('div') as HTMLElement
    expect(within(row).getByText('—')).toBeInTheDocument()
  })

  it('prints the checksum left to right and copies it on request', async () => {
    const user = userEvent.setup()
    renderTab({ doc: { sha256_hash: SUM } })

    const sum = screen.getByText(SUM)
    expect(sum).toHaveAttribute('dir', 'ltr')
    expect(sum).toHaveAttribute('title', SUM)
    await user.click(screen.getByRole('button', { name: 'Copy checksum' }))
    expect(copyText).toHaveBeenCalledWith(SUM)
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Checksum copied'))
  })

  it('says when the checksum could not be copied', async () => {
    vi.mocked(copyText).mockRejectedValue(new Error('denied'))
    const user = userEvent.setup()
    renderTab({ doc: { sha256_hash: SUM } })
    await user.click(screen.getByRole('button', { name: 'Copy checksum' }))
    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Could not copy the checksum'))
  })

  it('has no Copy button for a document with no checksum', () => {
    renderTab({ doc: { sha256_hash: undefined } })
    expect(screen.queryByRole('button', { name: 'Copy checksum' })).not.toBeInTheDocument()
  })

  it('says which copies exist: original and watermarked, being rendered, or original only', () => {
    const ready = renderTab({ wm: { status: 'ready', pageCount: 3 } })
    expect(screen.getByText('Original and watermarked')).toBeInTheDocument()
    ready.unmount()

    const processing = renderTab({ wm: { status: 'processing', pageCount: 0 } })
    expect(screen.getByText('Watermarked copy rendering')).toBeInTheDocument()
    processing.unmount()

    renderTab({ wm: { status: 'none', pageCount: 0 } })
    expect(screen.getByText('Original only')).toBeInTheDocument()
  })

  it('leaves the record row without a visible label, since the record status prints its own', () => {
    renderTab()
    const row = screen.getByTestId('stub-record').closest('dd')?.previousElementSibling as HTMLElement
    expect(row.tagName).toBe('DT')
    // The term stays for assistive technology.
    expect(within(row).getByText('Record')).toHaveClass('sr-only')
  })

  it('hosts the record status for managers to act on, and the integrity status', () => {
    renderTab({ role: 'compliance_officer' })
    expect(screen.getByTestId('stub-record')).toHaveAttribute('data-can-manage', 'true')
    expect(screen.getByTestId('stub-record')).toHaveAttribute('data-document-id', 'd1')
    expect(screen.getByTestId('stub-integrity')).toHaveAttribute('data-document-id', 'd1')
  })

  it('shows the record status to a member as read-only', () => {
    renderTab({ role: 'member' })
    expect(screen.getByTestId('stub-record')).toHaveAttribute('data-can-manage', 'false')
  })
})

describe('<ComplianceTab> redaction', () => {
  it('opens redaction through the mode guard from Preview (PF-10)', async () => {
    const user = userEvent.setup()
    const { requestMode, set } = renderTab()
    expect(screen.getByRole('heading', { level: 2, name: 'Redaction' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Open redaction' }))
    expect(requestMode).toHaveBeenCalledWith('redact')
    expect(set).not.toHaveBeenCalled()
    expect(screen.queryByTestId('stub-redaction-queue')).not.toBeInTheDocument()
  })

  it('offers the same from Text mode', () => {
    renderTab({ state: { mode: 'text' } })
    expect(screen.getByRole('button', { name: 'Open redaction' })).toBeInTheDocument()
  })

  it('is the review queue while in Redaction mode, for the version being shown', () => {
    renderTab({ state: { mode: 'redact' }, role: 'admin' })
    const queue = screen.getByTestId('stub-redaction-queue')
    expect(queue).toHaveAttribute('data-document-id', 'd1')
    expect(queue).toHaveAttribute('data-version-id', 'v2')
    expect(queue).toHaveAttribute('data-admin', 'true')
    expect(screen.queryByRole('button', { name: 'Open redaction' })).not.toBeInTheDocument()
  })

  it('does not tell a member the queue is for administrators only', () => {
    renderTab({ state: { mode: 'redact' }, role: 'member' })
    expect(screen.getByTestId('stub-redaction-queue')).toHaveAttribute('data-admin', 'false')
  })

  it('leaves the queue’s Apply free when nothing stops it', async () => {
    renderTab({ state: { mode: 'redact' } })
    await waitFor(() => expect(screen.getByTestId('stub-redaction-queue')).toHaveAttribute('data-blocked', ''))
  })

  it('locks the queue’s Apply while a burn runs (BB-405), and starts one when the queue applies (PF-20)', async () => {
    const user = userEvent.setup()
    const first = renderTab({ state: { mode: 'redact' } })
    await user.click(screen.getByRole('button', { name: 'Start burn' }))
    expect(screen.getByTestId('stub-redaction-queue')).toHaveAttribute('data-blocked', 'Another redaction is being applied')
    first.unmount()

    renderTab({ state: { mode: 'redact' } })
    await user.click(screen.getByRole('button', { name: 'Queue applied' }))
    expect(screen.getByTestId('stub-redaction-queue')).toHaveAttribute('data-blocked', 'Another redaction is being applied')
  })

  it('lets the queue take the burn lock from the version it sends, refuses it while another burn holds it, and frees it on failure (N1)', async () => {
    const user = userEvent.setup()
    renderTab({ state: { mode: 'redact' } })
    await user.click(screen.getByRole('button', { name: 'Queue failed' }))
    expect(document.body.dataset.reserved).toBe('yes')
    await waitFor(() => expect(screen.getByTestId('stub-redaction-queue')).toHaveAttribute('data-blocked', ''))
    await user.click(screen.getByRole('button', { name: 'Start burn' }))
    await user.click(screen.getByRole('button', { name: 'Queue applied' }))
    expect(document.body.dataset.reserved).toBe('refused')
    delete document.body.dataset.reserved
  })

  it('gives the legal-hold sentence first, burn or not (the server refuses a held document)', async () => {
    const user = userEvent.setup()
    renderTab({ state: { mode: 'redact' }, doc: { lifecycle_state: 'legal_hold' } })
    expect(screen.getByTestId('stub-redaction-queue')).toHaveAttribute('data-blocked', 'This document is under legal hold.')
    await user.click(screen.getByRole('button', { name: 'Start burn' }))
    expect(screen.getByTestId('stub-redaction-queue')).toHaveAttribute('data-blocked', 'This document is under legal hold.')
  })

  // B-I1: neither burn path refuses a declared record or a WORM lock on the server, and the queue's
  // path refuses no hold (DEF-13): the tab locks the queue's Apply itself, and fails closed.
  const record = (disposition_state: RecordRow['disposition_state']): RecordRow =>
    ({ id: 'r1', document_id: 'd1', category_id: 'c1', disposition_state, declared_at: '2026-01-01T00:00:00Z' }) as RecordRow
  const blocked = () => screen.getByTestId('stub-redaction-queue').getAttribute('data-blocked')

  it.each([
    ['declared', "This document is a declared record, so it can't be redacted until its disposition."],
    ['cutoff_pending', "This document is a declared record, so it can't be redacted until its disposition."],
    ['disposed', ''],
  ] as const)('locks the queue’s Apply for a record that is %s (the server’s rule)', async (state, reason) => {
    vi.mocked(getRecordForDocument).mockResolvedValue(record(state))
    renderTab({ state: { mode: 'redact' } })
    await waitFor(() => expect(blocked()).toBe(reason))
  })

  it('locks it for a WORM-locked file', async () => {
    vi.mocked(getWormStatus).mockResolvedValue({ locked: true, worm_retain_until: '2030-01-01T00:00:00Z' })
    renderTab({ state: { mode: 'redact' } })
    await waitFor(() => expect(blocked()).toBe("The stored file is WORM-locked, so this document can't be redacted."))
  })

  it('locks it for a hold placed through the compliance API, which only managers may read', async () => {
    const hold = { id: 'h1', name: 'Matter 7', is_active: true } as LegalHold
    vi.mocked(listActiveHolds).mockResolvedValue([hold])
    const r = renderTab({ state: { mode: 'redact' }, role: 'compliance_officer' })
    await waitFor(() => expect(blocked()).toBe('This document is under legal hold.'))
    expect(listActiveHolds).toHaveBeenCalledWith('d1', { suppressErrorToast: true })
    r.unmount()

    vi.mocked(listActiveHolds).mockClear()
    renderTab({ state: { mode: 'redact' }, role: 'member' })
    await waitFor(() => expect(blocked()).toBe(''))
    expect(listActiveHolds).not.toHaveBeenCalled()
  })

  it('keeps Apply unavailable while those are read, and says so when one cannot be', async () => {
    vi.mocked(getRecordForDocument).mockReturnValue(new Promise(() => {}))
    const r = renderTab({ state: { mode: 'redact' } })
    await waitFor(() => expect(getRecordForDocument).toHaveBeenCalled())
    expect(blocked()).toBe('checking')
    r.unmount()

    vi.mocked(getRecordForDocument).mockResolvedValue(null)
    vi.mocked(getWormStatus).mockRejectedValue(new Error('boom'))
    renderTab({ state: { mode: 'redact' } })
    await waitFor(() =>
      expect(blocked()).toBe(
        "Couldn't check whether this document is held, a declared record or WORM-locked, so redaction is unavailable. Reload to try again.",
      ),
    )
  })

  it('reads none of them outside Redaction mode', async () => {
    renderTab({ state: { mode: 'preview' } })
    await waitFor(() => expect(getVersions).toHaveBeenCalled())
    expect(getRecordForDocument).not.toHaveBeenCalled()
    expect(getWormStatus).not.toHaveBeenCalled()
    expect(listActiveHolds).not.toHaveBeenCalled()
  })

  // B-M1: the queue's burn marks every approved candidate of the document applied, so its reviews
  // wait while it runs; the drawn regions' burn does not touch the queue.
  it('holds the queue’s reviews while its own burn runs, not while the drawn regions burn', async () => {
    const user = userEvent.setup()
    const first = renderTab({ state: { mode: 'redact' } })
    const queue = () => screen.getByTestId('stub-redaction-queue')
    expect(queue()).toHaveAttribute('data-review-blocked', '')
    await user.click(screen.getByRole('button', { name: 'Queue applied' }))
    expect(queue()).toHaveAttribute('data-review-blocked', 'Reviews wait while the approved items are applied.')
    first.unmount()

    renderTab({ state: { mode: 'redact' } })
    await user.click(screen.getByRole('button', { name: 'Start burn' }))
    expect(queue()).toHaveAttribute('data-review-blocked', '')
  })

  it('is left out for a type that cannot be redacted', () => {
    renderTab({ caps: typeCapsOf('video/mp4'), doc: { mime_type: 'video/mp4' } })
    expect(screen.queryByRole('button', { name: 'Open redaction' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Redaction' })).not.toBeInTheDocument()
  })
})

describe('<ComplianceTab> findings', () => {
  it('hosts the compliance scan under its own heading', () => {
    renderTab()
    expect(screen.getByRole('heading', { level: 2, name: 'Findings' })).toBeInTheDocument()
    expect(screen.getByTestId('stub-findings')).toHaveAttribute('data-document-id', 'd1')
  })

  it('lets managers start a scan and nobody else (the endpoint refuses the rest)', () => {
    for (const [role, allowed] of [['owner', 'true'], ['admin', 'true'], ['compliance_officer', 'true'], ['member', 'false']] as const) {
      const r = renderTab({ role })
      expect(screen.getByTestId('stub-findings')).toHaveAttribute('data-can-rescan', allowed)
      r.unmount()
    }
  })
})

// The old route gated these controls by role alone: a hold or a read-only document changes nothing
// here (spec section 13 adds no gate), so a hold does not lock the exemption, the record controls,
// the scan or the way into redaction. Task 13 owns the hold on Apply (PF-20).
describe('<ComplianceTab> on a document under hold or without edit rights', () => {
  it.each([
    ['under legal hold', { lifecycle_state: 'legal_hold' }],
    ['read-only (can_edit false)', { permissions: { can_edit: false } }],
  ])('leaves every control as on a writable document: %s', async (_name, doc) => {
    const user = userEvent.setup()
    const { requestMode } = renderTab({ role: 'admin', doc: { ...doc, sha256_hash: SUM } })

    expect(screen.getByTestId('stub-retention')).toHaveAttribute('data-can-manage', 'true')
    expect(screen.getByTestId('stub-record')).toHaveAttribute('data-can-manage', 'true')
    expect(screen.getByTestId('stub-findings')).toHaveAttribute('data-can-rescan', 'true')
    const open = screen.getByRole('button', { name: 'Open redaction' })
    expect(open).toBeEnabled()
    await user.click(open)
    expect(requestMode).toHaveBeenCalledWith('redact')
    expect(screen.getByRole('button', { name: 'Copy checksum' })).toBeEnabled()
  })

  it('keeps the review queue as it is in Redaction mode', () => {
    renderTab({ role: 'admin', state: { mode: 'redact' }, doc: { lifecycle_state: 'legal_hold', permissions: { can_edit: false } } })
    expect(screen.getByTestId('stub-redaction-queue')).toHaveAttribute('data-admin', 'true')
  })
})

describe('<ComplianceTab> in Arabic', () => {
  it('speaks Arabic: the headings, the copies row and the redaction button', async () => {
    await i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    renderTab({ wm: { status: 'ready', pageCount: 3 }, dir: 'rtl' })

    expect(screen.getByRole('heading', { level: 2, name: 'السجلات والسلامة' })).toBeInTheDocument()
    expect(screen.getByText('الأصلية وبعلامة مائية')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'فتح التنقيح' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'النتائج' })).toBeInTheDocument()
    expect(await screen.findByText('v2 · Signed')).toBeInTheDocument()
    expect(screen.queryByText('Original and watermarked')).not.toBeInTheDocument()
  })
})

describe('<ComplianceTab> accessibility', () => {
  it('has no axe violations in light, dark and RTL, in Preview and in Redaction mode', async () => {
    await i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    for (const redact of [false, true]) {
      for (const mode of AXE_MODES) {
        if (mode === 'rtl') await i18n.changeLanguage('ar')
        const r = renderInViewer(inMode(withBurn(<ComplianceTab />), mode), {
          role: 'admin',
          dir: mode === 'rtl' ? 'rtl' : 'ltr',
          state: { mode: redact ? 'redact' : 'preview' },
          doc: { current_version_id: 'v2', sha256_hash: SUM },
          wm: { status: 'ready', pageCount: 3 },
        })
        await waitFor(() => expect(getVersions).toHaveBeenCalled())
        await expectNoAxeViolations(r.container)
        r.unmount()
        await i18n.changeLanguage('en')
      }
    }
  })
})
