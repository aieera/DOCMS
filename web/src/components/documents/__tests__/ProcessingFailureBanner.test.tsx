// The processing-failure banner (ADR 0115) in the viewer's banner zone (final review C-I-5): every
// string from the catalogue, in English and Arabic, and one toast per failed Retry (the client's own
// toast is kept out: `reprocessDocument` is called with `suppressErrorToast`).
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() }) }))

import { toast } from 'sonner'
import arCommon from '../../../../public/locales/ar/common.json'
import arDocuments from '../../../../public/locales/ar/documents.json'
import { server } from '@/test/mocks/server'
import { renderWithProviders } from '@/test/renderWithProviders'

import { ProcessingFailureBanner } from '../ProcessingFailureBanner'

const API = '*/api/v1'

function serve(status: 'failed' | 'partial', stages: unknown[]) {
  server.use(
    http.get(`${API}/documents/d1/processing`, () => HttpResponse.json({ status, stages })),
    http.all(`${API}/*`, () => new HttpResponse(null, { status: 404 })),
  )
}

const OCR_TIMEOUT = { stage: 'ocr', status: 'failed', attempts: 2, failure_reason: 'timeout' }
const NER_POLICY = { stage: 'ner', status: 'failed', attempts: 1, failure_reason: 'policy_denied' }

beforeEach(() => {
  vi.mocked(toast.error).mockClear()
  vi.mocked(toast.success).mockClear()
})

afterEach(async () => {
  if (i18n.language !== 'en') await i18n.changeLanguage('en')
})

describe('<ProcessingFailureBanner>', () => {
  it('names each failed stage and its reason in words', async () => {
    serve('partial', [OCR_TIMEOUT, NER_POLICY, { stage: 'embed', status: 'completed', attempts: 1 }])
    renderWithProviders(<ProcessingFailureBanner documentId="d1" canRetry />)
    expect(await screen.findByText('Some processing steps failed')).toBeInTheDocument()
    expect(screen.getByText('Text recognition (OCR)')).toBeInTheDocument()
    expect(screen.getByText(/Processing took too long and timed out\./)).toBeInTheDocument()
    expect(screen.getByText('Entity extraction')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })

  it('says the pipeline did not complete when no stage is named, and an unknown stage by its name', async () => {
    serve('failed', [])
    const r = renderWithProviders(<ProcessingFailureBanner documentId="d1" canRetry={false} />)
    expect(await screen.findByText('Processing failed')).toBeInTheDocument()
    expect(screen.getByText('The processing pipeline did not complete.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
    r.unmount()

    serve('failed', [{ stage: 'shiny_new_step', status: 'failed', attempts: 1, failure_reason: 'mystery' }])
    renderWithProviders(<ProcessingFailureBanner documentId="d1" canRetry={false} />)
    expect(await screen.findByText('shiny new step')).toBeInTheDocument()
    expect(screen.getByText(/Processing failed for an unknown reason\./)).toBeInTheDocument()
  })

  it('reads in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    serve('partial', [OCR_TIMEOUT])
    renderWithProviders(<ProcessingFailureBanner documentId="d1" canRetry />)
    expect(await screen.findByText(arDocuments.viewer.processing.partial_title)).toBeInTheDocument()
    expect(screen.getByText(arDocuments.viewer.processing.stage.ocr)).toBeInTheDocument()
    expect(screen.getByText(new RegExp(arDocuments.viewer.processing.reason.timeout))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: arCommon.actions.retry })).toBeInTheDocument()
  })

  it('says a Retry started', async () => {
    const user = userEvent.setup()
    serve('failed', [OCR_TIMEOUT])
    server.use(http.post(`${API}/documents/d1/reprocess`, () => HttpResponse.json({})))
    renderWithProviders(<ProcessingFailureBanner documentId="d1" canRetry />)
    await user.click(await screen.findByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Reprocessing started', expect.anything()))
  })

  it.each([
    ['the server says why', { error: 'Reprocess is rate limited' }, 'Reprocess is rate limited'],
    ['the server says nothing', {}, 'Could not start reprocessing'],
  ])('reports a failed Retry in one toast when %s', async (_name, body, text) => {
    const user = userEvent.setup()
    serve('failed', [OCR_TIMEOUT])
    server.use(http.post(`${API}/documents/d1/reprocess`, () => HttpResponse.json(body, { status: 503 })))
    const { client } = renderWithProviders(<ProcessingFailureBanner documentId="d1" canRetry />)
    await user.click(await screen.findByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    // Both toasts would have been raised by the time the mutation settles.
    await waitFor(() => expect(client.isMutating()).toBe(0))
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(vi.mocked(toast.error).mock.calls[0][0]).toBe(text)
  })
})
