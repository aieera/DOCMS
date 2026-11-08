// What an answer cites: the sources, [n] and not-searched cases moved here from AskMessage.test.tsx
// with the logic (PF-1). QA #2 and seat Y M1 live in AssistantMessage now.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import arCommon from '../../../../public/locales/ar/common.json'
import { answer, LinkStub, turn, type LinkStubProps } from './askFixtures'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: (props: LinkStubProps) => LinkStub(props),
}))

afterEach(async () => {
  vi.useRealTimers()
  await act(async () => { await i18n.changeLanguage('en') })
})

const sources = () => screen.getByRole('list', { name: 'Sources' })

describe('AssistantMessage — sources', () => {
  it('shows only the sources the answer cites, one chip per document with all of its markers', () => {
    render(turn(answer()))
    const chips = within(sources()).getAllByRole('listitem')
    expect(chips).toHaveLength(2)
    expect(chips[0]).toHaveTextContent('[1, 2] Midnight Library.pdf pp. 3, 9')
    expect(chips[1]).toHaveTextContent('[4] cover.pdf')
    expect(screen.queryByText('qa-image.png')).not.toBeInTheDocument()
  })

  it('links a chip to its document when the workspace is known, and leaves it a focusable span otherwise', () => {
    render(turn(answer()))
    const link = within(sources()).getByRole('link', { name: /Midnight Library\.pdf/ })
    expect(link).toHaveAttribute('href', '/workspaces/ws-1/documents/d1')
    const plain = within(sources()).getByText('cover.pdf').closest('[id]') as HTMLElement
    expect(plain.tagName).toBe('SPAN')
    expect(plain).toHaveAttribute('tabindex', '-1')
  })

  it('has no Sources list for an answer that cites nothing', () => {
    render(turn(answer({ content: 'You have 3 PDFs.' })))
    expect(screen.queryByRole('list', { name: 'Sources' })).not.toBeInTheDocument()
  })

  it('labels the sources once', () => {
    render(turn(answer()))
    expect(screen.getAllByText('Sources')).toHaveLength(1)
  })

  it('makes each [n] in the answer a button that moves focus to its chip', async () => {
    const user = userEvent.setup()
    render(turn(answer()))
    const marker = screen.getByRole('button', { name: 'Source 4: ⁨cover.pdf⁩' })
    expect(marker).toHaveTextContent('[4]')
    expect(marker).toHaveAttribute('dir', 'ltr')
    await user.click(marker)
    const chip = within(sources()).getByText('cover.pdf').closest('[id]') as HTMLElement
    expect(chip).toHaveFocus()
    expect(chip).toHaveAttribute('data-highlighted', 'true')

    await user.click(screen.getAllByRole('button', { name: /^Source 2:/ })[0])
    const link = within(sources()).getByRole('link', { name: /Midnight Library\.pdf/ })
    expect(link).toHaveFocus()
  })

  it.each([
    ['slides to the source', false, 'smooth'],
    ['jumps to the source under reduced motion', true, 'auto'],
  ])('%s', async (_name, reduced, behavior) => {
    const media = vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: reduced, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }) as unknown as MediaQueryList)
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {})
    render(turn(answer()))
    fireEvent.click(screen.getByRole('button', { name: /^Source 4:/ }))
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest', behavior })
    media.mockRestore()
    scroll.mockRestore()
  })

  it('drops the highlight after 1600 ms', () => {
    vi.useFakeTimers()
    render(turn(answer()))
    fireEvent.click(screen.getByRole('button', { name: /^Source 4:/ }))
    const chip = within(sources()).getByText('cover.pdf').closest('[id]') as HTMLElement
    expect(chip).toHaveAttribute('data-highlighted', 'true')
    act(() => { vi.advanceTimersByTime(1599) })
    expect(chip).toHaveAttribute('data-highlighted', 'true')
    act(() => { vi.advanceTimersByTime(1) })
    expect(chip).not.toHaveAttribute('data-highlighted')
  })

  it('keeps a marker with no source as plain text', () => {
    render(turn(answer({ content: 'See [7].' })))
    expect(screen.queryByRole('button', { name: /Source 7/ })).not.toBeInTheDocument()
    expect(screen.getByText('See [7].')).toBeInTheDocument()
  })

  // Seat Y M1: markers are read from the parsed text, and only when renderMarker is wired.
  it('reads markers from the parsed text: never from code or a link, and a comma list is two', () => {
    render(turn(answer({
      content: 'Use `arr[1]` and [a link [4]](https://example.com), as [1, 2] say.',
    })))
    expect(screen.getByText('arr[1]').tagName).toBe('CODE')
    expect(within(screen.getByRole('link', { name: /a link/ })).queryByRole('button')).not.toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^Source \d/ }).map((b) => b.textContent)).toEqual(['[1]', '[2]'])
  })
})

describe('AssistantMessage — documents that were not searched', () => {
  it('says how many documents had no searchable text when the count is above zero', () => {
    const { rerender } = render(turn(answer({ notSearched: 2 })))
    expect(screen.getByRole('note')).toHaveTextContent("2 documents weren't searched (no searchable text yet).")
    expect(screen.getByTestId('ask-not-searched')).toBe(screen.getByRole('note'))
    rerender(turn(answer({ notSearched: 1 })))
    expect(screen.getByRole('note')).toHaveTextContent("1 document wasn't searched (no searchable text yet).")
  })

  it('says nothing for zero or no count (a reloaded conversation has none)', () => {
    const { rerender } = render(turn(answer({ notSearched: 0 })))
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
    rerender(turn(answer()))
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
  })

  it('reads in Arabic with the plural forms', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    const { rerender } = render(turn(answer({ notSearched: 2 })))
    expect(screen.getByRole('note')).toHaveTextContent('لم يُبحث في مستندين')
    rerender(turn(answer({ notSearched: 11 })))
    expect(screen.getByRole('note')).toHaveTextContent('لم يُبحث في 11 مستندًا')
    expect(screen.getByRole('list', { name: 'المصادر' })).toBeInTheDocument()
  })
})
