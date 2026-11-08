import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import type { QAConversation } from '@/api/doc-qa'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'
import { ConversationList } from '../ConversationList'

// Only `Date` is faked: userEvent and the DOM keep their real timers. Local components (no `Z`),
// so "today" is the same local day in any time zone.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-27T15:00:00'))
})
afterEach(async () => {
  vi.useRealTimers()
  await act(async () => { await i18n.changeLanguage('en') })
})

const conv = (id: string, title: string, updated_at: string, extra: Partial<QAConversation> = {}): QAConversation => ({
  id, title, scope: 'global', workspace_id: null, created_at: updated_at, updated_at, ...extra,
})

const CONTRACTS = conv('c1', 'Which contracts renew this quarter?', '2026-10-27T10:24:00')
const RETENTION = conv('c2', 'Summarize the retention policy', '2026-10-27T09:00:00', { scope: 'workspace', workspace_id: 'w1' })
const LEAVE = conv('c3', 'Summarize the leave policy', '2026-10-26T09:00:00')
const GIFTS = conv('c4', 'What does the code of conduct say about gifts?', '2026-10-22T09:00:00')
const FOUR = [CONTRACTS, RETENTION, LEAVE, GIFTS]

const many = (n: number) =>
  Array.from({ length: n }, (_, i) => conv(`m${i}`, `Question ${i}`, '2026-10-20T09:00:00'))

function setup(props: Partial<React.ComponentProps<typeof ConversationList>> = {}) {
  const handlers = { onNew: vi.fn(), onOpen: vi.fn(), onRetry: vi.fn() }
  const ui = (
    <ConversationList
      conversations={FOUR}
      isLoading={false}
      isError={false}
      activeId={null}
      workspaceName={(id) => (id === 'w1' ? 'Legal' : 'Workspace')}
      {...handlers}
      {...props}
    />
  )
  return { ...handlers, ui, ...render(ui) }
}

const search = () => screen.getByRole('searchbox', { name: 'Search past questions' })

