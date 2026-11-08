import type { CSSProperties } from 'react'
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Toaster } from 'sonner'

import { useTheme } from '@/components/layout/theme-provider'
import { buttonVariants } from '@/components/ui/shadcn/button'
import { cn } from '@/lib/cn'
import { useDirection } from '@/hooks/useDirection'

// AppToaster — the app's one sonner <Toaster> (spec §6.25), mounted by
// main.tsx below the DirectionRoot. Card look: bg-card, 1px border, radius 14,
// shadow-lg, an icon at the inline start, the message and its description in
// the middle, then Undo/action and a Dismiss button at the inline end.
//
// Why `unstyled`: sonner's own rules (`[data-sonner-toast][data-styled=true]`,
// `… [data-button]`, `… [data-close-button]`) out-rank any single Tailwind
// class, so padding, radius, shadow and the buttons would silently stay
// sonner's. With `unstyled` sonner keeps only positioning, stacking and the
// swipe/enter/leave motion, and the classes below are what you see.
// Three sonner behaviours are not covered by `unstyled` and are handled here:
//   * the dark-theme close button reads --normal-bg/-border/-text, so those
//     are pointed at the card tokens through `style` (an inline custom
//     property beats sonner's per-theme defaults);
//   * the dark-theme description colour is a fixed light grey that out-ranks
//     the muted token, hence `dark:!text-muted-foreground`;
//   * a toast stacked behind the front one hides its content with
//     `[data-styled=true] > *`, so the equivalent variant is added here.
const TOAST_WIDTH = '440px'

const toasterStyle = {
  '--width': TOAST_WIDTH,
  '--normal-bg': 'var(--card)',
  '--normal-bg-hover': 'var(--accent)',
  '--normal-border': 'var(--border)',
  '--normal-border-hover': 'var(--border)',
  '--normal-text': 'var(--foreground)',
} as CSSProperties

const classNames = {
  toast: cn(
    'flex w-[var(--width)] max-w-[var(--width)] items-center gap-3 rounded-[14px] border border-border bg-card py-3 pe-3 ps-4',
    'font-sans text-foreground shadow-lg',
    // Sonner paints its own faint ring on :focus-visible and the toast is
    // focusable, so the shared halo has to win over it.
    'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:!shadow-focus-halo',
    '[&[data-front=false][data-expanded=false]>*]:opacity-0',
  ),
  // `relative`: sonner's spinner (`.sonner-loading-wrapper`) is absolutely
  // positioned and expects this slot to be its containing block, which sonner
  // only sets in styled mode. Without it toast.loading's spinner jumps to the
  // card's corner.
  icon: 'relative flex h-4 w-4 shrink-0 items-center justify-center',
  content: 'flex min-w-0 flex-1 flex-col gap-0.5',
  title: 'text-sm font-medium leading-5',
  description: 'text-[13px] leading-[18px] text-muted-foreground dark:!text-muted-foreground',
  actionButton: cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'shrink-0'),
  // Sonner renders the close button first in the DOM; `order-last` seats it at
  // the inline end, after the Undo/action button.
  closeButton: cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), 'order-last shrink-0'),
}

export function AppToaster() {
  const { resolved } = useTheme()
  const dir = useDirection()
  const { t } = useTranslation()

  return (
    <Toaster
      theme={resolved}
      dir={dir}
      // Toasts open from the inline end: bottom-right in LTR, bottom-left in RTL.
      position={dir === 'rtl' ? 'bottom-left' : 'bottom-right'}
      closeButton
      // Sonner appends the hotkey ("alt+T") to this itself.
      containerAriaLabel={t('notify.region')}
      // Explicit lifetimes (QA SD-04 retest): sonner's default is 4s, written
      // down here so it is not inherited by accident. notify() overrides it
      // with 8s when it offers Undo or an action. Sonner pauses the timer
      // while the page is hidden, so background automation sees longer lives.
      duration={4000}
      // Cap the stack so a burst of actions cannot wall off the screen corner.
      visibleToasts={4}
      offset={24}
      style={toasterStyle}
      icons={{
        success: <CheckCircle2 className="h-4 w-4 text-chart-2" />,
        error: <AlertCircle className="h-4 w-4 text-destructive" />,
        info: <Info className="h-4 w-4 text-muted-foreground" />,
        warning: <AlertTriangle className="h-4 w-4 text-warning-strong" />,
        close: <X />,
      }}
      toastOptions={{
        unstyled: true,
        classNames,
        closeButtonAriaLabel: t('notify.dismiss'),
      }}
    />
  )
}
