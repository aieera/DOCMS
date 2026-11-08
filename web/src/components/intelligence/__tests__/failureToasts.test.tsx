// PF-14: one toast per failure. The client's response interceptor toasts a refused request unless
// the call opts out (`suppressErrorToast`), and the panels toast their own failure too, so a panel
// that did not opt out raised two. These tests run the real client against a mocked server and
// count what reaches the toaster: the five failure paths of the Analysis and Compliance tabs
// (Translate and Retry, the translation download, the retention exemption, a finding's review, a
// scan) each raise exactly one, the server's reason when it gave one and the panel's words when not.
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { QueryClient } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
// pdf.js cannot be imported in jsdom (PF-9); the translation viewer is not opened here.
vi.mock('@/components/viewer/document/PreviewPane', () => ({ PreviewPane: () => null }))

import { toast } from 'sonner'
import { RetentionExemptToggle } from '@/components/documents/RetentionExemptToggle'
import { CompliancePanel } from '@/components/intelligence/CompliancePanel'
import { TranslationPanel } from '@/components/intelligence/TranslationPanel'
import { renderWithProviders } from '@/test/renderWithProviders'
import { server } from '@/test/mocks/server'
import type { Document } from '@/types/api'

const API = '*/api/v1'

const TRANSLATION = {
  id: 'tr-1',
  version_id: 'ver-1',
  source_language: 'en',
  target_language: 'ar',
  status: 'completed',
  model_used: 'm',
  word_count: 10,
  tokens_used: 1,
  error_message: '',
  created_at: '2026-08-01T10:00:00Z',
  completed_at: '2026-08-01T10:00:30Z',
}
const FINDING = {
  id: 'f1',
  document_id: 'doc-1',
  version_id: 'ver-1',
  entity_type: 'EMAIL_ADDRESS',
  entity_category: 'pii',
  occurrence_count: 2,
  page_numbers: [1],
  confidence: 0.9,
  risk_level: 'high',
  sample_context: 'x',
  detection_source: 'pattern',
  remediation_status: 'open',
  created_at: '2026-01-05T09:00:00Z',
}
const DOC: Document = {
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

/** The reads every panel makes on mount, answered; the test refuses the one call it is about. */
function serve(translations: unknown[] = [TRANSLATION]) {
  server.use(
    http.get(`${API}/intelligence/language/doc-1`, () => HttpResponse.json({ detected_language: 'en', confidence: 0.98 })),
    http.get(`${API}/intelligence/translations/doc-1`, () => HttpResponse.json({ translations })),
    http.get(`${API}/documents/doc-1/compliance`, () =>
      HttpResponse.json({
        summary: {
          overall_risk: 'high', pii_count: 2, phi_count: 0, critical_count: 0, high_count: 1, medium_count: 0,
          low_count: 0, entity_types_found: [], needs_review: true, auto_held: false, scanned_at: '2026-01-05T09:00:00Z',
        },
        findings: [FINDING],
      }),
    ),
  )
}

// How the server can refuse: with a reason under a status the client toasts for, or with nothing.
const REFUSALS = [
  ['403 with a reason', () => HttpResponse.json({ error: 'Not allowed' }, { status: 403 }), 'Not allowed'],
  ['500 with a reason', () => HttpResponse.json({ error: 'Quota exceeded' }, { status: 500 }), 'Quota exceeded'],
  ['502 with no body', () => new HttpResponse(null, { status: 502 }), null],
] as const

type Refusal = (typeof REFUSALS)[number][1]

/** One refused action: how to set the server up, what to render and what to click. */
interface Path {
  name: string
  refuse(respond: Refusal): void
  /** Renders the panel and acts; returns the panel's query client. */
  run(user: ReturnType<typeof userEvent.setup>): Promise<QueryClient>
  /**
   * The action is over, so every toast it raises has been raised (the client's comes first, the
   * panel's after it). A mutation by default; a plain request says so its own way.
   */
  settled?(client: QueryClient): boolean
  /** What the panel says when the server gave no reason. */
  fallback: string
}

const mutationsSettled = (client: QueryClient) => client.isMutating() === 0

const paths: Path[] = [
  {
    name: 'Translate',
    refuse: (respond) => server.use(http.post(`${API}/intelligence/translate`, respond)),
    async run(user) {
      serve()
      const { client } = renderWithProviders(<TranslationPanel documentId="doc-1" versionId="ver-1" />)
      await user.click(await screen.findByRole('combobox'))
      await user.click(await screen.findByRole('option', { name: 'French' }))
      await user.click(screen.getByRole('button', { name: 'Translate' }))
      return client
    },
    fallback: 'Translation request failed',
  },
  {
    name: 'Retry a failed translation',
    refuse: (respond) => server.use(http.post(`${API}/intelligence/translate`, respond)),
    async run(user) {
      serve([{ ...TRANSLATION, status: 'failed', error_message: 'model quota exceeded' }])
      const { client } = renderWithProviders(<TranslationPanel documentId="doc-1" versionId="ver-1" />)
      await user.click(await screen.findByRole('button', { name: /Retry/ }))
      return client
    },
    fallback: 'Translation request failed',
  },
  {
    name: 'download a translation',
    refuse: (respond) => server.use(http.get(`${API}/intelligence/translations/tr-1/text`, respond)),
    // Not a mutation: the button waits while the request is out and is free again once it is over.
    settled: () => !screen.getByRole('button', { name: 'Download Arabic translation' }).hasAttribute('disabled'),
    async run(user) {
      serve()
      const { client } = renderWithProviders(<TranslationPanel documentId="doc-1" versionId="ver-1" />)
      await user.click(await screen.findByRole('button', { name: 'Download Arabic translation' }))
      return client
    },
    fallback: 'Could not download the translation',
  },
  {
    name: 'set a retention exemption',
    refuse: (respond) => server.use(http.post(`${API}/documents/doc-1/retention-exempt`, respond)),
    async run(user) {
      const { client } = renderWithProviders(<RetentionExemptToggle doc={DOC} canManage />)
      await user.click(screen.getByTestId('retention-exempt-set'))
      await user.type(await screen.findByTestId('retention-exempt-reason'), 'Audit pending')
      await user.click(screen.getByTestId('retention-exempt-submit'))
      return client
    },
    fallback: 'Could not update exemption',
  },
  {
    name: 'review a finding',
    refuse: (respond) => server.use(http.post(`${API}/documents/doc-1/compliance/f1/review`, respond)),
    async run(user) {
      serve()
      const { client } = renderWithProviders(<CompliancePanel documentId="doc-1" canRescan />)
      await user.click(await screen.findByRole('button', { name: 'Expand' }))
      await user.click(screen.getByRole('button', { name: 'Mark remediated' }))
      return client
    },
    fallback: 'Review failed',
  },
  {
    name: 'start a scan',
    refuse: (respond) => server.use(http.post(`${API}/admin/compliance/rescan/doc-1`, respond)),
    async run(user) {
      serve()
      const { client } = renderWithProviders(<CompliancePanel documentId="doc-1" canRescan />)
      await user.click(await screen.findByRole('button', { name: 'Rescan' }))
      return client
    },
    fallback: 'Scan failed',
  },
]

beforeEach(() => {
  vi.mocked(toast.error).mockClear()
  vi.mocked(toast.success).mockClear()
})

describe('one toast per failure (PF-14)', () => {
  describe.each(paths)('$name', (path) => {
    it.each(REFUSALS)('raises one toast when the server answers %s', async (_label, respond, reason) => {
      const user = userEvent.setup()
      path.refuse(respond)
      const client = await path.run(user)

      await waitFor(() => expect(toast.error).toHaveBeenCalled())
      // The client's toast comes first and the panel's after it: both are out once the action is
      // over (not after a fixed wait, which passes under load even when a second toast follows).
      await waitFor(() => expect((path.settled ?? mutationsSettled)(client)).toBe(true))
      expect(toast.error).toHaveBeenCalledTimes(1)
      expect(toast.error).toHaveBeenCalledWith(reason ?? path.fallback)
      expect(toast.success).not.toHaveBeenCalled()
    })
  })
})
