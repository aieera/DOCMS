// The co-authoring entry of the Office card (final review A-M7): one toast when a session cannot be
// started, and every word from the catalogue, Arabic included. The session request goes through the
// real client to a mocked server, so the client's own toast would show here.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { http, HttpResponse } from 'msw'
import { toast } from 'sonner'

import { server } from '@/test/mocks/server'
import arCommon from '../../../../public/locales/ar/common.json'
import arDocuments from '../../../../public/locales/ar/documents.json'

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), message: vi.fn(), info: vi.fn(), warning: vi.fn() }),
}))
vi.mock('@/lib/download', () => ({ saveVersionFile: vi.fn() }))

import { probeEditorReachable } from '@/api/coauth'
import { CoauthorEditor } from '../CoauthorEditor'

vi.mock('@/api/coauth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/coauth')>()),
  probeEditorReachable: vi.fn(async () => true),
}))

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const SESSION = {
  provider: 'collabora',
  mode: 'view',
  iframe_url: 'https://office.example.com/browser/cool.html?WOPISrc=x',
  editor_health_url: 'https://office.example.com/hosting/discovery',
  access_token: 't',
  access_token_ttl: 3_600_000,
}
let start: { status: number; body: Record<string, unknown> }

beforeEach(() => {
  start = { status: 200, body: SESSION }
  server.use(
    http.post('*/api/v1/documents/:id/versions/:vid/coauth/start', () => HttpResponse.json(start.body, { status: start.status })),
  )
  vi.mocked(probeEditorReachable).mockResolvedValue(true)
  vi.mocked(toast.error).mockClear()
  vi.mocked(toast).mockClear()
})

afterEach(async () => {
  await i18n.changeLanguage('en')
})

function editor(canEdit = true) {
  return render(<CoauthorEditor documentId="d1" versionId="v1" mimeType={DOCX} fileName="Report.docx" canEdit={canEdit} />)
}

describe('CoauthorEditor', () => {
  it('says once that the session could not be started', async () => {
    start = { status: 403, body: { error: 'no editing here' } }
    const user = userEvent.setup()
    editor()
    await user.click(screen.getByTestId('edit-in-browser'))
    // The editor reports in its catch, after the client's interceptor has run: once its toast is
    // there, the count is final.
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('No editing here'))
    expect(toast.error).toHaveBeenCalledTimes(1)
  })

  it('falls back to its own words when the server gives no reason', async () => {
    start = { status: 500, body: {} }
    const user = userEvent.setup()
    editor()
    await user.click(screen.getByTestId('edit-in-browser'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Couldn't start the editor session"))
    expect(toast.error).toHaveBeenCalledTimes(1)
  })

  it('says co-authoring is off when the administrator turned it off', async () => {
    start = { status: 200, body: { ...SESSION, provider: 'disabled' } }
    const user = userEvent.setup()
    editor()
    await user.click(screen.getByTestId('edit-in-browser'))
    await waitFor(() => expect(toast).toHaveBeenCalledWith('Co-authoring is disabled by your administrator.', expect.anything()))
    expect(screen.queryByTestId('coauth-modal')).toBeNull()
  })

  it('reads in Arabic: the button, the unreachable notice and the editor frame', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    const user = userEvent.setup()
    const view = editor(false)
    expect(screen.getByTestId('edit-in-browser')).toHaveTextContent('فتح في المحرر')

    vi.mocked(probeEditorReachable).mockResolvedValue(false)
    await user.click(screen.getByTestId('edit-in-browser'))
    const fallback = await screen.findByTestId('coauth-fallback')
    expect(fallback).toHaveTextContent('لا يمكن الوصول إلى محرر المتصفح من شبكتك.')
    expect(within(fallback).getByRole('button', { name: 'فتح في تطبيق سطح المكتب' })).toBeInTheDocument()
    expect(within(fallback).getByRole('button', { name: 'إغلاق التنبيه' })).toBeInTheDocument()
    view.unmount()

    vi.mocked(probeEditorReachable).mockResolvedValue(true)
    editor(false)
    await user.click(screen.getByTestId('edit-in-browser'))
    const modal = await screen.findByTestId('coauth-modal')
    expect(within(modal).getByRole('button', { name: 'إغلاق المحرر' })).toBeInTheDocument()
    expect(modal).toHaveTextContent('للقراءة فقط')
    expect(screen.getByTestId('coauth-iframe').getAttribute('title')).toContain('Report.docx')
    expect(screen.getByTestId('coauth-iframe').getAttribute('title')).toContain('تحرير')
  })
})
