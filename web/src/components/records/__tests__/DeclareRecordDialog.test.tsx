import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from 'i18next'
import { toast } from 'sonner'

import arDocuments from '../../../../public/locales/ar/documents.json'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const listCategories = vi.fn()
const declareRecord = vi.fn()
vi.mock('@/api/records', () => ({
  listCategories: (...a: unknown[]) => listCategories(...a),
  declareRecord: (...a: unknown[]) => declareRecord(...a),
  getRecordForDocument: vi.fn(),
  setVital: vi.fn(),
  freezeRecord: vi.fn(),
  unfreezeRecord: vi.fn(),
}))

import { DeclareRecordDialog } from '../DeclareRecordDialog'

const CATEGORIES = [
  { id: 'c1', name: 'Contracts', code: 'C-01', node_type: 'series' },
  { id: 'c2', name: 'HR', node_type: 'category' },
  { id: 'c3', name: 'Invoices', node_type: 'series' },
]

let client: QueryClient
function mount(props: { open?: boolean; onOpenChange?: (o: boolean) => void } = {}) {
  const onOpenChange = props.onOpenChange ?? vi.fn()
  const view = render(
    <QueryClientProvider client={client}>
      <DeclareRecordDialog documentId="doc1" open={props.open ?? true} onOpenChange={onOpenChange} />
    </QueryClientProvider>,
  )
  return { onOpenChange, ...view }
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  listCategories.mockReset().mockResolvedValue(CATEGORIES)
  declareRecord.mockReset()
  vi.mocked(toast.error).mockClear()
  vi.mocked(toast.success).mockClear()
})

