import { Trans } from 'react-i18next'

import { cn } from '@/lib/cn'

/** "Enter to send · Shift+Enter for a new line": the keyboard hint under every Ask composer. */
export function ComposerHint({ id, className }: { id: string; className?: string }) {
  return (
    <p id={id} className={cn('text-caption text-muted-foreground', className)} data-testid="composer-hint">
      <Trans
        i18nKey="ask.composer_hint"
        ns="common"
        components={{
          kbd: <kbd dir="ltr" className="rounded border border-border bg-muted px-1 font-sans text-[11px] text-foreground" />,
        }}
      />
    </p>
  )
}
