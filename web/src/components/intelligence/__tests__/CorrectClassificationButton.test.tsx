// The classification pencil (B-M3): a correction that fails raises one toast (the client's own is
// switched off, PF-14), a held refusal is said in the user's language (lib/refusals), and Enter
// pressed again while the correction is on its way sends nothing more. The real client runs against
// msw and sonner is counted, so a toast the client raised on its own would show up as a second one.
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() }) }))

import { toast } from 'sonner'
import { CorrectClassificationButton } from '@/components/intelligence/CorrectClassificationButton'
import { server } from '@/test/mocks/server'
import { renderWithProviders } from '@/test/renderWithProviders'

const URL = '*/api/v1/documents/d1/classify/correct'
let sent: unknown[] = []

function serve(answer: () => Response | Promise<Response>) {
  server.use(
    http.post(URL, async ({ request }) => {
      sent.push(await request.json())
      return answer()
    }),
  )
}

async function startEditing() {
  const user = userEvent.setup()
  renderWithProviders(<CorrectClassificationButton documentId="d1" currentCategory="Invoice" currentConfidence={0.4} />)
  await user.click(screen.getByRole('button', { name: 'Correct classification' }))
  const field = screen.getByRole('textbox', { name: 'Corrected category' })
  await user.clear(field)
  await user.type(field, 'Contract')
  return { user, field }
}

beforeEach(() => {
  sent = []
  for (const fn of [toast.error, toast.success, toast.info, toast.warning]) vi.mocked(fn).mockClear()
})

describe('<CorrectClassificationButton>', () => {
  it('saves the correction with what the model said, and says so once', async () => {
    serve(() => HttpResponse.json({ id: 'c1' }))
    const { user } = await startEditing()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    expect(sent).toEqual([{ corrected_category: 'Contract', original_category: 'Invoice', original_confidence: 0.4 }])
    expect(toast.error).not.toHaveBeenCalled()
  })

  it.each([
    ['a refusal with a reason', () => HttpResponse.json({ error: 'Not allowed' }, { status: 403 }), 'Not allowed'],
    [
      'a legal hold',
      () => HttpResponse.json({ type: 'LEGAL_HOLD', message: 'document is under legal hold' }, { status: 423 }),
      'This document is under legal hold.',
    ],
    ['a failure without a body', () => new HttpResponse(null, { status: 502 }), "The classification couldn't be corrected"],
  ])('reports %s with one toast', async (_name, answer, said) => {
    serve(answer)
    const { user } = await startEditing()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Corrected category' })).toBeInTheDocument())
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(vi.mocked(toast.error).mock.calls[0][0]).toBe(said)
  })

  it('sends one correction when Enter is pressed again while it is on its way', async () => {
    let answer!: () => void
    serve(
      () =>
        new Promise<Response>((resolve) => {
          answer = () => resolve(HttpResponse.json({ id: 'c1' }))
        }),
    )
    const { user } = await startEditing()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(sent).toHaveLength(1))
    await user.keyboard('{Enter}{Enter}')
    await new Promise((r) => setTimeout(r, 50))
    expect(sent).toHaveLength(1)
    answer()
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
  })
})