describe('<DeclareRecordDialog>', () => {
  it('loads nothing while closed', () => {
    mount({ open: false })
    expect(listCategories).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('says it is loading the series, then offers the series and only the series', async () => {
    mount()
    expect(screen.getByTestId('declare-record-loading')).toBeInTheDocument()
    expect(await screen.findByTestId('declare-record-picker')).toBeInTheDocument()
    const options = screen.getAllByRole('option').map((o) => o.textContent ?? '')
    expect(options).toHaveLength(3)
    expect(options[0]).toBe('Pick a series…')
    expect(options[1]).toMatch(/C-01 — .*Contracts/)
    expect(options[2]).toMatch(/Invoices/)
    expect(screen.queryByRole('option', { name: /HR/ })).not.toBeInTheDocument()
    expect(screen.getByLabelText('Record series')).toBeInTheDocument()
  })

  it('declares in the chosen series, then closes and refreshes the record', async () => {
    const user = userEvent.setup()
    declareRecord.mockResolvedValue({ id: 'rec1' })
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const { onOpenChange } = mount()
    await screen.findByTestId('declare-record-picker')

    expect(screen.getByTestId('declare-confirm')).toBeDisabled()
    await user.selectOptions(screen.getByLabelText('Record series'), 'c3')
    await user.click(screen.getByTestId('declare-confirm'))

    await waitFor(() => expect(declareRecord).toHaveBeenCalledWith('doc1', 'c3', { suppressErrorToast: true }))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(toast.success).toHaveBeenCalledWith('Declared as a record. The document cannot change until disposition.')
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['record', 'doc1'] })
  })

  it('guides the admin to the file plan when no series exists, with nothing to declare', async () => {
    listCategories.mockResolvedValue([{ id: 'c2', name: 'HR', node_type: 'category' }])
    mount()
    const empty = await screen.findByTestId('declare-record-empty')
    expect(empty).toHaveTextContent('No record series configured')
    expect(within(empty).getByRole('link', { name: /Records/ })).toHaveAttribute('href', '/admin/records-retention?tab=records')
    expect(screen.queryByTestId('declare-confirm')).not.toBeInTheDocument()
  })

  it('raises one toast when the declaration is refused, and stays open', async () => {
    const user = userEvent.setup()
    declareRecord.mockRejectedValue({ response: { data: { error: 'Document already has a record' } } })
    const { onOpenChange } = mount()
    await screen.findByTestId('declare-record-picker')
    await user.selectOptions(screen.getByLabelText('Record series'), 'c1')
    await user.click(screen.getByTestId('declare-confirm'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith('Document already has a record')
    // The client's own toast for the same failure is switched off in the request.
    expect(declareRecord).toHaveBeenCalledWith('doc1', 'c1', { suppressErrorToast: true })
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })

  // B-M4: a held refusal is said in the user's language (lib/refusals).
  it('says a legal-hold refusal in the user’s words, once', async () => {
    const user = userEvent.setup()
    declareRecord.mockRejectedValue({ response: { status: 423, data: { type: 'LEGAL_HOLD', message: 'document is under legal hold' } } })
    mount()
    await screen.findByTestId('declare-record-picker')
    await user.selectOptions(screen.getByLabelText('Record series'), 'c1')
    await user.click(screen.getByTestId('declare-confirm'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith('This document is under legal hold.')
  })

  it('falls back to its own words when the server gave no reason', async () => {
    const user = userEvent.setup()
    declareRecord.mockRejectedValue(new Error('boom'))
    mount()
    await screen.findByTestId('declare-record-picker')
    await user.selectOptions(screen.getByLabelText('Record series'), 'c1')
    await user.click(screen.getByTestId('declare-confirm'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not declare the record'))
  })

  it('says the series could not be loaded, not that none is configured, and retries', async () => {
    const user = userEvent.setup()
    listCategories.mockRejectedValueOnce(new Error('boom'))
    mount()
    const failed = await screen.findByTestId('declare-record-error')
    expect(failed).toHaveTextContent('Could not load the record series.')
    expect(screen.queryByTestId('declare-record-empty')).not.toBeInTheDocument()
    expect(screen.queryByTestId('declare-confirm')).not.toBeInTheDocument()

    await user.click(within(failed).getByRole('button', { name: 'Retry' }))
    expect(await screen.findByTestId('declare-record-picker')).toBeInTheDocument()
    expect(screen.queryByTestId('declare-record-error')).not.toBeInTheDocument()
  })

  it('closes on Cancel and declares nothing', async () => {
    const user = userEvent.setup()
    const { onOpenChange } = mount()
    await screen.findByTestId('declare-record-picker')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(declareRecord).not.toHaveBeenCalled()
  })

  it.each(AXE_MODES)('has no axe violations with the picker, in %s', async (mode) => {
    render(inMode(
      <QueryClientProvider client={client}>
        <DeclareRecordDialog documentId="doc1" open onOpenChange={() => {}} />
      </QueryClientProvider>,
      mode,
    ))
    await screen.findByTestId('declare-record-picker')
    await expectNoAxeViolations(screen.getByRole('dialog'))
  })

  it.each(AXE_MODES)('has no axe violations when the series could not be loaded, in %s', async (mode) => {
    listCategories.mockRejectedValue(new Error('boom'))
    render(inMode(
      <QueryClientProvider client={client}>
        <DeclareRecordDialog documentId="doc1" open onOpenChange={() => {}} />
      </QueryClientProvider>,
      mode,
    ))
    await screen.findByTestId('declare-record-error')
    await expectNoAxeViolations(screen.getByRole('dialog'))
  })

  it.each(AXE_MODES)('has no axe violations with no series, in %s', async (mode) => {
    listCategories.mockResolvedValue([])
    render(inMode(
      <QueryClientProvider client={client}>
        <DeclareRecordDialog documentId="doc1" open onOpenChange={() => {}} />
      </QueryClientProvider>,
      mode,
    ))
    await screen.findByTestId('declare-record-empty')
    await expectNoAxeViolations(screen.getByRole('dialog'))
  })
})

describe('<DeclareRecordDialog> under Arabic', () => {
  beforeEach(async () => {
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
  })
  afterEach(async () => {
    await act(async () => { await i18n.changeLanguage('en') })
  })

  it('reads in Arabic, with the file-plan link inside the sentence', async () => {
    listCategories.mockResolvedValue([])
    mount()
    const empty = await screen.findByTestId('declare-record-empty')
    expect(empty).toHaveTextContent('لم تُهيَّأ أي سلسلة سجلات')
    expect(within(empty).getByRole('link')).toHaveTextContent('الإدارة ← السجلات')
    expect(screen.getByRole('dialog')).toHaveAccessibleName('إعلان كسجل')
  })
})
