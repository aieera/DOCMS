import { useState } from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/shadcn/sheet'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

// Sheet (spec 6.26): `start` and `end` are the logical sides, with a width in
// px and an opt-out of the default padding; `left` and `right` stay exactly as
// the seven current callers use them.

type ContentProps = React.ComponentProps<typeof SheetContent>

function OpenSheet({ onOpenChange = () => {}, ...props }: ContentProps & { onOpenChange?: (o: boolean) => void }) {
  return (
    <Sheet open onOpenChange={onOpenChange}>
      <SheetContent {...props}>
        <SheetHeader>
          <SheetTitle>Versions</SheetTitle>
          <SheetDescription>Earlier copies of this file.</SheetDescription>
        </SheetHeader>
        <p>Body</p>
      </SheetContent>
    </Sheet>
  )
}

describe('<SheetContent> logical sides', () => {
  it('end: pinned to the inline end with an inline-start border, the width inline and unpadded on request', () => {
    render(<OpenSheet side="end" width={460} padded={false} />)
    const sheet = screen.getByRole('dialog')
    expect(sheet).toHaveClass('inset-y-0', 'end-0', 'h-full', 'border-s', 'max-w-full', 'p-0')
    expect(sheet).not.toHaveClass('start-0')
    expect(sheet).not.toHaveClass('p-6')
    expect(sheet.style.width).toBe('460px')
  })

  it('end: slides from the inline end — physical right in LTR, left under rtl', () => {
    render(<OpenSheet side="end" />)
    const sheet = screen.getByRole('dialog')
    expect(sheet).toHaveClass(
      'data-[state=open]:slide-in-from-right', 'data-[state=closed]:slide-out-to-right',
      'rtl:data-[state=open]:slide-in-from-left', 'rtl:data-[state=closed]:slide-out-to-left',
    )
  })

  it('start: pinned to the inline start with an inline-end border', () => {
    render(<OpenSheet side="start" />)
    const sheet = screen.getByRole('dialog')
    expect(sheet).toHaveClass('inset-y-0', 'start-0', 'h-full', 'border-e', 'max-w-full')
    expect(sheet).not.toHaveClass('end-0')
  })

  it('start: slides from the inline start — physical left in LTR, right under rtl', () => {
    render(<OpenSheet side="start" />)
    const sheet = screen.getByRole('dialog')
    expect(sheet).toHaveClass(
      'data-[state=open]:slide-in-from-left', 'data-[state=closed]:slide-out-to-left',
      'rtl:data-[state=open]:slide-in-from-right', 'rtl:data-[state=closed]:slide-out-to-right',
    )
  })

  it.each(['start', 'end'] as const)('%s: width defaults to 400px and the padding to p-6', (side) => {
    render(<OpenSheet side={side} />)
    const sheet = screen.getByRole('dialog')
    expect(sheet.style.width).toBe('400px')
    expect(sheet).toHaveClass('p-6', 'bg-background', 'shadow-lg')
    expect(sheet).not.toHaveClass('p-0')
  })

  it.each(['start', 'end'] as const)('%s: the inline width wins over a width class, and a caller style merges (caller keys win)', (side) => {
    render(<OpenSheet side={side} width={280} className="w-3/4" style={{ height: '50%', width: '320px' }} />)
    const sheet = screen.getByRole('dialog')
    // width={280} is set, then the caller's style replaces just the keys it names.
    expect(sheet.style.width).toBe('320px')
    expect(sheet.style.height).toBe('50%')
  })

  it.each(['start', 'end'] as const)('%s: a width prop alone sets only the width', (side) => {
    render(<OpenSheet side={side} width={720} style={{ zIndex: 70 }} />)
    const sheet = screen.getByRole('dialog')
    expect(sheet.style.width).toBe('720px')
    expect(sheet.style.zIndex).toBe('70')
  })

  it('the close button is a ghost 32px button named Close at the inline end', () => {
    render(<OpenSheet side="end" />)
    const close = screen.getByRole('button', { name: 'Close' })
    expect(close).toHaveClass('h-8', 'w-8', 'absolute', 'end-4', 'top-4', 'text-foreground')
    expect(close).not.toHaveClass('bg-primary')
  })

  it('the overlay is bg-black/50', () => {
    render(<OpenSheet side="end" />)
    const overlay = document.body.querySelector('[data-state="open"].fixed.inset-0')
    expect(overlay).not.toBeNull()
    expect(overlay).toHaveClass('bg-black/50')
  })

  it('closes on Escape', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    render(<OpenSheet side="end" onOpenChange={onOpenChange} />)
    await user.keyboard('{Escape}')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('closes from the close button', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    render(<OpenSheet side="start" onOpenChange={onOpenChange} />)
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it.each(AXE_MODES)('the open sheet has no axe violations in %s', async (mode) => {
    render(inMode(<OpenSheet side="end" width={460} padded={false} />, mode))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    // Portalled to <body>, so axe runs there rather than on the render container.
    await expectNoAxeViolations(document.body)
  })
})

describe('<SheetContent> left, right, top and bottom (current callers)', () => {
  it('right is the default and keeps its classes', () => {
    render(<OpenSheet />)
    const sheet = screen.getByRole('dialog')
    expect(sheet).toHaveClass(
      'inset-y-0', 'end-0', 'h-full', 'w-3/4', 'sm:max-w-sm', 'p-6',
      'data-[state=open]:slide-in-from-right', 'data-[state=closed]:slide-out-to-right',
    )
    expect(sheet.style.width).toBe('')
  })

  it('left keeps its classes', () => {
    render(<OpenSheet side="left" />)
    const sheet = screen.getByRole('dialog')
    expect(sheet).toHaveClass(
      'inset-y-0', 'start-0', 'h-full', 'w-3/4', 'sm:max-w-sm',
      'data-[state=open]:slide-in-from-left', 'data-[state=closed]:slide-out-to-left',
    )
    expect(sheet).not.toHaveClass('border-e')
    expect(sheet.style.width).toBe('')
  })

  it('an explicit side="right" with caller classes still merges them', () => {
    render(<OpenSheet side="right" className="flex w-full max-w-2xl flex-col gap-0 p-0 sm:max-w-2xl" />)
    const sheet = screen.getByRole('dialog')
    expect(sheet).toHaveClass('flex', 'w-full', 'max-w-2xl', 'sm:max-w-2xl', 'p-0')
    expect(sheet).not.toHaveClass('w-3/4')
    expect(sheet).not.toHaveClass('p-6')
  })

  it.each(['top', 'bottom'] as const)('%s keeps its classes', (side) => {
    render(<OpenSheet side={side} />)
    const sheet = screen.getByRole('dialog')
    expect(sheet).toHaveClass('inset-x-0', `${side}-0`, `data-[state=open]:slide-in-from-${side}`)
  })

  it('padded={false} also drops the padding on a physical side', () => {
    render(<OpenSheet side="right" padded={false} />)
    const sheet = screen.getByRole('dialog')
    expect(sheet).toHaveClass('p-0')
    expect(sheet).not.toHaveClass('p-6')
  })

  it('does not leak the width and padded props onto the DOM node', () => {
    render(<OpenSheet side="end" width={460} padded={false} />)
    const sheet = screen.getByRole('dialog')
    expect(sheet).not.toHaveAttribute('width')
    expect(sheet).not.toHaveAttribute('padded')
  })
})

// Focus return: a controlled Sheet has no Trigger, which is the only thing
// Radix puts focus back on, so SheetContent does it itself.
function Controlled({
  showOpener = true,
  side = 'end',
  contentProps,
}: {
  showOpener?: boolean
  side?: ContentProps['side']
  contentProps?: Partial<ContentProps>
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      {showOpener && <button type="button" onClick={() => setOpen(true)}>Open it</button>}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side={side} {...contentProps}>
          <SheetTitle>Versions</SheetTitle>
          <SheetDescription>Earlier copies of this file.</SheetDescription>
        </SheetContent>
      </Sheet>
    </>
  )
}

describe('<SheetContent> focus return', () => {
  it.each(['start', 'end', 'right', 'left'] as const)('%s: returns focus to the opener on Escape', async (side) => {
    const user = userEvent.setup()
    render(<Controlled side={side} />)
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

  it('does nothing, and does not throw, when the opener left the page while the sheet was open', async () => {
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

  it('returns focus to the opener even when a child has autoFocus', async () => {
    const user = userEvent.setup()
    function AutoFocused() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>Open it</button>
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetContent side="end">
              <SheetTitle>Versions</SheetTitle>
              <SheetDescription>Earlier copies of this file.</SheetDescription>
              <input aria-label="Filter" autoFocus />
            </SheetContent>
          </Sheet>
        </>
      )
    }
    render(<AutoFocused />)
    const opener = screen.getByRole('button', { name: 'Open it' })
    await user.click(opener)
    expect(screen.getByRole('textbox', { name: 'Filter' })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(opener).toHaveFocus()
  })

  it('with a SheetTrigger, focus ends on the trigger exactly once', async () => {
    const user = userEvent.setup()
    render(
      <Sheet>
        <SheetTrigger asChild><button type="button">Open it</button></SheetTrigger>
        <SheetContent side="end">
          <SheetTitle>Versions</SheetTitle>
          <SheetDescription>Earlier copies of this file.</SheetDescription>
        </SheetContent>
      </Sheet>,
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
