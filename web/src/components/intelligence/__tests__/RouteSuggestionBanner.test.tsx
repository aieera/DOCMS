// The suggested-location banner in the viewer's banner zone (final review C-I-5): every string from
// the catalogue, in English and Arabic, and one toast per failed Move or Dismiss (the client's own
// toast is kept out: both calls go with `suppressErrorToast`).
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() }) }))

import { toast } from 'sonner'
import arCommon from '../../../../public/locales/ar/common.json'
import arDocuments from '../../../../public/locales/ar/documents.json'
import { isolate } from '@/lib/bidi'
import { server } from '@/test/mocks/server'
import { renderWithProviders } from '@/test/renderWithProviders'

import { RouteSuggestionBanner } from '../RouteSuggestionBanner'

const API = '*/api/v1'

const suggestion = (id: string, folder_path: string, match_source: string, confidence: number) => ({
  id,
  document_id: 'd1',
  suggested_folder_id: `f-${id}`,
  folder_path,
  match_source,
  match_detail: {},
  confidence,
  status: 'pending',
  created_at: '2026-10-01T09:00:00Z',
})

function serve() {
  server.use(
    http.get(`${API}/documents/d1/route-suggestions`, () =>
      HttpResponse.json({
        suggestions: [
          suggestion('s1', '/Contracts/2026', 'rule', 0.92),
          suggestion('s2', '/Contracts/Archive', 'history', 0.71),
          suggestion('s3', '/Legal', 'similarity', 0.55),
        ],
      }),
    ),
    http.all(`${API}/*`, () => new HttpResponse(null, { status: 404 })),
  )
}

beforeEach(() => {
  vi.mocked(toast.error).mockClear()
  vi.mocked(toast.success).mockClear()
})

afterEach(async () => {
  if (i18n.language !== 'en') await i18n.changeLanguage('en')
})

describe('<RouteSuggestionBanner>', () => {
  it('says where it suggests, how sure and why, and offers the others', async () => {
    const user = userEvent.setup()
    serve()
    renderWithProviders(<RouteSuggestionBanner documentId="d1" />)
    expect(await screen.findByText('Suggested location:')).toBeInTheDocument()
    expect(screen.getByText('/Contracts/2026')).toBeInTheDocument()
    expect(screen.getByText('92%')).toBeInTheDocument()
    expect(screen.getByText('via rule')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Move here' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Dismiss suggestion' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'See 2 more suggestions' }))
    const others = screen.getByRole('list')
    expect(within(others).getByText('pattern')).toBeInTheDocument()
    expect(within(others).getByText('similar documents')).toBeInTheDocument()
    expect(within(others).getByRole('button', { name: `Dismiss ${isolate('/Legal')}` })).toBeInTheDocument()
  })

  it('reads in Arabic, with the Arabic plural', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    serve()
    renderWithProviders(<RouteSuggestionBanner documentId="d1" />)
    const route = arDocuments.viewer.route
    expect(await screen.findByText(route.suggested)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: route.move_here })).toBeInTheDocument()
    // Two others: the dual form.
    expect(screen.getByRole('button', { name: route.more_two })).toBeInTheDocument()
  })

  it('says a move happened', async () => {
    const user = userEvent.setup()
    serve()
    server.use(
      http.post(`${API}/documents/d1/route-suggestions/s1/accept`, () =>
        HttpResponse.json({ suggestion: {}, document_id: 'd1', folder_id: 'f-s1', workspace_id: 'ws-1' }),
      ),
    )
    renderWithProviders(<RouteSuggestionBanner documentId="d1" />)
    await user.click(await screen.findByRole('button', { name: 'Move here' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Document moved', expect.anything()))
  })

  it.each([
    ['Move here', 'accept', "Couldn't move the document"],
    ['Dismiss suggestion', 'dismiss', "Couldn't dismiss the suggestion"],
  ])('reports a failed %s in one toast, the server\'s reason first', async (button, action, fallback) => {
    for (const [body, text] of [
      [{ error: 'Folder is locked' }, 'Folder is locked'],
      [{}, fallback],
    ] as const) {
      vi.mocked(toast.error).mockClear()
      const user = userEvent.setup()
      serve()
      server.use(http.post(`${API}/documents/d1/route-suggestions/s1/${action}`, () => HttpResponse.json(body, { status: 500 })))
      const r = renderWithProviders(<RouteSuggestionBanner documentId="d1" />)
      await user.click(await screen.findByRole('button', { name: button }))
      await waitFor(() => expect(toast.error).toHaveBeenCalled())
      await waitFor(() => expect(r.client.isMutating()).toBe(0))
      expect(toast.error).toHaveBeenCalledTimes(1)
      expect(vi.mocked(toast.error).mock.calls[0][0]).toBe(text)
      r.unmount()
    }
  })
})