describe('<ConversationList>', () => {
  it('New question calls onNew', async () => {
    const { onNew } = setup()
    await userEvent.click(screen.getByTestId('ask-new-chat'))
    expect(screen.getByTestId('ask-new-chat')).toHaveAccessibleName('New question')
    expect(onNew).toHaveBeenCalledTimes(1)
  })

  it('splits the questions into Today and Earlier, each a group named by its heading', () => {
    setup()
    const today = screen.getByRole('group', { name: 'Today' })
    const earlier = screen.getByRole('group', { name: 'Earlier' })
    expect(within(today).getAllByRole('button').map((b) => b.getAttribute('data-testid'))).toEqual(['ask-conv-c1', 'ask-conv-c2'])
    expect(within(earlier).getAllByRole('button').map((b) => b.getAttribute('data-testid'))).toEqual(['ask-conv-c3', 'ask-conv-c4'])
    expect(screen.getByTestId('ask-history')).toContainElement(today)
  })

  it('renders only the groups that have items', () => {
    setup({ conversations: [CONTRACTS] })
    expect(screen.getByRole('group', { name: 'Today' })).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Earlier' })).not.toBeInTheDocument()
    expect(screen.queryByText('Earlier')).not.toBeInTheDocument()
  })

  it('names each item by its title and marks the open one pressed', () => {
    setup({ activeId: 'c3' })
    expect(screen.getByRole('button', { name: 'Summarize the leave policy' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Which contracts renew this quarter?' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getAllByRole('button', { pressed: true })).toHaveLength(1)
  })

  it('no open conversation (a new question) presses nothing', () => {
    setup({ activeId: null })
    expect(screen.queryAllByRole('button', { pressed: true })).toHaveLength(0)
  })

  // SubNav wraps into a row below 800px; the list must not. jsdom has no layout, so the class is the behaviour.
  it('each group stays a column, not SubNav\'s wrapping row', () => {
    setup()
    for (const name of ['Today', 'Earlier']) {
      expect(screen.getByRole('group', { name })).toHaveClass('flex-col', 'flex-nowrap')
      expect(screen.getByRole('group', { name })).not.toHaveClass('flex-row')
    }
  })

  it('says when each question was asked, and names the workspace only for a workspace question', () => {
    setup()
    const global = screen.getByTestId('ask-conv-c1')
    expect(global).toHaveAccessibleDescription(/^10:24\sAM$/)
    expect(global.querySelector('bdi')).toBeNull()

    const scoped = screen.getByTestId('ask-conv-c2')
    expect(scoped).toHaveAccessibleDescription(/^9:00\sAM · Legal$/)
    const name = within(scoped).getByText('Legal')
    expect(name.tagName).toBe('BDI')

    expect(screen.getByTestId('ask-conv-c3')).toHaveAccessibleDescription('Yesterday')
    expect(screen.getByTestId('ask-conv-c4')).toHaveAccessibleDescription('Oct 22')
  })

  it('a workspace question whose workspace is not in the list shows the fallback name the page supplies', () => {
    setup({ conversations: [conv('c9', 'Orphan', '2026-10-27T10:00:00', { scope: 'workspace', workspace_id: 'gone' })] })
    expect(screen.getByTestId('ask-conv-c9')).toHaveAccessibleDescription(/ · Workspace$/)
  })

  it('a conversation just adopted (no updated_at yet) sits under Today as "Just now"', () => {
    setup({ conversations: [conv('n1', 'Brand new', ''), LEAVE] })
    const today = screen.getByRole('group', { name: 'Today' })
    expect(within(today).getByTestId('ask-conv-n1')).toHaveAccessibleDescription('Just now')
  })

  it('a click opens that conversation', async () => {
    const { onOpen } = setup()
    await userEvent.click(screen.getByTestId('ask-conv-c3'))
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(onOpen).toHaveBeenCalledWith(LEAVE)
  })

  it('Enter on a focused item opens it', async () => {
    const { onOpen } = setup()
    screen.getByTestId('ask-conv-c4').focus()
    await userEvent.keyboard('{Enter}')
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(onOpen).toHaveBeenCalledWith(GIFTS)
  })

  it('tab order is New question, the search box, then the first question', async () => {
    setup()
    const user = userEvent.setup()
    await user.tab()
    expect(screen.getByTestId('ask-new-chat')).toHaveFocus()
    await user.tab()
    expect(search()).toHaveFocus()
    await user.tab()
    expect(screen.getByTestId('ask-conv-c1')).toHaveFocus()
  })

  describe('search', () => {
    it('filters titles, ignoring case, and keeps the groups and the server order', async () => {
      setup()
      await userEvent.type(search(), 'POLICY')
      expect(screen.queryByTestId('ask-conv-c1')).not.toBeInTheDocument()
      expect(screen.queryByTestId('ask-conv-c4')).not.toBeInTheDocument()
      expect(within(screen.getByRole('group', { name: 'Today' })).getAllByRole('button')).toHaveLength(1)
      expect(within(screen.getByRole('group', { name: 'Today' })).getByTestId('ask-conv-c2')).toBeInTheDocument()
      expect(within(screen.getByRole('group', { name: 'Earlier' })).getByTestId('ask-conv-c3')).toBeInTheDocument()
    })

    it('drops a group the filter empties', async () => {
      setup()
      await userEvent.type(search(), 'contracts')
      expect(screen.getByRole('group', { name: 'Today' })).toBeInTheDocument()
      expect(screen.queryByRole('group', { name: 'Earlier' })).not.toBeInTheDocument()
    })

    it('a query that matches nothing says so, and not that there are no questions at all', async () => {
      setup()
      await userEvent.type(search(), 'zzz')
      expect(screen.getByText('No past questions match.')).toBeInTheDocument()
      expect(screen.queryByText('No past questions yet.')).not.toBeInTheDocument()
      expect(screen.queryByRole('group')).not.toBeInTheDocument()
    })

    it('surrounding spaces do not hide matches, and a blank query shows everything', async () => {
      setup()
      await userEvent.type(search(), '  gifts ')
      expect(screen.getByTestId('ask-conv-c4')).toBeInTheDocument()
      expect(screen.queryByTestId('ask-conv-c1')).not.toBeInTheDocument()
      await userEvent.clear(search())
      await userEvent.type(search(), '   ')
      expect(screen.getAllByRole('button', { pressed: false })).toHaveLength(4)
    })

    it('Esc clears the search and brings every question back', async () => {
      setup()
      await userEvent.type(search(), 'zzz')
      expect(screen.getByText('No past questions match.')).toBeInTheDocument()
      await userEvent.keyboard('{Escape}')
      expect(search()).toHaveValue('')
      expect(screen.queryByText('No past questions match.')).not.toBeInTheDocument()
      expect(screen.getByTestId('ask-conv-c1')).toBeInTheDocument()
    })
  })

  describe('states', () => {
    it('loading shows five skeleton rows and marks the list busy', () => {
      setup({ conversations: [], isLoading: true })
      expect(screen.getAllByTestId('ask-conv-skeleton')).toHaveLength(5)
      expect(screen.getByTestId('ask-history')).toHaveAttribute('aria-busy', 'true')
      expect(screen.queryByText('No past questions yet.')).not.toBeInTheDocument()
    })

    it('is not busy once loaded', () => {
      setup()
      expect(screen.getByTestId('ask-history')).not.toHaveAttribute('aria-busy')
      expect(screen.queryByTestId('ask-conv-skeleton')).not.toBeInTheDocument()
    })

    it('a failed load says so with Retry, and never claims there are no past questions', async () => {
      const { onRetry } = setup({ conversations: [], isError: true })
      expect(screen.getByText("Couldn't load your past questions")).toBeInTheDocument()
      expect(screen.queryByText('No past questions yet.')).not.toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
      expect(onRetry).toHaveBeenCalledTimes(1)
    })

    it('New question stays available while the list is loading or has failed', async () => {
      const { onNew } = setup({ conversations: [], isError: true })
      await userEvent.click(screen.getByTestId('ask-new-chat'))
      expect(onNew).toHaveBeenCalledTimes(1)
    })

    it('no questions yet', () => {
      setup({ conversations: [] })
      expect(screen.getByText('No past questions yet.')).toBeInTheDocument()
      expect(screen.queryByText('No past questions match.')).not.toBeInTheDocument()
    })
  })

  describe('the server cap', () => {
    it('exactly 30 questions adds the note that only the most recent are shown', () => {
      setup({ conversations: many(30) })
      expect(screen.getByText('Showing your 30 most recent questions.')).toBeInTheDocument()
    })

    it('29 questions does not', () => {
      setup({ conversations: many(29) })
      expect(screen.queryByText('Showing your 30 most recent questions.')).not.toBeInTheDocument()
    })

    it('the note stays while a search narrows the list (the cap is about the history, not the filter)', async () => {
      setup({ conversations: many(30) })
      await userEvent.type(search(), 'Question 7')
      expect(screen.getByText('Showing your 30 most recent questions.')).toBeInTheDocument()
    })

    it('a failed load shows no note', () => {
      setup({ conversations: many(30), isError: true })
      expect(screen.queryByText('Showing your 30 most recent questions.')).not.toBeInTheDocument()
    })
  })

  it('reads in Arabic, with the headings, the search name and the group names translated', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    setup()
    expect(screen.getByRole('button', { name: 'سؤال جديد' })).toBeInTheDocument()
    expect(screen.getByRole('searchbox', { name: 'البحث في الأسئلة السابقة' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'اليوم' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'سابقًا' })).toBeInTheDocument()
    expect(screen.getByTestId('ask-conv-c3')).toHaveAccessibleDescription('أمس')
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(
      inMode(
        <ConversationList
          conversations={FOUR}
          isLoading={false}
          isError={false}
          onRetry={vi.fn()}
          activeId="c2"
          workspaceName={() => 'Legal'}
          onNew={vi.fn()}
          onOpen={vi.fn()}
        />,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })

  it.each(['loading', 'error', 'empty'] as const)('has no axe violations while %s', async (state) => {
    const { container } = render(
      <ConversationList
        conversations={[]}
        isLoading={state === 'loading'}
        isError={state === 'error'}
        onRetry={vi.fn()}
        activeId={null}
        workspaceName={() => 'Legal'}
        onNew={vi.fn()}
        onOpen={vi.fn()}
      />,
    )
    await expectNoAxeViolations(container)
  })
})
