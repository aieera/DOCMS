import { describe, it, expect, vi } from 'vitest'
import { useState } from 'react'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/shadcn/dialog'
import { Dialog as ShimDialog } from '@/components/ui/Dialog'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

// The base dialog (spec 6.24) takes the ConfirmDialog frame plus a `width`
// (440 | 480 | 560). `ui/Dialog.tsx` is the compat shim over it: sm and md map
// to a width, the three larger sizes keep their old max-w-* (deviation 7).

function Open({ children, ...props }: React.ComponentProps<typeof DialogContent>) {
  return (
    <Dialog open onOpenChange={() => {}}>
      <DialogContent {...props}>
        <DialogHeader>
          <DialogTitle>Rename file</DialogTitle>
          <DialogDescription>Pick a new name.</DialogDescription>
        </DialogHeader>
        {children}
        <DialogFooter>
          <button type="button">Save</button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

describe('<DialogContent>', () => {
  it('defaults to a 440px frame', () => {
    render(<Open />)
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveClass('w-[calc(100vw-32px)]', 'max-w-[440px]')
  })

  it.each([440, 480, 560] as const)('width={%i} sets the matching max-w-[<width>px]', (width) => {
    render(<Open width={width} />)
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveClass(`max-w-[${width}px]`)
    for (const other of [440, 480, 560].filter((w) => w !== width)) {
      expect(dialog).not.toHaveClass(`max-w-[${other}px]`)
    }
  })

  it('lets a caller className max-w-* win over the width', () => {
    render(<Open className="max-w-2xl" />)
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveClass('max-w-2xl')
    expect(dialog).not.toHaveClass('max-w-[440px]')
  })

  it('is centred with inset-x-0 mx-auto and no horizontal translate', () => {
    render(<Open />)
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveClass(
      'fixed', 'inset-x-0', 'mx-auto', 'top-1/2', '-translate-y-1/2', 'z-50',
      'rounded-[14px]', 'border', 'bg-background', 'p-6', 'shadow-lg',
    )
    expect(dialog).not.toHaveClass('start-1/2')
    expect(dialog).not.toHaveClass('-translate-x-1/2')
    expect(dialog.className).not.toMatch(/slide-(in|out)-(from|to)-(left|right)/)
    // Fade and zoom stay.
    expect(dialog).toHaveClass('data-[state=open]:fade-in-0', 'data-[state=open]:zoom-in-95')
  })

  it('keeps the grid and the min-w-0 guard that stops a long string tearing the dialog', () => {
    render(<Open />)
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveClass('grid', 'gap-4', '[&>*]:min-w-0')
  })

  it('has a ghost 32px close button named Close at the inline end', async () => {
    render(<Open />)
    const close = screen.getByRole('button', { name: 'Close' })
    expect(close).toHaveClass('h-8', 'w-8', 'absolute', 'end-4', 'top-4', 'text-foreground')
    expect(close).not.toHaveClass('bg-primary')
  })

  it('closes from the close button', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    render(
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogTitle>T</DialogTitle>
          <DialogDescription>D</DialogDescription>
        </DialogContent>
      </Dialog>,
    )
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('hideCloseButton removes the built-in close button', () => {
    render(<Open hideCloseButton />)
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument()
  })

  // QA 2026-11-07: one unbroken file name in a description ran past the card, 1,900px wide in a 480px dialog.
  it('wraps a long unbroken string in the description', () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>T</DialogTitle>
          <DialogDescription>{'a'.repeat(255)}</DialogDescription>
        </DialogContent>
      </Dialog>,
    )
    expect(screen.getByText('a'.repeat(255))).toHaveClass('[overflow-wrap:anywhere]')
  })

  it('styles header, title, description and footer like the alert dialog', () => {
    render(<Open />)
    const dialog = screen.getByRole('dialog')
    const title = within(dialog).getByText('Rename file')
    expect(title).toHaveClass('text-lg', 'leading-6', 'font-semibold')
    expect(title).not.toHaveClass('leading-none')
    expect(within(dialog).getByText('Pick a new name.')).toHaveClass('text-sm', 'text-muted-foreground')
    expect(title.parentElement).toHaveClass('flex', 'flex-col', 'gap-2', 'text-start')
    // mt-1 plus the content grid's gap-4 = the alert dialog's 20px (mt-5) above the footer.
    const footer = within(dialog).getByRole('button', { name: 'Save' }).parentElement
    expect(footer).toHaveClass('mt-1', 'flex', 'flex-wrap', 'justify-end', 'gap-2')
    expect(footer).not.toHaveClass('mt-5')
  })

  it('merges a caller className on the header (WorkspaceSettingsDialog passes text-start and borders)', () => {
    render(
      <Dialog open onOpenChange={() => {}}>
        <DialogContent>
          <DialogHeader className="border-b border-border px-6 py-4">
            <DialogTitle>T</DialogTitle>
            <DialogDescription>D</DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>,
    )
    expect(screen.getByText('T').parentElement).toHaveClass('border-b', 'px-6', 'py-4', 'gap-2')
  })

  it.each(AXE_MODES)('the open dialog has no axe violations in %s', async (mode) => {
    render(inMode(<Open width={480}><p>Body text.</p></Open>, mode))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    // Portalled to <body>, so axe runs there rather than on the render container.
    await expectNoAxeViolations(document.body)
  })
})

// Focus return: a controlled Dialog has no Trigger, which is the only thing
// Radix puts focus back on, so DialogContent does it itself.
function Controlled({
  showOpener = true,
  contentProps,
}: {
  showOpener?: boolean
  contentProps?: Partial<React.ComponentProps<typeof DialogContent>>
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      {showOpener && <button type="button" onClick={() => setOpen(true)}>Open it</button>}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent {...contentProps}>
          <DialogTitle>Rename file</DialogTitle>
          <DialogDescription>Pick a new name.</DialogDescription>
          <button type="button">Inside</button>
        </DialogContent>
      </Dialog>
    </>
  )
}

describe('<DialogContent> focus return', () => {
  it('returns focus to the opener on Escape', async () => {
    const user = userEvent.setup()
    render(<Controlled />)
    const opener = screen.getByRole('button', { name: 'Open it' })
    await user.click(opener)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(opener).not.toHaveFocus()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
  })

  it('returns focus to the opener when the close button is used', async () => {
    const user = userEvent.setup()
    render(<Controlled />)
    const opener = screen.getByRole('button', { name: 'Open it' })
    await user.click(opener)
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
  })

  it('does nothing, and does not throw, when the opener left the page while the dialog was open', async () => {
    const user = userEvent.setup()
    const { rerender } = render(<Controlled />)
    await user.click(screen.getByRole('button', { name: 'Open it' }))
    rerender(<Controlled showOpener={false} />)
    expect(screen.queryByRole('button', { name: 'Open it' })).not.toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(document.body).toHaveFocus()
  })

  it('leaves focus alone when the caller handles onCloseAutoFocus with preventDefault', async () => {
    const user = userEvent.setup()
    const onCloseAutoFocus = vi.fn((e: Event) => e.preventDefault())
    render(<Controlled contentProps={{ onCloseAutoFocus }} />)
    const opener = screen.getByRole('button', { name: 'Open it' })
    await user.click(opener)
    await user.keyboard('{Escape}')
    expect(onCloseAutoFocus).toHaveBeenCalledTimes(1)
    expect(opener).not.toHaveFocus()
  })

  it('runs the caller onOpenAutoFocus, and a preventDefault there keeps the focus it set', async () => {
    const user = userEvent.setup()
    function Custom() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>Open it</button>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent
              onOpenAutoFocus={(e) => {
                e.preventDefault()
                document.getElementById('field')?.focus()
              }}
            >
              <DialogTitle>T</DialogTitle>
              <DialogDescription>D</DialogDescription>
              <input id="field" aria-label="Name" />
            </DialogContent>
          </Dialog>
        </>
      )
    }
    render(<Custom />)
    const opener = screen.getByRole('button', { name: 'Open it' })
    await user.click(opener)
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(opener).toHaveFocus()
  })

  it('returns focus to the opener even when a child has autoFocus', async () => {
    const user = userEvent.setup()
    function AutoFocused() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>Open it</button>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent>
              <DialogTitle>T</DialogTitle>
              <DialogDescription>D</DialogDescription>
              <input aria-label="Name" autoFocus />
            </DialogContent>
          </Dialog>
        </>
      )
    }
    render(<AutoFocused />)
    const opener = screen.getByRole('button', { name: 'Open it' })
    await user.click(opener)
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(opener).toHaveFocus()
  })

  it('with a DialogTrigger, focus ends on the trigger exactly once', async () => {
    const user = userEvent.setup()
    render(
      <Dialog>
        <DialogTrigger asChild><button type="button">Open it</button></DialogTrigger>
        <DialogContent>
          <DialogTitle>T</DialogTitle>
          <DialogDescription>D</DialogDescription>
        </DialogContent>
      </Dialog>,
    )
    const trigger = screen.getByRole('button', { name: 'Open it' })
    await user.click(trigger)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    const onFocus = vi.fn()
    trigger.addEventListener('focus', onFocus)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
    expect(onFocus).toHaveBeenCalledTimes(1)
  })
})

