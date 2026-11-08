import { act, screen, waitFor, within } from '@testing-library/react'
import { useEffect, useState, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { GqlActivityEvent, GqlActivityPage } from '@/hooks/useDocumentDetailGQL'
import { formatRelativeTime } from '@/lib/formatters'
import { axeInModes, renderWithExplorer } from '../../__tests__/harness'
import { FileActivityTab } from '../FileActivityTab'

const feed = vi.hoisted(() => vi.fn())
vi.mock('@/hooks/useDocumentDetailGQL', () => ({ useActivityForDocument: feed }))

type Result = { data?: GqlActivityPage; isLoading?: boolean; isError?: boolean; refetch?: () => unknown }

const event = (over: Partial<GqlActivityEvent> = {}): GqlActivityEvent => ({
  id: 'a1',
  kind: 'audit',
  summary: 'document.updated',
  actorName: 'Ada',
  occurredAt: '2026-01-02T00:00:00Z',
  ...over,
})

/** The feed answers by cursor: `pages[cursor ?? '']`, an empty feed for any other. */
function answer(pages: Record<string, Result>) {
  feed.mockImplementation((_id: string, cursor?: string): Result => {
    const page = pages[cursor ?? '']
    return { isLoading: false, isError: false, refetch: vi.fn(), ...(page ?? { data: { nodes: [] } }) }
  })
}

/** The same, by document first: `docs[documentId][cursor ?? '']`. */
function answerFor(docs: Record<string, Record<string, Result>>) {
  feed.mockImplementation((id: string, cursor?: string): Result => {
    const page = docs[id]?.[cursor ?? '']
    return { isLoading: false, isError: false, refetch: vi.fn(), ...(page ?? { data: { nodes: [] } }) }
  })
}

/**
 * The tab inside a host that can re-render it on demand (`rerender()`, for a feed whose mocked
 * answer has changed), with a field beside it for focus to be moved to, and a tab panel around it.
 */
let rerender: () => void
function Host({ render }: { render: () => ReactNode }) {
  const [, setN] = useState(0)
  useEffect(() => {
    rerender = () => setN((n) => n + 1)
  }, [])
  // `render()` makes a new element each time, so a re-render of the host reaches the tab (an
  // element passed in as children would be reused, and React would skip it).
  return (
    <div role="tabpanel" aria-label="Activity" tabIndex={0}>
      <input aria-label="elsewhere" />
      {render()}
    </div>
  )
}

const show = (props: { documentId?: string } = {}, mode?: 'light' | 'dark' | 'rtl') =>
  renderWithExplorer(<FileActivityTab documentId={props.documentId ?? 'd1'} />, { mode })

beforeEach(() => {
  feed.mockReset()
  answer({ '': { data: { nodes: [] } } })
})

describe('FileActivityTab', () => {
  it('names the actor in bold and says what happened', async () => {
    answer({ '': { data: { nodes: [event()] } } })
    await show()
    const row = screen.getByRole('listitem')
    expect(within(row).getByText('Ada').tagName).toBe('B')
    expect(row).toHaveTextContent('Ada document.updated')
    expect(feed).toHaveBeenCalledWith('d1', undefined)
  })

  // The retargeted "shows recent activity for a file from the document feed".
  it('shows recent activity for a file from the document feed', async () => {
    answer({
      '': {
        data: {
          nodes: [
            event({ id: 'a1', summary: 'Uploaded version 2' }),
            event({ id: 'a2', kind: 'comment', summary: 'Commented', actorName: undefined, occurredAt: '2026-01-01T12:00:00Z' }),
          ],
        },
      },
    })
    await show()
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByText('Uploaded version 2')).toBeInTheDocument()
    expect(screen.getByText('Commented')).toBeInTheDocument()
  })

  it('turns an event-bus topic into words', async () => {
    answer({ '': { data: { nodes: [event({ summary: 'dms.document.updated.v1' })] } } })
    await show()
    expect(screen.getByRole('listitem')).toHaveTextContent('Ada Details updated')
    expect(screen.queryByText(/dms\./)).not.toBeInTheDocument()
  })

  it('says "Someone" when the event names nobody', async () => {
    answer({ '': { data: { nodes: [event({ actorName: undefined })] } } })
    await show()
    expect(screen.getByText('Someone').tagName).toBe('B')
  })

  it('puts the person\'s initials in the avatar', async () => {
    answer({ '': { data: { nodes: [event({ actorName: 'Ada Lovelace' })] } } })
    await show()
    expect(screen.getByText('AL')).toBeInTheDocument()
  })

  it.each([
    ['an intelligence event kind', event({ kind: 'intelligence.tagged', actorName: 'Ada' })],
    ['an ai event kind', event({ kind: 'ai_summary', actorName: 'Ada' })],
    ['an event-bus topic of the pipeline', event({ kind: 'dms.intelligence.tagged.v1', actorName: 'Ada' })],
    ['an event-bus ai topic', event({ kind: 'dms.ai.summarized.v1', actorName: 'Ada' })],
    ['an intelligence actor', event({ kind: 'audit', actorName: 'SeDoc Intelligence' })],
  ])('draws "AI" in the avatar for %s', async (_name, e) => {
    answer({ '': { data: { nodes: [e] } } })
    await show()
    expect(screen.getByText('AI')).toBeInTheDocument()
  })

  it('does not take a kind that merely contains "ai" for the pipeline', async () => {
    answer({ '': { data: { nodes: [event({ kind: 'mail.sent', actorName: 'Maia Hart' })] } } })
    await show()
    expect(screen.queryByText('AI')).not.toBeInTheDocument()
    expect(screen.getByText('MH')).toBeInTheDocument()
  })

  it('does not take a topic of another domain for the pipeline', async () => {
    answer({ '': { data: { nodes: [event({ kind: 'dms.mail.sent.v1', actorName: 'Maia Hart' })] } } })
    await show()
    expect(screen.queryByText('AI')).not.toBeInTheDocument()
  })

  it('hides the avatar from assistive technology', async () => {
    answer({ '': { data: { nodes: [event({ kind: 'intelligence.tagged' })] } } })
    await show()
    expect(screen.getByText('AI').parentElement).toHaveAttribute('aria-hidden', 'true')
  })

  it('draws a focus ring on a row that script gives focus to', async () => {
    answer({ '': { data: { nodes: [event()] } } })
    await show()
    expect(screen.getByRole('listitem')).toHaveClass('focus-visible:ring-1', 'focus-visible:ring-inset', 'focus-visible:ring-ring')
  })

  it('keeps the rows it has when a refresh fails', async () => {
    answer({ '': { data: { nodes: [event({ summary: 'Kept' })], nextCursor: 'c2' }, isError: true } })
    await show()
    expect(screen.getByText('Kept')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Show more' })).toBeInTheDocument()
  })

  it('writes the time as a relative one', async () => {
    answer({ '': { data: { nodes: [event()] } } })
    await show()
    expect(screen.getByText(formatRelativeTime('2026-01-02T00:00:00Z'))).toHaveClass('text-xs', 'text-muted-foreground')
  })

  it('follows each name\'s own direction', async () => {
    answer({ '': { data: { nodes: [event({ actorName: 'علي' })] } } })
    await show()
    expect(screen.getByText('علي')).toHaveAttribute('dir', 'auto')
  })

  describe('Show more', () => {
    const TWO_PAGES: Record<string, Result> = {
      '': { data: { nodes: [event({ id: 'a1', summary: 'First' })], nextCursor: 'c2' } },
      c2: { data: { nodes: [event({ id: 'a2', summary: 'Second' })] } },
    }

    it('is offered when the feed goes on, and asks for nothing until it is used', async () => {
      answer(TWO_PAGES)
      await show()
      expect(screen.getByRole('button', { name: 'Show more' })).toBeInTheDocument()
      expect(feed).not.toHaveBeenCalledWith('d1', 'c2')
    })

    it('is not offered on the last page', async () => {
      answer({ '': { data: { nodes: [event()] } } })
      await show()
      expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument()
    })

    it('requests the cursor and appends that page after the first', async () => {
      answer(TWO_PAGES)
      const { user } = await show()
      await user.click(screen.getByRole('button', { name: 'Show more' }))
      expect(feed).toHaveBeenCalledWith('d1', 'c2')
      const rows = screen.getAllByRole('listitem')
      expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining('First'), expect.stringContaining('Second')])
      // The button belonged to the page before; this page is the last and has nothing after it.
      expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument()
    })

    it('goes on offering it while pages keep a next cursor', async () => {
      answer({
        '': { data: { nodes: [event({ id: 'a1', summary: 'First' })], nextCursor: 'c2' } },
        c2: { data: { nodes: [event({ id: 'a2', summary: 'Second' })], nextCursor: 'c3' } },
        c3: { data: { nodes: [event({ id: 'a3', summary: 'Third' })] } },
      })
      const { user } = await show()
      await user.click(screen.getByRole('button', { name: 'Show more' }))
      await user.click(screen.getByRole('button', { name: 'Show more' }))
      expect(screen.getAllByRole('listitem')).toHaveLength(3)
      expect(feed).toHaveBeenCalledWith('d1', 'c3')
    })

    it('hands focus to the first new row, since the button it was on is gone', async () => {
      answer(TWO_PAGES)
      const { user } = await show()
      await user.click(screen.getByRole('button', { name: 'Show more' }))
      await waitFor(() => expect(screen.getByText('Second').closest('li')).toHaveFocus())
    })

    describe('where focus goes once the page has settled', () => {
      const withHost = () => renderWithExplorer(<Host render={() => <FileActivityTab documentId="d1" />} />)
      const row = (name: string) => screen.getByText(name).closest('li') as HTMLElement

      it('lands on the first new row when the page arrives', async () => {
        answer(TWO_PAGES)
        const { user } = await withHost()
        await user.click(screen.getByRole('button', { name: 'Show more' }))
        await waitFor(() => expect(row('Second')).toHaveFocus())
      })

      it('lands on the last row there was when the next page fails, and offers Show more again', async () => {
        const refetch = vi.fn()
        answer({ ...TWO_PAGES, c2: { data: undefined, isError: true, refetch } })
        const { user } = await withHost()
        await user.click(screen.getByRole('button', { name: 'Show more' }))
        await waitFor(() => expect(row('First')).toHaveFocus())
        expect(document.body).not.toHaveFocus()
        // The button that asked for the page left with it; the failed page brings its own, which tries again.
        const retry = screen.getByRole('button', { name: 'Show more' })
        await user.click(retry)
        expect(refetch).toHaveBeenCalledTimes(1)
        // It asks again for the same page; it adds no second one.
        expect(feed).not.toHaveBeenCalledWith('d1', 'c3')
      })

      it('lands on the first new row when the retry brings the page', async () => {
        const answers: Record<string, Result> = { ...TWO_PAGES }
        const refetch = vi.fn(() => {
          answers.c2 = { data: { nodes: [event({ id: 'a2', summary: 'Second' })] } }
          answer(answers)
          act(() => rerender())
        })
        answers.c2 = { data: undefined, isError: true, refetch }
        answer(answers)
        const { user } = await withHost()
        await user.click(screen.getByRole('button', { name: 'Show more' }))
        await user.click(await screen.findByRole('button', { name: 'Show more' }))
        await waitFor(() => expect(row('Second')).toHaveFocus())
      })

      it('lands on the last row there was when the feed turns out to have ended', async () => {
        answer({ ...TWO_PAGES, c2: { data: { nodes: [] } } })
        const { user } = await withHost()
        await user.click(screen.getByRole('button', { name: 'Show more' }))
        await waitFor(() => expect(row('First')).toHaveFocus())
      })

      it('lands on the tab panel when there is no row at all to land on', async () => {
        answer({ ...TWO_PAGES, c2: { isLoading: true } })
        const { user } = await withHost()
        await user.click(screen.getByRole('button', { name: 'Show more' }))
        // While the page loads the rows before it go (a refresh finds nothing), and the page itself comes back empty.
        answer({ '': { data: { nodes: [] } }, c2: { data: { nodes: [] } } })
        act(() => rerender())
        await waitFor(() => expect(screen.getByRole('tabpanel', { name: 'Activity' })).toHaveFocus())
      })

      it('does not take focus the user moved on during a slow load', async () => {
        answer({ ...TWO_PAGES, c2: { isLoading: true } })
        const { user } = await withHost()
        await user.click(screen.getByRole('button', { name: 'Show more' }))
        const elsewhere = screen.getByRole('textbox', { name: 'elsewhere' })
        act(() => elsewhere.focus())

        answer(TWO_PAGES)
        act(() => rerender())
        await screen.findByText('Second')
        expect(elsewhere).toHaveFocus()
        expect(row('Second')).not.toHaveFocus()
      })

      it('does not take it when the page fails or is empty either', async () => {
        answer({ ...TWO_PAGES, c2: { isLoading: true } })
        const { user } = await withHost()
        await user.click(screen.getByRole('button', { name: 'Show more' }))
        const elsewhere = screen.getByRole('textbox', { name: 'elsewhere' })
        act(() => elsewhere.focus())

        answer({ ...TWO_PAGES, c2: { data: undefined, isError: true } })
        act(() => rerender())
        await screen.findAllByRole('button', { name: 'Show more' })
        expect(elsewhere).toHaveFocus()
      })
    })

    it('forgets the pages it added when the pane moves to another file', async () => {
      answerFor({
        d1: {
          '': { data: { nodes: [event({ id: 'a1', summary: 'First of d1' })], nextCursor: 'c2' } },
          c2: { data: { nodes: [event({ id: 'a2', summary: 'Second of d1' })] } },
        },
        d2: { '': { data: { nodes: [event({ id: 'b1', summary: 'First of d2' })], nextCursor: 'x2' } } },
      })
      function Pane() {
        const [id, setId] = useState('d1')
        return (
          <>
            <button type="button" onClick={() => setId('d2')}>
              next file
            </button>
            <FileActivityTab documentId={id} />
          </>
        )
      }
      const { user } = await renderWithExplorer(<Pane />)
      await user.click(screen.getByRole('button', { name: 'Show more' }))
      expect(await screen.findByText('Second of d1')).toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'next file' }))
      // d2 starts at its own first page, with its own Show more; d1's cursor was never asked of it.
      expect(screen.getByText('First of d2')).toBeInTheDocument()
      expect(screen.queryByText('Second of d1')).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Show more' })).toBeInTheDocument()
      expect(feed).not.toHaveBeenCalledWith('d2', 'c2')
      await user.click(screen.getByRole('button', { name: 'Show more' }))
      expect(feed).toHaveBeenCalledWith('d2', 'x2')
    })

    it('shows a busy placeholder under the rows while the next page loads', async () => {
      answer({ ...TWO_PAGES, c2: { isLoading: true } })
      const { user, container } = await show()
      await user.click(screen.getByRole('button', { name: 'Show more' }))
      expect(container.querySelector('[aria-busy="true"]')).not.toBeNull()
      expect(screen.getAllByRole('listitem')).toHaveLength(1)
    })
  })

  describe('states', () => {
    it('says so when there is no activity yet', async () => {
      await show()
      expect(screen.getByText('No activity yet')).toBeInTheDocument()
    })

    it('shows a busy placeholder while the first page loads, and not the empty message', async () => {
      answer({ '': { isLoading: true } })
      const { container } = await show()
      expect(container.querySelector('[aria-busy="true"]')).not.toBeNull()
      expect(screen.queryByText('No activity yet')).not.toBeInTheDocument()
    })

    it('shows nothing when the feed fails, as the old panel did', async () => {
      answer({ '': { data: undefined, isError: true } })
      const { container } = await show()
      expect(screen.queryByRole('listitem')).not.toBeInTheDocument()
      expect(screen.queryByText('No activity yet')).not.toBeInTheDocument()
      expect(container.textContent).toBe('')
    })

    it('says nothing for an empty page after the first (the feed ended there)', async () => {
      answer({ '': { data: { nodes: [event()], nextCursor: 'c2' } }, c2: { data: { nodes: [] } } })
      const { user } = await show()
      await user.click(screen.getByRole('button', { name: 'Show more' }))
      expect(screen.queryByText('No activity yet')).not.toBeInTheDocument()
    })
  })

  describe('accessibility', () => {
    it('has no axe violations with rows and Show more, in light, dark and RTL', async () => {
      answer({ '': { data: { nodes: [event(), event({ id: 'a2', kind: 'intelligence.tagged' })], nextCursor: 'c2' } } })
      await axeInModes((mode) => show({}, mode))
    })

    it('has no axe violations when it is empty', async () => {
      await axeInModes((mode) => show({}, mode))
    })

    it('has no axe violations with two pages', async () => {
      answer({
        '': { data: { nodes: [event()], nextCursor: 'c2' } },
        c2: { data: { nodes: [event({ id: 'a2' })] } },
      })
      await axeInModes(async (mode) => {
        const view = await show({}, mode)
        await view.user.click(screen.getByRole('button', { name: 'Show more' }))
        return view
      })
    })
  })

  it('reads in Arabic', async () => {
    answer({ '': { data: { nodes: [event({ actorName: undefined })], nextCursor: 'c2' } } })
    await renderWithExplorer(<FileActivityTab documentId="d1" />, { lang: 'ar' })
    expect(screen.getByRole('button', { name: 'عرض المزيد' })).toBeInTheDocument()
    expect(screen.getByText('شخص ما')).toBeInTheDocument()
  })
})
