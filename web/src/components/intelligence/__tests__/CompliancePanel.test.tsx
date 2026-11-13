// The compliance findings (Task 11 restyle): the scan summary, one compact row per finding that opens
// to its sample and review actions, and the first run of the scan. The API is mocked.
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/compliance-pii', () => ({
  getDocumentCompliance: vi.fn(),
  reviewComplianceFinding: vi.fn(),
  rescanDocument: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))

import {
  getDocumentCompliance,
  rescanDocument,
  reviewComplianceFinding,
  type ComplianceFinding,
} from '@/api/compliance-pii'
import { CompliancePanel } from '@/components/intelligence/CompliancePanel'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { renderWithProviders } from '@/test/renderWithProviders'
import arCommon from '../../../../public/locales/ar/common.json'
import arDocuments from '../../../../public/locales/ar/documents.json'

const finding = (over: Partial<ComplianceFinding> = {}): ComplianceFinding => ({
  id: 'f1',
  document_id: 'doc-1',
  version_id: 'ver-1',
  entity_type: 'EMAIL_ADDRESS',
  entity_category: 'pii',
  occurrence_count: 12,
  page_numbers: [1, 3],
  confidence: 0.9,
  risk_level: 'high',
  sample_context: 'write to ****@example.com',
  detection_source: 'pattern',
  remediation_status: 'open',
  created_at: '2026-01-05T09:00:00Z',
  ...over,
})

function scan(findings: ComplianceFinding[] = [finding()]) {
  vi.mocked(getDocumentCompliance).mockResolvedValue({
    summary: {
      overall_risk: 'high',
      pii_count: 12,
      phi_count: 0,
      critical_count: 0,
      high_count: 1,
      medium_count: 0,
      low_count: 0,
      entity_types_found: ['EMAIL_ADDRESS'],
      needs_review: true,
      auto_held: false,
      scanned_at: '2026-01-05T09:00:00Z',
    },
    findings,
  })
}

const QUIET = { suppressErrorToast: true }
const renderPanel = (canRescan = true) => renderWithProviders(<CompliancePanel documentId="doc-1" canRescan={canRescan} />)

beforeEach(() => {
  vi.mocked(getDocumentCompliance).mockReset()
  vi.mocked(reviewComplianceFinding).mockReset()
  vi.mocked(reviewComplianceFinding).mockResolvedValue({} as never)
  vi.mocked(rescanDocument).mockReset()
  vi.mocked(rescanDocument).mockResolvedValue(undefined)
  scan()
})

afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('<CompliancePanel> summary', () => {
  it('shows the risk, when it was scanned and the four counts', async () => {
    renderPanel()
    expect(await screen.findByTestId('compliance-risk')).toHaveTextContent('High risk')
    expect(screen.getByText(/^Scanned /)).toBeInTheDocument()
    for (const [label, value] of [['PII', '12'], ['PHI', '0'], ['Open critical', '0'], ['Open high', '1']]) {
      expect(screen.getByText(label).parentElement).toHaveTextContent(value)
    }
  })

  it('says there are no findings', async () => {
    scan([])
    renderPanel()
    expect(await screen.findByText('No findings.')).toBeInTheDocument()
  })

  it('offers the first scan when there is none yet', async () => {
    vi.mocked(getDocumentCompliance).mockResolvedValue({ findings: [] })
    const user = userEvent.setup()
    renderPanel()
    expect(await screen.findByText('No compliance scan yet for this document.')).toBeInTheDocument()
    await user.click(screen.getByTestId('compliance-run-scan'))
    await waitFor(() => expect(rescanDocument).toHaveBeenCalledWith('doc-1', QUIET))
  })

  it('rescans on request', async () => {
    const user = userEvent.setup()
    renderPanel()
    await user.click(await screen.findByRole('button', { name: 'Rescan' }))
    await waitFor(() => expect(rescanDocument).toHaveBeenCalledWith('doc-1', QUIET))
  })

  it('offers neither Run scan nor Rescan to someone who may not start a scan (the endpoint refuses them)', async () => {
    const first = renderPanel(false)
    expect(await screen.findByTestId('compliance-risk')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Rescan' })).not.toBeInTheDocument()
    // The findings stay readable and reviewable.
    expect(screen.getByText('EMAIL_ADDRESS')).toBeInTheDocument()
    first.unmount()

    vi.mocked(getDocumentCompliance).mockResolvedValue({ findings: [] })
    renderPanel(false)
    expect(await screen.findByText('No compliance scan yet for this document.')).toBeInTheDocument()
    expect(screen.queryByTestId('compliance-run-scan')).not.toBeInTheDocument()
  })
})

describe('<CompliancePanel> findings', () => {
  it('lists a finding with its type, count, status, source and pages, left to right', async () => {
    renderPanel()
    const type = await screen.findByText('EMAIL_ADDRESS')
    expect(type).toHaveAttribute('dir', 'ltr')
    const row = type.closest('li') as HTMLElement
    expect(within(row).getByText('12')).toBeInTheDocument()
    expect(within(row).getByText('Open')).toBeInTheDocument()
    expect(within(row).getByText('Pattern')).toBeInTheDocument()
    expect(within(row).getByText('pp. 1, 3')).toBeInTheDocument()
  })

  it('opens a finding to its redacted sample and the review actions, and reviews it', async () => {
    const user = userEvent.setup()
    renderPanel()
    const toggle = await screen.findByRole('button', { name: 'Expand' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await user.click(toggle)

    expect(screen.getByText('Sample (value redacted)')).toBeInTheDocument()
    expect(screen.getByText('write to ****@example.com')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Mark remediated' }))
    expect(reviewComplianceFinding).toHaveBeenCalledWith('doc-1', 'f1', 'remediated', undefined, QUIET)
    expect(screen.getByRole('button', { name: 'Collapse' })).toHaveAttribute('aria-expanded', 'true')
  })

  // QA 2026-11-07: "+971…" read "…971+" inside an Arabic sentence.
  it('holds a phone number in an Arabic sample left to right', async () => {
    scan([finding({ sample_context: 'للتواصل على +971 55 808 6462 فقط' })])
    const user = userEvent.setup()
    renderPanel()
    await user.click(await screen.findByRole('button', { name: 'Expand' }))
    const sample = screen.getByText(/للتواصل على/)
    expect(sample.querySelector('bdi[dir="ltr"]')?.textContent).toBe('+971 55 808 6462')
  })

  // B-M4: a review refused because the document is held is said in the user's language, once.
  it('says a held refusal of a review in the user’s words, once', async () => {
    const { toast } = await import('sonner')
    vi.mocked(toast.error).mockClear()
    vi.mocked(reviewComplianceFinding).mockRejectedValue({ response: { status: 423, data: { type: 'LEGAL_HOLD', message: 'document is under legal hold' } } })
    const user = userEvent.setup()
    renderPanel()
    await user.click(await screen.findByRole('button', { name: 'Expand' }))
    await user.click(screen.getByRole('button', { name: 'Mark remediated' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith('This document is under legal hold.')
  })

  it('offers Reopen on a finding that was already reviewed', async () => {
    scan([finding({ remediation_status: 'false_positive' })])
    const user = userEvent.setup()
    renderPanel()
    await user.click(await screen.findByRole('button', { name: 'Expand' }))
    expect(screen.queryByRole('button', { name: 'Acknowledge' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Reopen' }))
    expect(reviewComplianceFinding).toHaveBeenCalledWith('doc-1', 'f1', 'open', undefined, QUIET)
  })
})

describe('<CompliancePanel> in Arabic and accessibility', () => {
  it('speaks Arabic', async () => {
    await i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    renderPanel()
    expect(await screen.findByTestId('compliance-risk')).toHaveTextContent('خطورة عالية')
    expect(screen.getByRole('button', { name: 'إعادة الفحص' })).toBeInTheDocument()
    expect(screen.getByText('مفتوحة')).toBeInTheDocument()
    expect(screen.queryByText('Rescan')).not.toBeInTheDocument()
  })

  it('has no axe violations in light, dark and RTL, collapsed and open', async () => {
    await i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    const user = userEvent.setup()
    for (const mode of AXE_MODES) {
      if (mode === 'rtl') await i18n.changeLanguage('ar')
      const r = renderWithProviders(inMode(<CompliancePanel documentId="doc-1" canRescan />, mode))
      await screen.findByTestId('compliance-panel')
      await expectNoAxeViolations(r.container)
      await user.click(screen.getAllByRole('button').find((b) => b.hasAttribute('aria-expanded')) as HTMLElement)
      await expectNoAxeViolations(r.container)
      r.unmount()
      await i18n.changeLanguage('en')
    }
  })
})
