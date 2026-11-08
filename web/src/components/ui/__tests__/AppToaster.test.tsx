import { afterEach, describe, it, expect, vi } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { toast } from 'sonner'

import { AppToaster } from '@/components/ui/AppToaster'
import { DirectionRoot } from '@/components/layout/direction-root'
import { ThemeProvider } from '@/components/layout/theme-provider'
import { notify } from '@/lib/notify'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'

function renderToaster() {
  return render(
    <ThemeProvider>
      <DirectionRoot>
        <AppToaster />
      </DirectionRoot>
    </ThemeProvider>,
  )
}

function toaster(container: HTMLElement) {
  return container.querySelector('[data-sonner-toaster]') as HTMLElement
}

async function show(fn: () => void) {
  await act(async () => { fn() })
}

describe('<AppToaster>', () => {
  // Sonner's store is module-level, so a toast left on screen by one test
  // would be rendered by the next one.
  afterEach(async () => {
    await act(async () => { toast.dismiss() })
  })

  it('shows a notify toast', async () => {
    renderToaster()
    await show(() => notify.success('Moved'))
    expect(await screen.findByText('Moved')).toBeInTheDocument()
  })

  it('keeps plain sonner toast calls working', async () => {
    renderToaster()
    await show(() => toast.error('Legacy call site'))
    expect(await screen.findByText('Legacy call site')).toBeInTheDocument()
  })

  it('sits bottom-right in LTR with dir="ltr"', async () => {
    const { container } = renderToaster()
    await show(() => notify.success('Moved'))
    await screen.findByText('Moved')
    expect(toaster(container)).toHaveAttribute('data-x-position', 'right')
    expect(toaster(container)).toHaveAttribute('data-y-position', 'bottom')
    expect(toaster(container)).toHaveAttribute('dir', 'ltr')
  })

  it('moves to the bottom-left with dir="rtl" under Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      const { container } = renderToaster()
      await show(() => notify.success('Moved'))
      await screen.findByText('Moved')
      expect(toaster(container)).toHaveAttribute('data-x-position', 'left')
      expect(toaster(container)).toHaveAttribute('dir', 'rtl')
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })

  it('is a card, not a rich-colour toast', async () => {
    renderToaster()
    await show(() => notify.success('Moved'))
    const card = (await screen.findByText('Moved')).closest('[data-sonner-toast]') as HTMLElement
    expect(card.getAttribute('data-rich-colors')).not.toBe('true')
    expect(card).toHaveClass(
      'flex', 'gap-3', 'rounded-[14px]', 'border', 'border-border', 'bg-card',
      'py-3', 'pe-3', 'ps-4', 'shadow-lg', 'max-w-[var(--width)]',
    )
  })

  it('shows the description as a 13/18 muted line', async () => {
    renderToaster()
    await show(() => notify.warning('3 skipped', { description: 'Under legal hold' }))
    const description = await screen.findByText('Under legal hold')
    expect(description).toHaveClass('text-[13px]', 'leading-[18px]', 'text-muted-foreground')
  })

  it('draws the 16px leading icon per kind', async () => {
    renderToaster()
    await show(() => {
      notify.success('a-success')
      notify.error('a-error')
      notify.info('a-info')
      notify.warning('a-warning')
    })
    await screen.findByText('a-warning')
    const iconOf = (text: string) =>
      screen.getByText(text).closest('[data-sonner-toast]')!.querySelector('[data-icon] svg') as SVGElement
    expect(iconOf('a-success')).toHaveClass('lucide-check-circle2', 'text-chart-2', 'h-4', 'w-4')
    expect(iconOf('a-error')).toHaveClass('lucide-alert-circle', 'text-destructive', 'h-4', 'w-4')
    expect(iconOf('a-info')).toHaveClass('lucide-info', 'text-muted-foreground', 'h-4', 'w-4')
    expect(iconOf('a-warning')).toHaveClass('lucide-alert-triangle', 'text-warning-strong', 'h-4', 'w-4')
  })

  it('renders Undo as an outline sm button and runs the inverse on click', async () => {
    const onUndo = vi.fn()
    renderToaster()
    await show(() => notify.success('Deleted', { undo: { onUndo } }))
    const undo = await screen.findByRole('button', { name: 'Undo' })
    expect(undo).toHaveClass('border', 'h-8')
    await userEvent.click(undo)
    expect(onUndo).toHaveBeenCalledTimes(1)
    // Clicking the action also dismisses the toast.
    await vi.waitFor(() => expect(screen.queryByText('Deleted')).not.toBeInTheDocument())
  })

  it('renders a forward action under its own label', async () => {
    const onClick = vi.fn()
    renderToaster()
    await show(() => notify.success('Restored', { action: { label: 'Open', onClick } }))
    await userEvent.click(await screen.findByRole('button', { name: 'Open' }))
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('names the close button "Dismiss" and closes the toast with it', async () => {
    renderToaster()
    await show(() => notify.info('Heads up'))
    const close = await screen.findByRole('button', { name: 'Dismiss' })
    expect(close).toHaveClass('h-8', 'w-8')
    await userEvent.click(close)
    await vi.waitFor(() => expect(screen.queryByText('Heads up')).not.toBeInTheDocument())
  })

  it('names the close button in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      renderToaster()
      await show(() => notify.info('Heads up'))
      expect(await screen.findByRole('button', { name: arCommon.notify.dismiss })).toBeInTheDocument()
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })

  it('reports an undo that fails, without a second Undo', async () => {
    const onUndo = vi.fn().mockRejectedValue(new Error('boom'))
    renderToaster()
    await show(() => notify.success('Deleted', { undo: { onUndo } }))
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    const failure = (await screen.findByText("Couldn't undo that. Try again."))
      .closest('[data-sonner-toast]') as HTMLElement
    // The failure toast offers no action of its own (the first toast is still
    // animating out, so look inside this one rather than at the whole screen).
    expect(failure.querySelector('[data-action]')).toBeNull()
    expect(within(failure).queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
  })

  // Sonner pins the spinner with `.sonner-loading-wrapper { position: absolute;
  // inset: 0 }` and expects `[data-icon]` to be the positioned ancestor, which
  // it only guarantees in styled mode. Without `relative` the spinner lands on
  // the card's top corner. Four call sites use toast.loading (bulk delete,
  // download, move; OCR).
  it('anchors the spinner of a loading toast to its icon slot, and replaces it by id', async () => {
    renderToaster()
    let id: string | number = ''
    await show(() => { id = toast.loading('Moving 3 documents') })
    const loading = (await screen.findByText('Moving 3 documents')).closest('[data-sonner-toast]') as HTMLElement
    const slot = loading.querySelector('[data-icon]') as HTMLElement
    expect(slot).toHaveClass('relative')
    expect(slot.querySelector('.sonner-loading-wrapper')).not.toBeNull()

    await show(() => { toast.success('Moved 3 documents', { id }) })
    expect(await screen.findByText('Moved 3 documents')).toBeInTheDocument()
  })

  it('labels the toaster region "Notifications alt+T" (sonner appends the hotkey)', () => {
    renderToaster()
    expect(screen.getByRole('region', { name: 'Notifications alt+T' })).toBeInTheDocument()
  })

  it('translates the toaster region label under Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      renderToaster()
      expect(screen.getByRole('region', { name: 'الإشعارات alt+T' })).toBeInTheDocument()
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })

  describe.each(AXE_MODES)('axe (%s)', (mode) => {
    it('has no violations with a success toast and an Undo toast on screen', async () => {
      const { container } = render(
        inMode(
          <ThemeProvider>
            <DirectionRoot>
              <AppToaster />
            </DirectionRoot>
          </ThemeProvider>,
          mode,
        ),
      )
      await show(() => {
        notify.success('Moved')
        notify.success('Deleted', { undo: { onUndo: vi.fn() }, description: 'An administrator can still recover it' })
      })
      await screen.findByRole('button', { name: 'Undo' })
      await expectNoAxeViolations(container)
    })
  })
})
