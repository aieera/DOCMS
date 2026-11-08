import { useState } from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { ConfirmDialog } from '@/components/ui/shadcn/confirm-dialog'
import { TypedConfirmDialog } from '@/components/ui/shadcn/typed-confirm-dialog'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

// ConfirmDialog is the AlertDialog frame of spec 6.24: a 440px card centred
// with `inset-x-0 mx-auto` (no horizontal translate, so it centres the same
// way under RTL), Cancel then the action, Cancel focused on open.

type HarnessProps = Partial<React.ComponentProps<typeof ConfirmDialog>> & {
  startOpen?: boolean
}

// A real opener: the dialog is controlled, so the test owns the open state the
// way every one of the 34 callers does.
function Harness({ startOpen = false, onOpenChange, ...props }: HarnessProps) {
  const [open, setOpen] = useState(startOpen)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Open it</button>
      <ConfirmDialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          onOpenChange?.(next)
        }}
        title="Delete 2 files?"
        description="They move to the trash."
        confirmLabel="Delete"
        onConfirm={() => {}}
        {...props}
      />
    </>
  )
}

describe('<ConfirmDialog>', () => {
  it('is a 440px frame centred without a horizontal translate', () => {
    render(<Harness startOpen destructive />)
    const dialog = screen.getByRole('alertdialog')
    expect(dialog).toHaveClass(
      'fixed', 'inset-x-0', 'top-1/2', 'z-50', 'mx-auto', '-translate-y-1/2',
      'w-[calc(100vw-32px)]', 'max-w-[440px]', 'rounded-[14px]', 'border', 'bg-background', 'p-6', 'shadow-lg',
    )
    expect(dialog).not.toHaveClass('-translate-x-1/2')
    expect(dialog).not.toHaveClass('start-1/2')
    // The enter animation replaces the element's own transform, so the only
    // slide allowed is the vertical one that matches the resting -translate-y-1/2.
    expect(dialog.className).not.toMatch(/slide-(in|out)-(from|to)-(left|right)/)
  })

  it('styles the title, description, header and footer to the spec metrics', () => {
    render(<Harness startOpen />)
    const dialog = screen.getByRole('alertdialog')
    expect(within(dialog).getByText('Delete 2 files?')).toHaveClass('text-lg', 'leading-6', 'font-semibold')
    const description = within(dialog).getByText('They move to the trash.')
    expect(description).toHaveClass('text-sm', 'text-muted-foreground')
    const header = description.parentElement as HTMLElement
    expect(header).toHaveClass('flex', 'flex-col', 'gap-2', 'text-start')
    const footer = within(dialog).getByRole('button', { name: 'Cancel' }).parentElement as HTMLElement
    expect(footer).toHaveClass('mt-5', 'flex', 'flex-wrap', 'justify-end', 'gap-2')
    expect(footer).toContainElement(within(dialog).getByRole('button', { name: 'Delete' }))
  })

  it('puts Cancel before the action, outline then primary', () => {
    render(<Harness startOpen />)
    const dialog = screen.getByRole('alertdialog')
    const buttons = within(dialog).getAllByRole('button')
    expect(buttons.map((b) => b.textContent)).toEqual(['Cancel', 'Delete'])
    expect(buttons[0]).toHaveClass('border', 'bg-outline-bg')
    expect(buttons[1]).toHaveClass('bg-primary')
  })

  it('gives a destructive action the destructive variant', () => {
    render(<Harness startOpen destructive />)
    const action = screen.getByRole('button', { name: 'Delete' })
    expect(action).toHaveClass('bg-destructive', 'text-destructive-foreground')
    expect(action).not.toHaveClass('bg-primary')
  })

  it('focuses Cancel, not the action, when it opens', async () => {
    const user = userEvent.setup()
    render(<Harness destructive />)
    await user.click(screen.getByRole('button', { name: 'Open it' }))
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    expect(screen.getByRole('button', { name: 'Delete' })).not.toHaveFocus()
  })

  it('asks to close on Escape', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    render(<Harness startOpen onOpenChange={onOpenChange} />)
    await user.keyboard('{Escape}')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('returns focus to the opener when it closes', async () => {
    const user = userEvent.setup()
    render(<Harness destructive />)
    const opener = screen.getByRole('button', { name: 'Open it' })
    await user.click(opener)
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
  })

  it('returns focus to the opener after Cancel is clicked too', async () => {
    const user = userEvent.setup()
    render(<Harness destructive />)
    const opener = screen.getByRole('button', { name: 'Open it' })
    await user.click(opener)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
  })

  it('labels the Cancel button from cancelLabel', () => {
    render(<Harness startOpen cancelLabel="Keep" />)
    expect(screen.getByRole('button', { name: 'Keep' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument()
  })

  it('renders a node description, wired as the dialog description', () => {
    render(<Harness startOpen description={<p>Two <strong>files</strong></p>} />)
    const dialog = screen.getByRole('alertdialog')
    expect(within(dialog).getByText('files').tagName).toBe('STRONG')
    expect(dialog).toHaveAccessibleDescription('Two files')
  })

  it('runs onConfirm and stays open until the caller closes it', async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn()
    const onOpenChange = vi.fn()
    render(<Harness startOpen onConfirm={onConfirm} onOpenChange={onOpenChange} />)
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
  })

  it('disables both buttons while loading', () => {
    render(<Harness startOpen loading />)
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled()
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    render(inMode(<Harness startOpen destructive description={<p>Two <strong>files</strong></p>} />, mode))
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    // The dialog is portalled to <body>, so axe runs there rather than on the
    // render container.
    await expectNoAxeViolations(document.body)
  })
})

// TypedConfirmDialog focuses its field on open (not Cancel), and still gives
// focus back to the opener. The field is focused from onOpenAutoFocus, not
// `autoFocus`, which fires during commit and makes Radix skip that event.
function TypedHarness(props: Partial<React.ComponentProps<typeof TypedConfirmDialog>>) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Open it</button>
      <TypedConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Delete workspace?"
        description="Soft-deletes the workspace."
        expectedValue="Sales reports"
        destructive
        onConfirm={() => {}}
        {...props}
      />
    </>
  )
}

describe('<TypedConfirmDialog> focus', () => {
  it('focuses the field when it opens', async () => {
    const user = userEvent.setup()
    render(<TypedHarness />)
    await user.click(screen.getByRole('button', { name: 'Open it' }))
    expect(screen.getByTestId('typed-confirm-input')).toHaveFocus()
    expect(screen.getByRole('button', { name: 'Cancel' })).not.toHaveFocus()
  })

  it('returns focus to the opener on Escape', async () => {
    const user = userEvent.setup()
    render(<TypedHarness />)
    const opener = screen.getByRole('button', { name: 'Open it' })
    await user.click(opener)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
  })

  it('returns focus to the opener when Cancel is clicked', async () => {
    const user = userEvent.setup()
    render(<TypedHarness />)
    const opener = screen.getByRole('button', { name: 'Open it' })
    await user.click(opener)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
  })
})

// A page whose confirm removes the very control that opened the dialog has nowhere to
// give focus back to. onCloseAutoFocus lets it say where focus goes instead (Radix's
// contract: preventDefault takes focus over; otherwise the opener is refocused).
describe('onCloseAutoFocus', () => {
  it.each([
    ['ConfirmDialog', (onCloseAutoFocus: (e: Event) => void) => <Harness onCloseAutoFocus={onCloseAutoFocus} />],
    ['TypedConfirmDialog', (onCloseAutoFocus: (e: Event) => void) => <TypedHarness onCloseAutoFocus={onCloseAutoFocus} />],
  ])('%s: runs the caller’s handler on close, and preventDefault keeps focus off the opener', async (_name, ui) => {
    const user = userEvent.setup()
    const onClose = vi.fn((event: Event) => event.preventDefault())
    render(ui(onClose))
    const opener = screen.getByRole('button', { name: 'Open it' })
    await user.click(opener)
    await user.keyboard('{Escape}')

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(opener).not.toHaveFocus()
  })

  it.each([
    ['ConfirmDialog', (onCloseAutoFocus: (e: Event) => void) => <Harness onCloseAutoFocus={onCloseAutoFocus} />],
    ['TypedConfirmDialog', (onCloseAutoFocus: (e: Event) => void) => <TypedHarness onCloseAutoFocus={onCloseAutoFocus} />],
  ])('%s: leaves the opener refocused when the handler does not prevent the default', async (_name, ui) => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(ui(onClose))
    const opener = screen.getByRole('button', { name: 'Open it' })
    await user.click(opener)
    await user.keyboard('{Escape}')

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(opener).toHaveFocus()
  })
})
