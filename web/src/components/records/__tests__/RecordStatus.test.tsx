import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactElement } from 'react'
import i18n from 'i18next'
import { toast } from 'sonner'

import arDocuments from '../../../../public/locales/ar/documents.json'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const getRecordForDocument = vi.fn()
const setVital = vi.fn()
const freezeRecord = vi.fn()
const unfreezeRecord = vi.fn()
vi.mock('@/api/records', () => ({
  getRecordForDocument: (...a: unknown[]) => getRecordForDocument(...a),
  setVital: (...a: unknown[]) => setVital(...a),
  freezeRecord: (...a: unknown[]) => freezeRecord(...a),
  unfreezeRecord: (...a: unknown[]) => unfreezeRecord(...a),
  listCategories: vi.fn(),
  declareRecord: vi.fn(),
}))

import { RecordStatus } from '../RecordStatus'

const record = {
  id: 'rec1',
  document_id: 'doc1',
  category_id: 'c1',
  disposition_state: 'declared',
  declared_at: '2026-10-01T00:00:00Z',
}

let client: QueryClient
function mount(ui: ReactElement) {
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  getRecordForDocument.mockReset().mockResolvedValue(null)
  setVital.mockReset().mockResolvedValue(undefined)
  freezeRecord.mockReset().mockResolvedValue(undefined)
  unfreezeRecord.mockReset().mockResolvedValue(undefined)
  vi.mocked(toast.error).mockClear()
  vi.mocked(toast.success).mockClear()
})

