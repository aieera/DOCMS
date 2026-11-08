import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

import { RetentionExemptToggle } from '../RetentionExemptToggle'
import type { Document } from '@/types/api'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'
import arDocuments from '../../../../public/locales/ar/documents.json'

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}))

const setRetentionExemptMock = vi.fn()
vi.mock('@/api/documents', () => ({
  setRetentionExempt: (id: string, exempt: boolean, reason?: string, opts?: unknown) =>
    setRetentionExemptMock(id, exempt, reason, opts),
}))

vi.mock('@/api/client', () => ({
  readErrorMessage: (e: unknown) => {
    const d = (e as { response?: { data?: { error?: string } } })?.response?.data
    return d?.error ?? null
  },
}))

const baseDoc: Document = {
  id: 'doc-1',
  tenant_id: 't',
  workspace_id: 'ws',
  title: 'Acme MSA 2026',
  lifecycle_state: 'active',
  mime_type: 'application/pdf',
  total_size_bytes: 1024,
  version_count: 1,
  tags: [],
  created_by: 'u',
  created_by_name: 'A',
  created_at: '2026-05-22T00:00:00Z',
  has_thumbnail: false,
}

function wrap(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

beforeEach(() => {
  setRetentionExemptMock.mockReset()
})

afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('<RetentionExemptToggle>', () => {
  it('renders nothing for non-admin viewers when the doc is NOT exempt', () => {
    const { container } = render(wrap(
      <RetentionExemptToggle doc={baseDoc} canManage={false} />,
    ))
    expect(container).toBeEmptyDOMElement()
  })

  it('shows the read-only exempt badge for non-admins when the doc IS exempt', () => {
    render(wrap(
      <RetentionExemptToggle
        doc={{ ...baseDoc, retention_exempt: true, retention_exempt_reason: 'Litigation anchor' }}
        canManage={false}
      />,
    ))
    expect(screen.getByTestId('retention-exempt-badge')).toBeInTheDocument()
    expect(screen.getByText(/litigation anchor/i)).toBeInTheDocument()
    // No "Set" or "Clear" buttons surfaced.
    expect(screen.queryByTestId('retention-exempt-set')).not.toBeInTheDocument()
    expect(screen.queryByTestId('retention-exempt-clear')).not.toBeInTheDocument()
  })

  it('requires a reason before posting exempt=true', async () => {
    const user = userEvent.setup()
    setRetentionExemptMock.mockResolvedValue(undefined)
    render(wrap(<RetentionExemptToggle doc={baseDoc} canManage />))

    await user.click(screen.getByTestId('retention-exempt-set'))
    // Dialog opens with submit disabled while reason is empty.
    const submit = await screen.findByTestId('retention-exempt-submit')
    expect(submit).toBeDisabled()

    const reason = screen.getByTestId('retention-exempt-reason') as HTMLTextAreaElement
    fireEvent.change(reason, { target: { value: 'Pending IRS audit, keep through 2027.' } })
    expect(submit).not.toBeDisabled()
    fireEvent.click(submit)

    await waitFor(() => expect(setRetentionExemptMock).toHaveBeenCalledTimes(1))
    expect(setRetentionExemptMock).toHaveBeenCalledWith(
      'doc-1',
      true,
      'Pending IRS audit, keep through 2027.',
      { suppressErrorToast: true },
    )
  })

  // B-M4: a refusal because the document is held, a record or WORM-locked is said in the user's
  // language (lib/refusals), once; anything else keeps the server's reason.
  it.each([
    [{ status: 423, data: { type: 'RECORD_DECLARED', message: 'document is a declared record; immutable until disposition' } }, "This document is a declared record. It can't change until its disposition."],
    [{ status: 403, data: { error: 'Only compliance officers may do that' } }, 'Only compliance officers may do that'],
  ])('reports a refused exemption once, in the user’s words (%#)', async (response, said) => {
    const { toast } = await import('sonner')
    vi.mocked(toast.error).mockClear()
    setRetentionExemptMock.mockRejectedValue({ response })
    render(wrap(<RetentionExemptToggle doc={baseDoc} canManage />))
    fireEvent.click(screen.getByTestId('retention-exempt-set'))
    fireEvent.change(screen.getByTestId('retention-exempt-reason'), { target: { value: 'Audit' } })
    fireEvent.click(screen.getByTestId('retention-exempt-submit'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith(said)
  })

  it('clearing exemption goes through a confirm dialog and posts exempt=false', async () => {
    const user = userEvent.setup()
    setRetentionExemptMock.mockResolvedValue(undefined)
    render(wrap(
      <RetentionExemptToggle
        doc={{ ...baseDoc, retention_exempt: true, retention_exempt_reason: 'old reason' }}
        canManage
      />,
    ))
    await user.click(screen.getByTestId('retention-exempt-clear'))
    const alert = await screen.findByRole('alertdialog')
    fireEvent.click(within(alert).getByRole('button', { name: /clear exemption/i }))
    await waitFor(() =>
      expect(setRetentionExemptMock).toHaveBeenCalledWith('doc-1', false, '', { suppressErrorToast: true }),
    )
  })

  it('titles itself and says "Not set" with the sentence and the button for a manager', () => {
    render(wrap(<RetentionExemptToggle doc={baseDoc} canManage />))
    expect(screen.getByRole('heading', { level: 2, name: 'Retention exemption' })).toBeInTheDocument()
    expect(screen.getByTestId('retention-not-set-badge')).toHaveTextContent('Not set')
    expect(screen.queryByTestId('retention-exempt-badge')).not.toBeInTheDocument()
    expect(screen.getByText(/A business waiver that keeps this document out of the retention sweep/)).toBeInTheDocument()
    expect(screen.getByTestId('retention-exempt-set')).toHaveTextContent('Set exemption…')
  })

  it('says "Exempt" with its own sentence once set, and offers to clear it', () => {
    render(wrap(<RetentionExemptToggle doc={{ ...baseDoc, retention_exempt: true }} canManage />))
    expect(screen.getByTestId('retention-exempt-badge')).toHaveTextContent('Exempt')
    expect(screen.queryByTestId('retention-not-set-badge')).not.toBeInTheDocument()
    expect(screen.getByText(/excluded from the retention sweep until exemption is cleared/)).toBeInTheDocument()
    expect(screen.queryByTestId('retention-exempt-set')).not.toBeInTheDocument()
  })

  it('follows the page direction while the reason is empty and the text direction once typed in (PF-22)', async () => {
    const user = userEvent.setup()
    render(wrap(<RetentionExemptToggle doc={baseDoc} canManage />))
    await user.click(screen.getByTestId('retention-exempt-set'))
    const reason = await screen.findByTestId('retention-exempt-reason')
    expect(reason).not.toHaveAttribute('dir')
    fireEvent.change(reason, { target: { value: 'حفظ حتى انتهاء التدقيق' } })
    expect(reason).toHaveAttribute('dir', 'auto')
    // The label names the field.
    expect(screen.getByLabelText('Business reason')).toBe(reason)
  })

  it('speaks Arabic', async () => {
    await i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    render(wrap(<RetentionExemptToggle doc={baseDoc} canManage />))
    expect(screen.getByRole('heading', { level: 2, name: 'استثناء الاحتفاظ' })).toBeInTheDocument()
    expect(screen.getByTestId('retention-not-set-badge')).toHaveTextContent('غير معيّن')
    expect(screen.getByTestId('retention-exempt-set')).toHaveTextContent('تعيين الاستثناء…')
  })

  it('has no axe violations in light, dark and RTL, not set and exempt', async () => {
    await i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    for (const exempt of [false, true]) {
      for (const mode of AXE_MODES) {
        if (mode === 'rtl') await i18n.changeLanguage('ar')
        const r = render(
          wrap(inMode(<RetentionExemptToggle doc={{ ...baseDoc, retention_exempt: exempt, retention_exempt_reason: exempt ? 'Audit' : undefined }} canManage />, mode)),
        )
        await expectNoAxeViolations(r.container)
        r.unmount()
        await i18n.changeLanguage('en')
      }
    }
  })
})