describe('ui/Dialog shim', () => {
  function Shim(props: Partial<React.ComponentProps<typeof ShimDialog>>) {
    return (
      <ShimDialog open onOpenChange={() => {}} title="Share" description="Who can see it." {...props}>
        <p>Body</p>
      </ShimDialog>
    )
  }

  it('size sm is a 440 frame', () => {
    render(<Shim size="sm" />)
    expect(screen.getByRole('dialog')).toHaveClass('max-w-[440px]')
  })

  it('the default size (md) is a 480 frame', () => {
    render(<Shim />)
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveClass('max-w-[480px]')
    expect(dialog).not.toHaveClass('max-w-[440px]')
  })

  it.each([
    ['lg', 'max-w-2xl'],
    ['xl', 'max-w-4xl'],
    ['full', 'max-w-[90vw]'],
  ] as const)('size %s keeps %s and no fixed width', (size, cls) => {
    render(<Shim size={size} />)
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveClass(cls)
    expect(dialog.className).not.toMatch(/max-w-\[(440|480|560)px\]/)
  })

  it('still renders the title and description and wires them to the dialog', () => {
    render(<Shim />)
    const dialog = screen.getByRole('dialog', { name: 'Share' })
    expect(dialog).toHaveAccessibleDescription('Who can see it.')
  })

  it('without a description opts out of aria-describedby', () => {
    render(<Shim description={undefined} />)
    expect(screen.getByRole('dialog')).not.toHaveAttribute('aria-describedby')
  })

  it('hands onCloseAutoFocus to the dialog: a caller whose opener is gone can take focus over', async () => {
    const user = userEvent.setup()
    const onCloseAutoFocus = vi.fn((e: Event) => e.preventDefault())
    function Controlled() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>Open it</button>
          <ShimDialog open={open} onOpenChange={setOpen} title="Share" onCloseAutoFocus={onCloseAutoFocus}>
            <p>Body</p>
          </ShimDialog>
        </>
      )
    }
    render(<Controlled />)
    const opener = screen.getByRole('button', { name: 'Open it' })
    await user.click(opener)
    await user.keyboard('{Escape}')
    expect(onCloseAutoFocus).toHaveBeenCalledTimes(1)
    expect(opener).not.toHaveFocus()
  })
})