describe('<RecordStatus>', () => {
  it.each([true, false])('says a document with no record is not one (canManage %s)', async (canManage) => {
    mount(<RecordStatus documentId="doc1" canManage={canManage} />)
    expect(await screen.findByTestId('record-none')).toHaveTextContent('Not declared as a record.')
    expect(screen.queryByTestId('record-status')).not.toBeInTheDocument()
  })

  it('draws nothing while the record loads', () => {
    getRecordForDocument.mockReturnValue(new Promise(() => {}))
    const view = mount(<RecordStatus documentId="doc1" canManage />)
    expect(view.container).toBeEmptyDOMElement()
  })

  it('shows the state, the vital and frozen marks and the cutoff day', async () => {
    getRecordForDocument.mockResolvedValue({ ...record, vital_record: true, frozen: true, cutoff_date: '2027-03-05T00:00:00Z' })
    mount(<RecordStatus documentId="doc1" canManage={false} />)
    const status = await screen.findByTestId('record-status')
    expect(status).toHaveTextContent('Record')
    expect(status).toHaveTextContent('Declared')
    expect(status).toHaveTextContent('Vital')
    expect(status).toHaveTextContent('Frozen')
    expect(status).toHaveTextContent('cutoff Mar 5, 2027')
  })

  it('gives managers the vital and freeze toggles and nobody else', async () => {
    getRecordForDocument.mockResolvedValue(record)
    const view = mount(<RecordStatus documentId="doc1" canManage={false} />)
    await screen.findByTestId('record-status')
    expect(screen.queryByTestId('toggle-vital')).not.toBeInTheDocument()
    expect(screen.queryByTestId('toggle-freeze')).not.toBeInTheDocument()
    view.unmount()

    mount(<RecordStatus documentId="doc1" canManage />)
    expect(await screen.findByRole('button', { name: 'Mark vital' })).toBe(await screen.findByTestId('toggle-vital'))
    expect(screen.getByRole('button', { name: 'Freeze' })).toBe(screen.getByTestId('toggle-freeze'))
  })

  it('has no toggles once the record is disposed or transferred', async () => {
    getRecordForDocument.mockResolvedValue({ ...record, disposition_state: 'disposed' })
    mount(<RecordStatus documentId="doc1" canManage />)
    expect(await screen.findByTestId('record-status')).toHaveTextContent('Disposed')
    expect(screen.queryByTestId('toggle-vital')).not.toBeInTheDocument()
  })

  it('marks the record vital and says so', async () => {
    const user = userEvent.setup()
    getRecordForDocument.mockResolvedValue(record)
    mount(<RecordStatus documentId="doc1" canManage />)
    await user.click(await screen.findByTestId('toggle-vital'))
    await waitFor(() => expect(setVital).toHaveBeenCalledWith('rec1', true, { suppressErrorToast: true }))
    expect(toast.success).toHaveBeenCalledWith('Marked vital')
  })

  it('clears a vital mark, freezes and unfreezes', async () => {
    const user = userEvent.setup()
    getRecordForDocument.mockResolvedValue({ ...record, vital_record: true })
    mount(<RecordStatus documentId="doc1" canManage />)
    await user.click(await screen.findByRole('button', { name: 'Clear vital' }))
    await waitFor(() => expect(setVital).toHaveBeenCalledWith('rec1', false, { suppressErrorToast: true }))
    expect(toast.success).toHaveBeenCalledWith('Vital flag cleared')

    await user.click(screen.getByRole('button', { name: 'Freeze' }))
    await waitFor(() => expect(freezeRecord).toHaveBeenCalledWith('rec1', 'records freeze', { suppressErrorToast: true }))
    expect(toast.success).toHaveBeenCalledWith('Frozen — disposition halted')

    getRecordForDocument.mockResolvedValue({ ...record, vital_record: true, frozen: true })
    await act(async () => { await client.invalidateQueries({ queryKey: ['record', 'doc1'] }) })
    await user.click(await screen.findByRole('button', { name: 'Unfreeze' }))
    await waitFor(() => expect(unfreezeRecord).toHaveBeenCalledWith('rec1', { suppressErrorToast: true }))
    expect(toast.success).toHaveBeenCalledWith('Unfrozen')
  })

  it('raises one toast when a toggle is refused: the server\'s words, with the client\'s own switched off', async () => {
    const user = userEvent.setup()
    getRecordForDocument.mockResolvedValue(record)
    setVital.mockRejectedValue({ response: { data: { error: 'Record is under disposition review' } } })
    mount(<RecordStatus documentId="doc1" canManage />)
    await user.click(await screen.findByTestId('toggle-vital'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith('Record is under disposition review')
    expect(setVital).toHaveBeenCalledWith('rec1', true, { suppressErrorToast: true })
    expect(toast.success).not.toHaveBeenCalled()
  })

  // B-M4: a held, declared or WORM-locked refusal is said in the user's language (lib/refusals),
  // not as the server's English sentence.
  it.each([
    ['LEGAL_HOLD', 'This document is under legal hold.'],
    ['WORM_LOCKED', 'This document is WORM-locked until its retention date.'],
  ])('says a %s refusal of a toggle in the user’s words, once', async (type, said) => {
    const user = userEvent.setup()
    getRecordForDocument.mockResolvedValue(record)
    freezeRecord.mockRejectedValue({ response: { status: 423, data: { type, message: 'refused' } } })
    mount(<RecordStatus documentId="doc1" canManage />)
    await user.click(await screen.findByTestId('toggle-freeze'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith(said)
  })

  it('falls back to its own words when the freeze is refused with no reason', async () => {
    const user = userEvent.setup()
    getRecordForDocument.mockResolvedValue(record)
    freezeRecord.mockRejectedValue(new Error('boom'))
    mount(<RecordStatus documentId="doc1" canManage />)
    await user.click(await screen.findByTestId('toggle-freeze'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith('Could not change the freeze state')
  })

  it('says the record could not be loaded instead of "Not declared", and retries', async () => {
    const user = userEvent.setup()
    getRecordForDocument.mockRejectedValueOnce(new Error('boom'))
    mount(<RecordStatus documentId="doc1" canManage />)
    const failed = await screen.findByTestId('record-error')
    expect(failed).toHaveTextContent('Could not load the record status.')
    expect(screen.queryByTestId('record-none')).not.toBeInTheDocument()

    getRecordForDocument.mockResolvedValue(record)
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByTestId('record-status')).toBeInTheDocument()
    expect(screen.queryByTestId('record-error')).not.toBeInTheDocument()
  })

  it('shares one fetch between its readers', async () => {
    getRecordForDocument.mockResolvedValue(record)
    mount(<><RecordStatus documentId="doc1" canManage /><RecordStatus documentId="doc1" canManage={false} /></>)
    expect(await screen.findAllByTestId('record-status')).toHaveLength(2)
    expect(getRecordForDocument).toHaveBeenCalledTimes(1)
  })

  it.each(AXE_MODES)('has no axe violations for a managed, frozen, vital record, in %s', async (mode) => {
    getRecordForDocument.mockResolvedValue({ ...record, vital_record: true, frozen: true, cutoff_date: '2027-03-05T00:00:00Z' })
    const view = mount(inMode(<RecordStatus documentId="doc1" canManage />, mode))
    await screen.findByTestId('record-status')
    await expectNoAxeViolations(view.container)
  })
})

describe('<RecordStatus> under Arabic', () => {
  beforeEach(async () => {
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
  })
  afterEach(async () => {
    await act(async () => { await i18n.changeLanguage('en') })
  })

  it('names the state, the marks and the toggles in Arabic', async () => {
    getRecordForDocument.mockResolvedValue({ ...record, vital_record: true })
    mount(<RecordStatus documentId="doc1" canManage />)
    const status = await screen.findByTestId('record-status')
    expect(status).toHaveTextContent('سجل')
    expect(status).toHaveTextContent('معلن')
    expect(status).toHaveTextContent('حيوي')
    expect(screen.getByRole('button', { name: 'تجميد' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'إلغاء الحيوية' })).toBeInTheDocument()
  })

  it('says a document is not a record in Arabic', async () => {
    mount(<RecordStatus documentId="doc1" canManage={false} />)
    expect(await screen.findByTestId('record-none')).toHaveTextContent('لم يُعلَن كسجل.')
  })
})
