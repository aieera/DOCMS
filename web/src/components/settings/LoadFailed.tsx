import { AlertTriangle } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/shadcn/button'

interface LoadFailedProps {
  message: string
  onRetry: () => void
  retryTestId?: string
}

/**
 * A part of My settings whose read failed (a Security list, a Notifications card): said once, here
 * (its read is silent), and never shown as an empty list.
 */
export function LoadFailed({ message, onRetry, retryTestId }: LoadFailedProps) {
  const { t } = useTranslation('common')
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-[10px] border border-destructive/40 bg-destructive/5 p-3">
      <AlertTriangle aria-hidden="true" className="h-4 w-4 shrink-0 text-destructive" />
      <div className="min-w-0 flex-1 text-sm text-foreground">{message}</div>
      <Button type="button" variant="outline" size="sm" onClick={onRetry} data-testid={retryTestId}>
        {t('actions.retry')}
      </Button>
    </div>
  )
}

/**
 * A later read of a list on screen failed (`show`): the list stays, since it is all there is, but it
 * may be out of date, and this says so above it. The live region is always there, so the line is
 * announced when it arrives (C M-9). `aria-live` rather than `role="status"`: the dialogs' warnings
 * are the page's statuses, and an empty one per card would sit beside them.
 */
export function RefreshFailed({ show, onRetry }: { show: boolean; onRetry: () => void }) {
  const { t } = useTranslation('common')
  return (
    <div aria-live="polite">
      {show && (
        <div className="mb-3">
          <LoadFailed message={t('settings.security.refresh_failed')} onRetry={onRetry} />
        </div>
      )}
    </div>
  )
}
