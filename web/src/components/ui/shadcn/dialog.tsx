import {
  forwardRef,
  type ComponentPropsWithoutRef,
  type ElementRef,
  type HTMLAttributes,
} from 'react'
import { useTranslation } from 'react-i18next'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { cn } from '@/lib/cn'
import { buttonVariants } from './button'
import { useReturnFocus } from './use-return-focus'

// Canonical shadcn Dialog — composition-based, not the title/desc
// props pattern of the bespoke ./Dialog. Migrate by switching:
//   <Dialog open={o} onOpenChange={f} title="X" description="Y">…</Dialog>
// to:
//   <Dialog open={o} onOpenChange={f}>
//     <DialogContent>
//       <DialogHeader>
//         <DialogTitle>X</DialogTitle>
//         <DialogDescription>Y</DialogDescription>
//       </DialogHeader>
//       …
//     </DialogContent>
//   </Dialog>

const Dialog = DialogPrimitive.Root
const DialogTrigger = DialogPrimitive.Trigger
const DialogPortal = DialogPrimitive.Portal
const DialogClose = DialogPrimitive.Close

const DialogOverlay = forwardRef<
  ElementRef<typeof DialogPrimitive.Overlay>,
  ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      'fixed inset-0 z-50 bg-black/50',
      'data-[state=open]:animate-in data-[state=closed]:animate-out',
      'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
      className,
    )}
    {...props}
  />
))
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName

// Literal class names (never built from the number) so Tailwind sees them.
const WIDTH_CLASS = {
  440: 'max-w-[440px]',
  480: 'max-w-[480px]',
  560: 'max-w-[560px]',
} as const

type DialogContentProps = ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
  // Suppress the built-in top-right Close button. Useful when the
  // caller renders its own close affordance in a custom header bar
  // (e.g. DocumentViewerModal), so we don't stack two X's in the
  // same corner.
  hideCloseButton?: boolean
  // Max width of the card in px (spec 6.24). A caller's own `max-w-*`
  // className still wins, so every existing dialog keeps its width.
  width?: keyof typeof WIDTH_CLASS
}

const DialogContent = forwardRef<ElementRef<typeof DialogPrimitive.Content>, DialogContentProps>(
  ({ className, children, hideCloseButton, width = 440, onOpenAutoFocus, onCloseAutoFocus, onFocusCapture, ...props }, ref) => {
    const { t } = useTranslation('common')
    // Controlled dialogs have no Trigger, so Radix would drop focus on close.
    const returnFocus = useReturnFocus({ onOpenAutoFocus, onCloseAutoFocus, onFocusCapture })
    return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        ref={ref}
        className={cn(
          // Centred with `inset-x-0 mx-auto` and only a vertical translate, so
          // it centres the same way under RTL (no start-1/2 + -translate-x-1/2).
          'fixed inset-x-0 top-1/2 z-50 mx-auto grid w-[calc(100vw-32px)] -translate-y-1/2 gap-4',
          WIDTH_CLASS[width],
          // Grid items default to min-width:auto, so ONE unbreakable
          // string anywhere in a dialog (a share URL, a long filename)
          // silently stretches the content track wider than the panel —
          // every w-full field then pokes out the right edge ("torn
          // dialog"). Cap every direct child at the track width.
          '[&>*]:min-w-0',
          'rounded-[14px] border bg-background p-6 text-foreground shadow-lg duration-200',
          'data-[state=open]:animate-in data-[state=closed]:animate-out',
          'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
          'data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95',
          // animate-in/out replace the element's own transform for their
          // duration; sliding from/to -50% is its resting -translate-y-1/2,
          // so the box fades and zooms without jumping.
          'data-[state=closed]:slide-out-to-top-1/2 data-[state=open]:slide-in-from-top-1/2',
          className,
        )}
        {...returnFocus}
        {...props}
      >
        {children}
        {!hideCloseButton && (
          <DialogPrimitive.Close
            className={cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), 'absolute end-4 top-4')}
          >
            <X className="h-4 w-4" />
            <span className="sr-only">{t('actions.close')}</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
    )
  },
)
DialogContent.displayName = DialogPrimitive.Content.displayName

const DialogHeader = ({ className, ...props }: HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('flex flex-col gap-2 text-start', className)} {...props} />
)
DialogHeader.displayName = 'DialogHeader'

const DialogFooter = ({ className, ...props }: HTMLAttributes<HTMLDivElement>) => (
  // mt-1, not the alert dialog's mt-5: DialogContent is a `grid gap-4`, which
  // supplies the other 16px, so the footer sits 20px below the body either way.
  <div className={cn('mt-1 flex flex-wrap justify-end gap-2', className)} {...props} />
)
DialogFooter.displayName = 'DialogFooter'

const DialogTitle = forwardRef<
  ElementRef<typeof DialogPrimitive.Title>,
  ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn('text-lg leading-6 font-semibold [overflow-wrap:anywhere]', className)}
    {...props}
  />
))
DialogTitle.displayName = DialogPrimitive.Title.displayName

const DialogDescription = forwardRef<
  ElementRef<typeof DialogPrimitive.Description>,
  ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn('text-sm text-muted-foreground [overflow-wrap:anywhere]', className)}
    {...props}
  />
))
DialogDescription.displayName = DialogPrimitive.Description.displayName

export {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
}
