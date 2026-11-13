// The redaction queue (Task 13 rewrite): counts, review, Apply {n} approved (the names journey 36
// clicks), the bulk confirmation, the lock the viewer passes in (a hold, or the other burn running),
// and one toast per failure (PF-14). The real client runs against msw, and sonner is counted, so a
// toast the client raises on its own would show up as a second one.
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import i18n from 'i18next'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() }) }))

import { toast } from 'sonner'
import type { RedactionCandidate, RedactionStatus } from '@/api/redaction'
import { RedactionReviewPanel } from '@/components/intelligence/RedactionReviewPanel'
import { isolateCount } from '@/lib/bidi'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { server } from '@/test/mocks/server'
import { renderWithProviders } from '@/test/renderWithProviders'
import arCommon from '../../../../public/locales/ar/common.json'
import arDocuments from '../../../../public/locales/ar/documents.json'

const API = '*/api/v1'

const cand = (id: string, status: RedactionStatus, over: Partial<RedactionCandidate> = {}): RedactionCandidate => ({
  id,
  document_id: 'd1',
  version_id: 'v1',
  source: 'ner',
  entity_type: 'national_id',
  entity_value: `123-45-678${id.slice(-1)}`,
  rectangles: [],
  page_number: 1,
  status,
  created_at: '2026-04-01T00:00:00Z',
  ...over,
})

let reviewed: unknown[] = []
let applied: unknown[] = []

function serve(
  rows: RedactionCandidate[],
  refuse: { review?: () => Response | Promise<Response>; apply?: () => Response } = {},
  // Answer the status and type filters as the server does (most tests list every row).
  filtering = false,
) {
  server.use(
    http.get(`${API}/documents/d1/redaction-candidates`, ({ request }) => {
      const q = new URL(request.url).searchParams
      const shown = filtering
        ? rows.filter((r) => (!q.get('status') || r.status === q.get('status')) && (!q.get('type') || r.entity_type === q.get('type')))
        : rows
      return HttpResponse.json({ candidates: shown, total: shown.length, limit: 500, offset: 0 })
    }),
    http.post(`${API}/documents/d1/redaction/candidates/:cid/review`, async ({ request, params }) => {
      reviewed.push({ id: params.cid, ...((await request.json()) as object) })
      return refuse.review ? refuse.review() : HttpResponse.json(rows[0])
    }),
    http.post(`${API}/documents/d1/redaction/apply`, async ({ request }) => {
      applied.push(await request.json())
      return refuse.apply ? refuse.apply() : HttpResponse.json({ job_id: 'j1', candidate_count: 1, status: 'queued' }, { status: 202 })
    }),
  )
}

// `reserveBurn` is required (B-M7): the viewer's burn lock, here always free unless a test says.
function renderPanel(p: Partial<Parameters<typeof RedactionReviewPanel>[0]> = {}) {
  return renderWithProviders(<RedactionReviewPanel documentId="d1" versionId="v1" isAdminCaller reserveBurn={() => () => {}} {...p} />)
}

beforeEach(() => {
  reviewed = []
  applied = []
  for (const fn of [toast.error, toast.success, toast.info, toast.warning]) vi.mocked(fn).mockClear()
})

afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('<RedactionReviewPanel> the queue', () => {
  it('counts the candidates and lists each one (journey 36’s names)', async () => {
    serve([cand('c1', 'pending'), cand('c2', 'pending', { entity_type: 'email', entity_value: 'alice@example.com' })])
    renderPanel()
    expect(await screen.findByText('2 candidates')).toBeInTheDocument()
    expect(screen.getByText(/2 pending · 0 approved · 0 rejected · 0 applied/)).toBeInTheDocument()
    const row = screen.getAllByRole('listitem').find((li) => li.textContent?.includes('123-45-6781'))!
    expect(within(row).getByText('national_id')).toBeInTheDocument()
    expect(within(row).getByText('p. 1')).toBeInTheDocument()
    expect(within(row).getByText('Pending')).toBeInTheDocument()
  })

  // QA 2026-11-07: "+971…" read "…971+" inside an Arabic value.
  it('holds a phone number in an Arabic candidate value left to right', async () => {
    serve([cand('c1', 'pending', { entity_type: 'phone', entity_value: 'هاتف +971 4 123 4567' })])
    renderPanel()
    const value = await screen.findByText(/هاتف/)
    expect(value.querySelector('bdi[dir="ltr"]')?.textContent).toBe('+971 4 123 4567')
  })

  it('approves a candidate', async () => {
    const user = userEvent.setup()
    serve([cand('c1', 'pending')])
    renderPanel()
    const row = await screen.findByRole('listitem')
    await user.click(within(row).getByLabelText('Approve'))
    await waitFor(() => expect(reviewed).toEqual([{ id: 'c1', action: 'approve' }]))
  })

  it('sends an approved or rejected candidate back to pending', async () => {
    const user = userEvent.setup()
    serve([cand('c1', 'rejected')])
    renderPanel()
    await user.click(await screen.findByRole('button', { name: 'Back to pending' }))
    await waitFor(() => expect(reviewed).toEqual([{ id: 'c1', action: 'unreject' }]))
  })

  it('says when nothing is pending, and asks for a version first', async () => {
    serve([])
    const r = renderPanel()
    // QA 2026-11-04, finding 15: no "candidates", no "detection runs by itself".
    expect(await screen.findByText('No personal data found to redact yet. We scan each document after upload.')).toBeInTheDocument()
    r.unmount()
    renderPanel({ versionId: undefined })
    expect(screen.getByText('Redaction review needs a current version. Wait for the upload to finish.')).toBeInTheDocument()
  })

  it('does not claim nothing was found when the queue holds reviewed items', async () => {
    // Everything has been decided: the Pending list is empty, but personal data was found.
    serve([cand('c1', 'approved'), cand('c2', 'rejected')], {}, true)
    renderPanel()
    expect(await screen.findByText('Nothing is waiting for review.')).toBeInTheDocument()
    expect(screen.queryByText(/No personal data found/)).toBeNull()
  })

  it('says the empty states in Arabic', async () => {
    await i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    serve([])
    const r = renderPanel()
    expect(await screen.findByText(arDocuments.viewer.redaction.queue.empty_none)).toBeInTheDocument()
    r.unmount()
    serve([cand('c1', 'approved')], {}, true)
    renderPanel()
    expect(await screen.findByText(arDocuments.viewer.redaction.queue.empty_pending)).toBeInTheDocument()
  })

  it('shows a list that failed to load, once, with Retry', async () => {
    server.use(http.get(`${API}/documents/d1/redaction-candidates`, () => HttpResponse.json({ error: 'boom' }, { status: 500 })))
    renderPanel()
    expect(await screen.findByTestId('redaction-candidates-error')).toHaveTextContent("Couldn't load redaction candidates.")
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    expect(toast.error).not.toHaveBeenCalled()
  })
})

