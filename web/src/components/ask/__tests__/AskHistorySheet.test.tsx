import { createRef } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { AskHistorySheet } from '../AskHistorySheet'

const ui = (
  <AskHistorySheet>
    {(close) => (
      <div>
        <p>List of past questions</p>
        <button type="button" onClick={() => close()}>Open one</button>
      </div>
    )}
  </AskHistorySheet>
)

const trigger = () => screen.getByRole('button', { name: 'Past questions' })

describe('<AskHistorySheet>', () => {
  it('renders its own "Past questions" trigger, closed, with nothing of the content on the page', () => {
    render(ui)
    expect(trigger()).toBeInTheDocument()
    expect(trigger()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByText('List of past questions')).not.toBeInTheDocument()
  })

  // jsdom cannot evaluate a media query, so the breakpoint is pinned by its class; journey 62 checks it at 1100 and 1101.
  it('the trigger is hidden from 1101px up, where the list sits beside the chat', () => {
    render(ui)
    expect(trigger()).toHaveClass('min-[1101px]:hidden')
  })

  it('the trigger opens a dialog named "Past questions" holding what the render prop returned', async () => {
    render(ui)
    await userEvent.click(trigger())
    const dialog = await screen.findByRole('dialog', { name: 'Past questions' })
    expect(dialog).toHaveTextContent('List of past questions')
    // Behind a modal sheet the trigger is hidden from the accessibility tree, so it is found with `hidden`.
    expect(screen.getByRole('button', { name: 'Past questions', hidden: true })).toHaveAttribute('aria-expanded', 'true')
  })

  it('opens from the inline start, 320px wide', async () => {
    render(ui)
    await userEvent.click(trigger())
    const dialog = await screen.findByRole('dialog')
    expect(dialog.style.width).toBe('320px')
    expect(dialog).toHaveClass('start-0')
  })

  it('close() from the content closes the sheet and returns focus to the trigger', async () => {
    render(ui)
    await userEvent.click(trigger())
    await userEvent.click(await screen.findByRole('button', { name: 'Open one' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(trigger()).toHaveFocus())
  })

  it('close(element) sends focus there instead, for an action that leads somewhere else', async () => {
    render(
      <>
        <input aria-label="Composer" />
        <AskHistorySheet>
          {(close) => (
            <button type="button" onClick={() => close(screen.getByRole('textbox', { name: 'Composer', hidden: true }))}>
              Start over
            </button>
          )}
        </AskHistorySheet>
      </>,
    )
    await userEvent.click(trigger())
    await userEvent.click(await screen.findByRole('button', { name: 'Start over' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Composer' })).toHaveFocus())
    // The next close, with no element, goes back to the trigger as usual.
    await userEvent.click(trigger())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(trigger()).toHaveFocus())
  })

  // jsdom has no breakpoints, so the hidden trigger is set by hand; journey 62 rotates a real page.
  it('sends focus to fallbackFocus when the trigger is hidden: the list moved beside the chat meanwhile', async () => {
    const composer = createRef<HTMLInputElement>()
    render(
      <>
        <input ref={composer} aria-label="Composer" />
        <AskHistorySheet fallbackFocus={composer}>{() => <p>The list</p>}</AskHistorySheet>
      </>,
    )
    await userEvent.click(trigger())
    await screen.findByRole('dialog')
    screen.getByRole('button', { name: 'Past questions', hidden: true }).style.display = 'none'
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(composer.current).toHaveFocus())
  })

  it('reports its content on the page as it opens, and gone only after it has left', async () => {
    const onMountedChange = vi.fn()
    render(
      <AskHistorySheet onMountedChange={onMountedChange}>
        {(close) => <button type="button" onClick={() => close()}>Open one</button>}
      </AskHistorySheet>,
    )
    await userEvent.click(trigger())
    expect(onMountedChange.mock.calls).toEqual([[true]])
    await userEvent.click(await screen.findByRole('button', { name: 'Open one' }))
    await waitFor(() => expect(onMountedChange.mock.calls).toEqual([[true], [false]]))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('Esc closes it and focus returns to the trigger', async () => {
    render(ui)
    await userEvent.click(trigger())
    await screen.findByRole('dialog')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(trigger()).toHaveFocus())
  })

  it("the sheet's Close button closes it as well", async () => {
    render(ui)
    await userEvent.click(trigger())
    await userEvent.click(await screen.findByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('can be reopened after close()', async () => {
    render(ui)
    await userEvent.click(trigger())
    await userEvent.click(await screen.findByRole('button', { name: 'Open one' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await userEvent.click(trigger())
    expect(await screen.findByRole('dialog', { name: 'Past questions' })).toBeInTheDocument()
  })

  it.each(AXE_MODES)('has no axe violations in %s, closed and open', async (mode) => {
    const { container } = render(inMode(ui, mode))
    await expectNoAxeViolations(container)
    await userEvent.click(trigger())
    const dialog = await screen.findByRole('dialog')
    await expectNoAxeViolations(dialog)
  })
})
