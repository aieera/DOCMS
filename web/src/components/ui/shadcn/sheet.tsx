import {
  forwardRef,
  type ComponentPropsWithoutRef,
  type ElementRef,
  type HTMLAttributes,
} from 'react'
import { useTranslation } from 'react-i18next'
import * as SheetPrimitive from '@radix-ui/react-dialog'
import { cva, type VariantProps } from 'class-variance-authority'
import { X } from 'lucide-react'
import { cn } from '@/lib/cn'
import { buttonVariants } from './button'
import { useReturnFocus } from './use-return-focus'

// Canonical shadcn Sheet — full Radix Dialog under the hood
// (same primitive). Variants pick the side the panel slides in
// from. The bespoke ./Sheet was end-side-only with a
// title-prop API; this is composition-based with `side`.
//
// `start` and `end` are the logical sides (spec 6.26): they follow the
// reading direction, slide in from the inline start/end (an `rtl:`
// counterpart flips the slide) and carry a `width` in px. `left` and
// `right` stay as they were for the callers that already use them; `right`
// slides from the physical right under RTL too.

const Sheet = SheetPrimitive.Root
const SheetTrigger = SheetPrimitive.Trigger
const SheetClose = SheetPrimitive.Close
const SheetPortal = SheetPrimitive.Portal

const SheetOverlay = forwardRef<
  ElementRef<typeof SheetPrimitive.Overlay>,
  ComponentPropsWithoutRef<typeof SheetPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Overlay
    className={cn(
      'fixed inset-0 z-50 bg-black/50',
      'data-[state=open]:animate-in data-[state=closed]:animate-out',
      'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
      className,
    )}
    {...props}
    ref={ref}
  />
))
SheetOverlay.displayName = SheetPrimitive.Overlay.displayName

const sheetVariants = cva(
  'fixed z-50 gap-4 bg-background p-6 shadow-lg transition ease-in-out data-[state=closed]:duration-300 data-[state=open]:duration-500 data-[state=open]:animate-in data-[state=closed]:animate-out',
  {
    variants: {
      side: {
        top: 'inset-x-0 top-0 data-[state=closed]:slide-out-to-top data-[state=open]:slide-in-from-top',
        bottom: 'inset-x-0 bottom-0 data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom',
        left: 'inset-y-0 start-0 h-full w-3/4 data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left sm:max-w-sm',
        right: 'inset-y-0 end-0 h-full w-3/4 data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right sm:max-w-sm',
        // The width is the inline `style.width` set by SheetContent (a dynamic px
        // cannot be a Tailwind class), capped at the viewport by max-w-full.
        start: [
          'inset-y-0 start-0 h-full max-w-full border-e',
          'data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left',
          'rtl:data-[state=closed]:slide-out-to-right rtl:data-[state=open]:slide-in-from-right',
        ].join(' '),
        end: [
          'inset-y-0 end-0 h-full max-w-full border-s',
          'data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right',
          'rtl:data-[state=closed]:slide-out-to-left rtl:data-[state=open]:slide-in-from-left',
        ].join(' '),
      },
    },
    defaultVariants: { side: 'right' },
  },
)

interface SheetContentProps
  extends ComponentPropsWithoutRef<typeof SheetPrimitive.Content>,
    VariantProps<typeof sheetVariants> {
  // Panel width in px for `start` and `end` (default 400, always capped at the
  // viewport). The other sides size themselves with classes and ignore it.
  width?: number
  // false drops the default p-6 so the content owns its own section padding.
  padded?: boolean
}

const SheetContent = forwardRef<
  ElementRef<typeof SheetPrimitive.Content>,
  SheetContentProps
>(({ side = 'right', width, padded = true, className, style, children, onOpenAutoFocus, onCloseAutoFocus, onFocusCapture, ...props }, ref) => {
  const { t } = useTranslation('common')
  // Controlled sheets have no Trigger, so Radix would drop focus on close.
  const returnFocus = useReturnFocus({ onOpenAutoFocus, onCloseAutoFocus, onFocusCapture })
  const logical = side === 'start' || side === 'end'
  return (
  <SheetPortal>
    <SheetOverlay />
    <SheetPrimitive.Content
      ref={ref}
      className={cn(sheetVariants({ side }), !padded && 'p-0', className)}
      // The caller's style is spread last, so its keys win over the width.
      style={logical ? { width: width ?? 400, ...style } : style}
      {...returnFocus}
      {...props}
    >
      {children}
      <SheetPrimitive.Close
        className={cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), 'absolute end-4 top-4')}
      >
        <X className="h-4 w-4" />
        <span className="sr-only">{t('actions.close')}</span>
      </SheetPrimitive.Close>
    </SheetPrimitive.Content>
  </SheetPortal>
  )
})
SheetContent.displayName = SheetPrimitive.Content.displayName

const SheetHeader = ({ className, ...props }: HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('flex flex-col space-y-2 text-center sm:text-start', className)} {...props} />
)
SheetHeader.displayName = 'SheetHeader'

const SheetFooter = ({ className, ...props }: HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2', className)} {...props} />
)
SheetFooter.displayName = 'SheetFooter'

const SheetTitle = forwardRef<
  ElementRef<typeof SheetPrimitive.Title>,
  ComponentPropsWithoutRef<typeof SheetPrimitive.Title>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Title ref={ref} className={cn('text-lg font-semibold text-foreground', className)} {...props} />
))
SheetTitle.displayName = SheetPrimitive.Title.displayName

const SheetDescription = forwardRef<
  ElementRef<typeof SheetPrimitive.Description>,
  ComponentPropsWithoutRef<typeof SheetPrimitive.Description>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Description ref={ref} className={cn('text-sm text-muted-foreground', className)} {...props} />
))
SheetDescription.displayName = SheetPrimitive.Description.displayName

export {
  Sheet,
  SheetPortal,
  SheetOverlay,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
}