describe('<RedactionReviewPanel> counts the whole queue, whatever the filter (I4)', () => {
  it('under the default "Pending review" filter, still counts and applies the approved ones', async () => {
    const user = userEvent.setup()
    serve([cand('c1', 'pending'), cand('c2', 'approved')], {}, true)
    renderPanel()
    expect(await screen.findByText('2 candidates')).toBeInTheDocument()
    expect(screen.getByText(/1 pending · 1 approved/)).toBeInTheDocument()
    // The list shows the pending one only.
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1))
    const apply = await screen.findByRole('button', { name: 'Apply 1 approved' })
    expect(apply).not.toHaveAttribute('aria-disabled')
    await user.click(apply)
    await waitFor(() => expect(applied).toEqual([{ version_id: 'v1', force_admin_approve: false }]))
  })

  it('keeps the >50 confirmation under a filter that hides the approved ones', async () => {
    const user = userEvent.setup()
    const rows = [cand('p1', 'pending'), ...Array.from({ length: 51 }, (_, i) => cand(`c${i}`, 'approved'))]
    serve(rows, {}, true)
    const r = renderPanel({ isAdminCaller: false })
    await user.click(await screen.findByRole('button', { name: 'Apply 51 approved' }))
    expect(vi.mocked(toast.error).mock.calls[0][0]).toBe('Applying more than 50 candidates at once needs an administrator.')
    expect(screen.getByText('51 approved is over the bulk limit of 50')).toBeInTheDocument()
    r.unmount()

    renderPanel({ isAdminCaller: true })
    await user.click(await screen.findByRole('button', { name: 'Apply 51 approved' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Confirm bulk redaction' })
    // B-C1: it says only that the redacted copy becomes the new version; it no longer promises the
    // original stays restricted (the server does not restrict it yet: DEF-14).
    expect(dialog).toHaveTextContent(
      "You're about to burn 51 spans into a new version of this document. The redacted copy becomes the current version.",
    )
    expect(dialog).not.toHaveTextContent(/original/i)
    await user.click(within(dialog).getByRole('button', { name: 'Apply 51 redactions' }))
    await waitFor(() => expect(applied).toEqual([{ version_id: 'v1', force_admin_approve: true }]))
  })
})

describe('<RedactionReviewPanel> the confirmation re-checks the lock', () => {
  it('sends nothing when the document becomes blocked while the confirmation is open', async () => {
    const user = userEvent.setup()
    serve(Array.from({ length: 51 }, (_, i) => cand(`c${i}`, 'approved')))
    // The viewer passes the blocked reason down; here a harness changes it while the dialog is open.
    const block: { current: (reason: string) => void } = { current: () => {} }
    function Harness() {
      // undefined = free; false = the lock is still being read; a string = blocked, with the reason.
      const [reason, setReason] = useState<string | false | undefined>(undefined)
      block.current = setReason
      return <RedactionReviewPanel documentId="d1" versionId="v1" isAdminCaller reserveBurn={() => () => {}} applyBlockedReason={reason} />
    }
    renderWithProviders(<Harness />)
    await user.click(await screen.findByRole('button', { name: 'Apply 51 approved' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Confirm bulk redaction' })
    act(() => block.current('This document is under legal hold.'))
    await user.click(within(dialog).getByRole('button', { name: 'Apply 51 redactions' }))
    expect(applied).toEqual([])
    expect(vi.mocked(toast.error)).toHaveBeenCalledWith('This document is under legal hold.', expect.anything())
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  })
})

describe('<RedactionReviewPanel> Apply', () => {
  it('is unavailable with nothing approved', async () => {
    serve([cand('c1', 'pending')])
    renderPanel()
    const apply = await screen.findByRole('button', { name: 'Apply 0 approved' })
    expect(apply).toHaveAttribute('aria-disabled', 'true')
  })

  it('takes the viewer’s burn lock from its version before sending, burns, says so once, and settles the lock as queued', async () => {
    const user = userEvent.setup()
    const settle = vi.fn()
    const reserveBurn = vi.fn((_vid: string) => {
      // The lock is taken before the request goes out.
      expect(applied).toEqual([])
      return settle
    })
    serve([cand('c1', 'approved')])
    renderPanel({ reserveBurn })
    await user.click(await screen.findByRole('button', { name: 'Apply 1 approved' }))
    await waitFor(() => expect(settle).toHaveBeenCalledWith(true))
    expect(reserveBurn).toHaveBeenCalledWith('v1')
    expect(applied).toEqual([{ version_id: 'v1', force_admin_approve: false }])
    expect(toast.success).toHaveBeenCalledTimes(1)
    expect(vi.mocked(toast.success).mock.calls[0][0]).toBe('Burn-in queued for 1 candidate')
  })

  it('sends nothing when the viewer’s burn lock is taken (N1), and says why', async () => {
    const user = userEvent.setup()
    serve([cand('c1', 'approved')])
    renderPanel({ reserveBurn: () => null })
    await user.click(await screen.findByRole('button', { name: 'Apply 1 approved' }))
    expect(vi.mocked(toast.error).mock.calls[0][0]).toBe('Another redaction is being applied')
    expect(applied).toEqual([])
  })

  it('stays locked with the reason the viewer gives (a hold, or the other burn running)', async () => {
    const user = userEvent.setup()
    serve([cand('c1', 'approved')])
    renderPanel({ applyBlockedReason: 'Another redaction is being applied' })
    const apply = await screen.findByRole('button', { name: 'Apply 1 approved' })
    expect(apply).toHaveAttribute('aria-disabled', 'true')
    expect(apply).toHaveAccessibleDescription('Another redaction is being applied')
    await user.click(apply)
    expect(applied).toEqual([])
  })

  it.each([
    ['a legal hold (423)', () => HttpResponse.json({ type: 'LEGAL_HOLD', message: 'document is under legal hold' }, { status: 423 }), 'This document is under legal hold.'],
    ['a refusal with a reason (500)', () => HttpResponse.json({ error: 'worker offline' }, { status: 500 }), 'Worker offline'],
    ['a refusal without a body (502)', () => new HttpResponse(null, { status: 502 }), "Couldn't apply the redactions"],
    ['a conflict (409)', () => HttpResponse.json({ type: 'CONFLICT', message: 'conflict' }, { status: 409 }), 'This document or its version changed. Reload it, then try again.'],
  ])('reports %s once and frees the viewer’s burn lock', async (_n, refusal, message) => {
    const user = userEvent.setup()
    const settle = vi.fn()
    serve([cand('c1', 'approved')], { apply: refusal })
    renderPanel({ reserveBurn: () => settle })
    await user.click(await screen.findByRole('button', { name: 'Apply 1 approved' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(vi.mocked(toast.error).mock.calls[0][0]).toBe(message)
    expect(settle).toHaveBeenCalledWith(false)
    expect(settle).not.toHaveBeenCalledWith(true)
  })

  it('keeps the pressed review button focused and unavailable while the review runs, and sends one (PF-13)', async () => {
    const user = userEvent.setup()
    let answer!: () => void
    serve([cand('c1', 'pending')], {
      review: () =>
        new Promise<Response>((resolve) => {
          answer = () => resolve(HttpResponse.json(cand('c1', 'approved')))
        }),
    })
    renderPanel()
    const approve = within(await screen.findByRole('listitem')).getByLabelText('Approve')
    await user.click(approve)
    await waitFor(() => expect(approve).toHaveAttribute('aria-disabled', 'true'))
    expect(approve).not.toBeDisabled()
    expect(approve).toHaveFocus()
    await user.click(approve)
    await user.click(within(screen.getByRole('listitem')).getByLabelText('Reject'))
    expect(reviewed).toHaveLength(1)
    answer()
    await waitFor(() => expect(approve).not.toHaveAttribute('aria-disabled'))
  })

  // B-M4: a review refused because the document is held, a record or WORM-locked is said in the
  // user's language (lib/refusals).
  it('says a review refused because the document is a declared record in the user’s words, once', async () => {
    const user = userEvent.setup()
    serve([cand('c1', 'pending')], {
      review: () => HttpResponse.json({ type: 'RECORD_DECLARED', message: 'document is a declared record; immutable until disposition' }, { status: 423 }),
    })
    renderPanel()
    await user.click(within(await screen.findByRole('listitem')).getByLabelText('Approve'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(vi.mocked(toast.error).mock.calls[0][0]).toBe("This document is a declared record. It can't change until its disposition.")
  })

  // B-M1: the queue's burn marks every approved candidate of the document applied, so a review
  // while it runs would read "Applied" without being burned: the review buttons wait, and say why.
  it('holds every review button, with the reason, while the viewer says reviews must wait', async () => {
    const user = userEvent.setup()
    const reason = 'Reviews wait while the approved items are applied.'
    serve([cand('c1', 'pending'), cand('c2', 'approved')])
    renderPanel({ reviewBlockedReason: reason })
    const rows = await screen.findAllByRole('listitem')
    const buttons = rows.flatMap((li) => within(li).getAllByRole('button'))
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Approve', 'Reject', 'Back to pending'])
    for (const b of buttons) {
      expect(b).toHaveAttribute('aria-disabled', 'true')
      expect(b).toHaveAccessibleDescription(reason)
      await user.click(b)
    }
    expect(screen.getByText(reason)).toBeInTheDocument()
    expect(reviewed).toEqual([])
  })

  it('reports a refused review once', async () => {
    const user = userEvent.setup()
    serve([cand('c1', 'pending')], { review: () => HttpResponse.json({ error: 'Not allowed' }, { status: 403 }) })
    renderPanel()
    await user.click(within(await screen.findByRole('listitem')).getByLabelText('Approve'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(vi.mocked(toast.error).mock.calls[0][0]).toBe('Not allowed')
  })

  it('asks an administrator to confirm more than 50, and refuses anyone else', async () => {
    const user = userEvent.setup()
    const many = Array.from({ length: 51 }, (_, i) => cand(`c${i}`, 'approved'))
    serve(many)
    const r = renderPanel({ isAdminCaller: false })
    await user.click(await screen.findByRole('button', { name: 'Apply 51 approved' }))
    expect(vi.mocked(toast.error).mock.calls[0][0]).toBe('Applying more than 50 candidates at once needs an administrator.')
    expect(applied).toEqual([])
    r.unmount()

    renderPanel({ isAdminCaller: true })
    await user.click(await screen.findByRole('button', { name: 'Apply 51 approved' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Confirm bulk redaction' })
    await user.click(within(dialog).getByRole('button', { name: 'Apply 51 redactions' }))
    await waitFor(() => expect(applied).toEqual([{ version_id: 'v1', force_admin_approve: true }]))
  })
})

// B-M2: the queue reads at most 500 candidates. When the server holds more, the approved count is an
// at-least figure ("3+"), and the >50 administrator gate counts as reached (fail safe): the server
// burns every approved candidate of the version, not only those listed.
describe('<RedactionReviewPanel> a queue longer than the list (B-M2)', () => {
  function serveCapped() {
    const rows = [...Array.from({ length: 497 }, (_, i) => cand(`p${i}`, 'pending')), ...['a1', 'a2', 'a3'].map((id) => cand(id, 'approved'))]
    server.use(
      http.get(`${API}/documents/d1/redaction-candidates`, () => HttpResponse.json({ candidates: rows, total: 700, limit: 500, offset: 0 })),
      http.post(`${API}/documents/d1/redaction/apply`, async ({ request }) => {
        applied.push(await request.json())
        return HttpResponse.json({ job_id: 'j1', candidate_count: 3, status: 'queued' }, { status: 202 })
      }),
    )
  }
  const label = `Apply ${isolateCount('3', true)} approved`

  it('shows the approved count as at least, and refuses anyone but an administrator', async () => {
    const user = userEvent.setup()
    serveCapped()
    renderPanel({ isAdminCaller: false })
    expect(await screen.findByText('700 candidates')).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: label }))
    expect(vi.mocked(toast.error).mock.calls[0][0]).toBe('Applying more than 50 candidates at once needs an administrator.')
    expect(screen.getByText("More than 500 candidates are in the queue, so they can't all be counted here: applying needs an administrator's confirmation.")).toBeInTheDocument()
    expect(applied).toEqual([])
  })

  it('asks an administrator to confirm, without claiming an exact count', async () => {
    const user = userEvent.setup()
    serveCapped()
    renderPanel({ isAdminCaller: true })
    await user.click(await screen.findByRole('button', { name: label }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Confirm bulk redaction' })
    expect(dialog).toHaveTextContent(
      "You're about to burn every approved span (at least 3) into a new version of this document. The redacted copy becomes the current version.",
    )
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }))
    await waitFor(() => expect(applied).toEqual([{ version_id: 'v1', force_admin_approve: true }]))
  })
})

describe('<RedactionReviewPanel> in Arabic', () => {
  it('speaks Arabic, counts included', async () => {
    await i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    serve([cand('c1', 'pending'), cand('c2', 'approved')])
    renderPanel()
    expect(await screen.findByText('مرشّحان')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'موافقة' })).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'تطبيق الموافق عليها (1)' })).toBeInTheDocument()
    expect(screen.queryByText(/approved/)).not.toBeInTheDocument()
  })
})

describe('<RedactionReviewPanel> Arabic bulk strings (M7)', () => {
  it('agree with the count at 1, 2, 3–10, 11–99 and 100 and over', async () => {
    await i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    const ar = i18n.getFixedT('ar', 'documents')
    const warn = (count: number) => ar('viewer.redaction.queue.bulk_warning', { count, limit: '50' })
    expect(warn(1)).toBe('مرشّح واحد موافق عليه يتجاوز حد الدفعة البالغ 50')
    expect(warn(2)).toBe('مرشّحان موافق عليهما يتجاوزان حد الدفعة البالغ 50')
    expect(warn(5)).toBe('5 مرشّحات موافق عليها تتجاوز حد الدفعة البالغ 50')
    expect(warn(51)).toBe('51 مرشّحًا موافقًا عليه يتجاوز حد الدفعة البالغ 50')
    expect(warn(100)).toBe('100 مرشّح موافق عليه يتجاوز حد الدفعة البالغ 50')
    expect(warn(1200)).toBe('1,200 مرشّح موافق عليه يتجاوز حد الدفعة البالغ 50')
    const burn = (count: number) => ar('viewer.redaction.queue.confirm_text', { count })
    expect(burn(51)).toMatch(/^أنت على وشك حرق 51 مقطعًا في إصدار جديد/)
    expect(burn(100)).toMatch(/^أنت على وشك حرق 100 مقطع في إصدار جديد/)
    expect(burn(103)).toMatch(/^أنت على وشك حرق 103 مقاطع في إصدار جديد/)
  })
})

describe('<RedactionReviewPanel> accessibility', () => {
  it('has no axe violations in light, dark and RTL', async () => {
    await i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    serve([cand('c1', 'pending'), cand('c2', 'approved'), cand('c3', 'rejected')])
    for (const mode of AXE_MODES) {
      if (mode === 'rtl') await i18n.changeLanguage('ar')
      const r = renderWithProviders(
        inMode(
          <RedactionReviewPanel
            documentId="d1"
            versionId="v1"
            isAdminCaller
            applyBlockedReason="Another redaction is being applied"
            reviewBlockedReason="Reviews wait while the approved items are applied."
            reserveBurn={() => () => {}}
          />,
          mode,
        ),
      )
      await screen.findAllByRole('listitem')
      await expectNoAxeViolations(r.container)
      r.unmount()
      await i18n.changeLanguage('en')
    }
  })
})
