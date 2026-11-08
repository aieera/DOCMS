import { useRef, useState, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { History } from 'lucide-react'

import { Button } from '@/components/ui/shadcn/button'
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/shadcn/sheet'

interface AskHistorySheetProps {
  /**
   * The sheet's content. It receives `close`, so opening a conversation can dismiss the sheet;
   * focus goes back to the trigger, or to `focusTo` when the action leads somewhere else.
   */
  children: (close: (focusTo?: HTMLElement | null) => void) => ReactNode
  /**
   * Whether the content is in the DOM: true as the sheet opens, false once its closing slide has
   * ended. The page keeps its own list out of the DOM for that long.
   */
  onMountedChange?: (mounted: boolean) => void
  /** Where focus goes if the trigger has been hidden meanwhile: a rotation took the page past 1100px. */
  fallbackFocus?: RefObject<HTMLElement>
}

/**
 * The past questions on a tablet or phone: from 1101px up the Ask page shows the list beside the
 * chat, below it the list lives here. Renders its own "Past questions" trigger (hidden from 1101px up)
 * and a sheet from the inline start; closing returns focus to the trigger.
 */
export function AskHistorySheet({ children, onMountedChange, fallbackFocus }: AskHistorySheetProps) {
  const { t } = useTranslation('common')
  const [open, setOpen] = useState(false)
  const focusAfter = useRef<HTMLElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  const change = (next: boolean) => {
    setOpen(next)
    if (next) onMountedChange?.(true)
  }

  return (
    <Sheet open={open} onOpenChange={change}>
      <SheetTrigger asChild>
        <Button ref={triggerRef} variant="ghost" className="min-[1101px]:hidden" data-testid="ask-history-open">
          <History aria-hidden="true" /> {t('ask.history_label')}
        </Button>
      </SheetTrigger>
      <SheetContent
        side="start"
        width={320}
        padded={false}
        aria-describedby={undefined}
        className="flex flex-col gap-0"
        onCloseAutoFocus={(e) => {
          onMountedChange?.(false)
          const trigger = triggerRef.current
          const triggerHidden = !!trigger && getComputedStyle(trigger).display === 'none'
          const target = focusAfter.current ?? (triggerHidden ? fallbackFocus?.current : null)
          focusAfter.current = null
          if (!target) return
          e.preventDefault()
          target.focus()
        }}
      >
        {/* pe-14 leaves the sheet's own Close button its corner. */}
        <div className="flex h-14 shrink-0 items-center border-b ps-4 pe-14">
          <SheetTitle className="text-base">{t('ask.history_label')}</SheetTitle>
        </div>
        <div className="flex min-h-0 flex-1 flex-col">
          {children((focusTo) => { focusAfter.current = focusTo ?? null; setOpen(false) })}
        </div>
      </SheetContent>
    </Sheet>
  )
}
