import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import type { Citation } from '@/api/doc-qa'
import { copyText } from '@/lib/clipboard'
import { notify } from '@/lib/notify'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { AnswerActions } from '../AnswerActions'

vi.mock('@/lib/clipboard', () => ({ copyText: vi.fn() }))
vi.mock('@/lib/notify', () => ({ notify: { success: vi.fn(), error: vi.fn() } }))

const capability = vi.hoisted(() => ({ feedback: null as boolean | null }))

vi.mock('@/lib/capabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/capabilities')>()
  const can = (cap: Parameters<typeof actual.can>[0]) =>
    (cap === 'ask.feedback' && capability.feedback !== null ? capability.feedback : actual.can(cap))
  return {
    ...actual,
    can,
    Capable: (p: { cap: Parameters<typeof actual.can>[0]; children: React.ReactNode; fallback?: React.ReactNode }) =>
      can(p.cap) ? p.children : (p.fallback ?? null),
  }
})

const cite = (marker: number, doc: string): Citation => ({
  chunk_index: 0, text: '', similarity_score: 0.8, document_id: doc, version_id: `v-${doc}`, marker,
})

const legacy = (doc: string): Citation => ({
  chunk_index: 0, text: '', similarity_score: 0.8, document_id: doc, version_id: `v-${doc}`,
})

const ANSWER = '**Renews** yearly [1][2], see also [3].'
const CITED = [cite(1, 'a'), cite(2, 'a'), cite(3, 'b')]

beforeEach(() => {
  vi.mocked(copyText).mockReset().mockResolvedValue(undefined)
  vi.mocked(notify.success).mockClear()
  vi.mocked(notify.error).mockClear()
  capability.feedback = null
})

describe('AnswerActions — copy', () => {
  it('copies the Markdown source, then says so', async () => {
    const user = userEvent.setup()
    render(<AnswerActions text={ANSWER} citations={CITED} scopeLabel="Engineering" />)
    await user.click(screen.getByRole('button', { name: 'Copy answer' }))
    expect(copyText).toHaveBeenCalledWith(ANSWER)
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Copied'))
    expect(notify.error).not.toHaveBeenCalled()
  })

  it('reports a copy that was refused, once', async () => {
    vi.mocked(copyText).mockRejectedValue(new Error('denied'))
    const user = userEvent.setup()
    render(<AnswerActions text={ANSWER} scopeLabel="Engineering" />)
    await user.click(screen.getByRole('button', { name: 'Copy answer' }))
    await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))
    expect(notify.error).toHaveBeenCalledWith("Couldn't copy")
    expect(notify.success).not.toHaveBeenCalled()
  })
})

describe('AnswerActions — where the answer came from', () => {
  it('counts distinct documents', () => {
    render(<AnswerActions text={ANSWER} citations={CITED} scopeLabel="Engineering" />)
    expect(screen.getByText(/^From/).textContent?.replace(/[⁨⁩]/g, '')).toBe('From 2 documents in Engineering')
  })

  it('uses the singular for one document', () => {
    render(<AnswerActions text="See [1]." citations={[cite(1, 'a')]} scopeLabel="Engineering" />)
    expect(screen.getByText(/^From/).textContent?.replace(/[⁨⁩]/g, '')).toBe('From 1 document in Engineering')
  })

  it('counts only the documents the text cites, so it agrees with the chips (QA #2)', () => {
    render(<AnswerActions text="See [1]." citations={[cite(1, 'a'), cite(2, 'b'), cite(3, 'c')]} scopeLabel="Engineering" />)
    expect(screen.getByText(/^From/).textContent?.replace(/[⁨⁩]/g, '')).toBe('From 1 document in Engineering')
  })

  it('counts every document of a legacy answer, whose citations carry no marker', () => {
    render(<AnswerActions text="An old answer." citations={[legacy('a'), legacy('b'), legacy('a')]} scopeLabel="Engineering" />)
    expect(screen.getByText(/^From/).textContent?.replace(/[⁨⁩]/g, '')).toBe('From 2 documents in Engineering')
  })

  it.each([
    ['no citations', undefined, ANSWER],
    ['an empty list', [], ANSWER],
    ['citations the text does not use', CITED, 'You have 3 PDFs.'],
  ])('has no meta line with %s', (_, citations, text) => {
    render(<AnswerActions text={text} citations={citations} scopeLabel="Engineering" />)
    expect(screen.queryByText(/^From/)).not.toBeInTheDocument()
  })

  it('isolates the scope name inside the sentence', () => {
    render(<AnswerActions text={ANSWER} citations={CITED} scopeLabel="مساحة" />)
    expect(screen.getByText(/^From/).textContent).toContain('⁨مساحة⁩')
  })
})

describe('AnswerActions — feedback', () => {
  it('has no feedback buttons while ask.feedback is off', () => {
    render(<AnswerActions text={ANSWER} citations={CITED} scopeLabel="Engineering" />)
    expect(screen.queryByRole('button', { name: 'Helpful' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Not helpful' })).not.toBeInTheDocument()
  })

  it('shows both once ask.feedback is on, and reports which was pressed', async () => {
    capability.feedback = true
    const onFeedback = vi.fn()
    const user = userEvent.setup()
    render(<AnswerActions text={ANSWER} citations={CITED} scopeLabel="Engineering" onFeedback={onFeedback} />)
    await user.click(screen.getByRole('button', { name: 'Helpful' }))
    expect(onFeedback).toHaveBeenLastCalledWith('up')
    await user.click(screen.getByRole('button', { name: 'Not helpful' }))
    expect(onFeedback).toHaveBeenLastCalledWith('down')
  })
})

describe('AnswerActions — axe', () => {
  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    capability.feedback = true
    const { container } = render(inMode(<AnswerActions text={ANSWER} citations={CITED} scopeLabel="Engineering" />, mode))
    await expectNoAxeViolations(container)
  })
})
