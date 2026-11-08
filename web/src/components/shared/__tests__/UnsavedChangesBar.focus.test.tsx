import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { UnsavedChangesBar } from '@/components/shared/UnsavedChangesBar'

type Props = Parameters<typeof UnsavedChangesBar>[0]

function props(over: Partial<Props> = {}): Props {
  return { state: 'dirty', onSave: vi.fn(), onDiscard: vi.fn(), onDismiss: vi.fn(), ...over }
}

// jsdom proves the order of focus calls, not what a browser does when a focused button goes
// disabled or is removed: the Playwright checks in the task report cover that.
describe('<UnsavedChangesBar> focus', () => {
  it('never takes focus when it appears', () => {
    const tree = (state: Props['state']) => (
      <>
        <input aria-label="name" />
        <UnsavedChangesBar {...props({ state })} />
      </>
    )
    const { rerender } = render(tree('hidden'))
    screen.getByLabelText('name').focus()
    rerender(tree('dirty'))
    expect(screen.getByRole('region')).toBeInTheDocument()
    expect(screen.getByLabelText('name')).toHaveFocus()
  })

  it('moves focus from a focused Save to Dismiss when the bar turns to saved', async () => {
    const user = userEvent.setup()
    const { rerender } = render(<UnsavedChangesBar {...props()} />)
    await user.tab() // Discard
    await user.tab() // Save
    expect(screen.getByTestId('unsaved-save')).toHaveFocus()
    rerender(<UnsavedChangesBar {...props({ state: 'saved' })} />)
    expect(screen.getByRole('button', { name: 'Dismiss' })).toHaveFocus()
  })

  it('holds focus on the bar while saving, then hands it to Dismiss (never <body>)', async () => {
    const user = userEvent.setup()
    const { rerender } = render(<UnsavedChangesBar {...props()} />)
    await user.tab()
    await user.tab()
    rerender(<UnsavedChangesBar {...props({ state: 'saving' })} />)
    expect(screen.getByRole('region', { name: 'Unsaved changes' })).toHaveFocus()
    rerender(<UnsavedChangesBar {...props({ state: 'saved' })} />)
    expect(screen.getByRole('button', { name: 'Dismiss' })).toHaveFocus()
  })

  it('gives focus back to Save when the save fails', async () => {
    const user = userEvent.setup()
    const { rerender } = render(<UnsavedChangesBar {...props()} />)
    await user.tab()
    await user.tab()
    rerender(<UnsavedChangesBar {...props({ state: 'saving' })} />)
    rerender(<UnsavedChangesBar {...props({ error: 'Nope' })} />)
    expect(screen.getByTestId('unsaved-save')).toHaveFocus()
  })

  it('leaves focus alone when Save did not have it', () => {
    const { rerender } = render(
      <>
        <input aria-label="name" />
        <UnsavedChangesBar {...props()} />
      </>,
    )
    screen.getByLabelText('name').focus()
    for (const state of ['saving', 'saved'] as const) {
      rerender(
        <>
          <input aria-label="name" />
          <UnsavedChangesBar {...props({ state })} />
        </>,
      )
      expect(screen.getByLabelText('name')).toHaveFocus()
    }
  })

  it('does not pull focus back from a field the user moved to during the save', async () => {
    const user = userEvent.setup()
    const tree = (state: Props['state']) => (
      <>
        <input aria-label="name" />
        <UnsavedChangesBar {...props({ state })} />
      </>
    )
    const { rerender } = render(tree('dirty'))
    await user.tab() // the input
    await user.tab() // Discard
    await user.tab() // Save
    rerender(tree('saving'))
    await user.click(screen.getByLabelText('name'))
    rerender(tree('saved'))
    expect(screen.getByLabelText('name')).toHaveFocus()
  })

  it('goes back to Save when "saved" returns to dirty while Dismiss has focus (never <body>)', async () => {
    const user = userEvent.setup()
    const { rerender } = render(<UnsavedChangesBar {...props()} />)
    await user.tab()
    await user.tab()
    rerender(<UnsavedChangesBar {...props({ state: 'saved' })} />)
    expect(screen.getByRole('button', { name: 'Dismiss' })).toHaveFocus()
    rerender(<UnsavedChangesBar {...props()} />)
    expect(screen.getByTestId('unsaved-save')).toHaveFocus()
  })

  it('does not take focus from a field when "saved" returns to dirty', async () => {
    const user = userEvent.setup()
    const tree = (state: Props['state']) => (
      <>
        <input aria-label="name" />
        <UnsavedChangesBar {...props({ state })} />
      </>
    )
    const { rerender } = render(tree('saved'))
    await user.tab() // the input
    await user.tab() // Dismiss
    await user.click(screen.getByLabelText('name'))
    rerender(tree('dirty'))
    expect(screen.getByLabelText('name')).toHaveFocus()
  })

  it('still parks focus when the bar hides after a click on its padding focused the bar', async () => {
    const user = userEvent.setup()
    const { container, rerender } = render(<UnsavedChangesBar {...props()} />)
    await user.click(screen.getByRole('region'))
    expect(screen.getByRole('region')).toHaveFocus()
    rerender(<UnsavedChangesBar {...props({ state: 'hidden' })} />)
    expect(container).toHaveFocus()
  })

  it('keeps Save as the held control while the bar itself is parked for a save', async () => {
    const user = userEvent.setup()
    const { rerender } = render(<UnsavedChangesBar {...props()} />)
    await user.tab()
    await user.tab()
    rerender(<UnsavedChangesBar {...props({ state: 'saving' })} />)
    expect(screen.getByRole('region')).toHaveFocus()
    rerender(<UnsavedChangesBar {...props()} />)
    expect(screen.getByTestId('unsaved-save')).toHaveFocus()
  })

  it('parks focus on the parent when it hides with Dismiss focused, and drops the tabindex after', async () => {
    const user = userEvent.setup()
    const { container, rerender } = render(<UnsavedChangesBar {...props({ state: 'saved' })} />)
    await user.tab()
    expect(screen.getByRole('button', { name: 'Dismiss' })).toHaveFocus()
    rerender(<UnsavedChangesBar {...props({ state: 'hidden' })} />)
    expect(container).toHaveFocus()
    expect(container).toHaveAttribute('tabindex', '-1')
    await user.tab()
    expect(container).not.toHaveAttribute('tabindex')
  })

  it('keeps out of the way when the caller already moved focus before hiding', async () => {
    const user = userEvent.setup()
    const { rerender } = render(
      <>
        <h2 tabIndex={-1}>Profile</h2>
        <UnsavedChangesBar {...props()} />
      </>,
    )
    await user.tab()
    expect(screen.getByRole('button', { name: 'Discard' })).toHaveFocus()
    screen.getByRole('heading').focus() // the caller's onDiscard
    rerender(
      <>
        <h2 tabIndex={-1}>Profile</h2>
        <UnsavedChangesBar {...props({ state: 'hidden' })} />
      </>,
    )
    expect(screen.getByRole('heading')).toHaveFocus()
  })
})
