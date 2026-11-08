import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertCircle } from 'lucide-react'

import { Button } from '@/components/ui/shadcn/button'
import type { AskErrorKind } from '@/lib/askErrors'

// Written out, not built from the kind, so a reader can grep each key (the unused-key guard, PF-16).
const MESSAGE_KEY: Record<AskErrorKind, string> = {
  rate_limited: 'ask.error.rate_limited',
  session: 'ask.error.session',
  license: 'ask.error.license',
  forbidden: 'ask.error.forbidden',
  server: 'ask.error.server',
  network: 'ask.error.network',
  stalled: 'ask.error.stalled',
  generation: 'ask.error.generation',
  generic: 'ask.error.generic',
}

// A plain link, not a router one: like the client's own end of a session it reloads the app, so
// nothing of the dead session stays in memory. Sign-in comes back here.
const SIGN_IN_HREF = '/login?redirect=%2Fask'

export interface AskErrorRowProps {
  kind: AskErrorKind
  /** Seconds the server asked to wait; only `rate_limited` reads it. */
  waitSeconds?: number
  onRetry?: () => void
}

/**
 * What went wrong with a question, in the answer's place. The alert holds the message alone, so
 * the action is not read out as part of it. "Try again" is left out where trying again cannot help,
 * waits out the seconds the server named, and a session that has ended offers Sign in in its place.
 */
export function AskErrorRow({ kind, waitSeconds, onRetry }: AskErrorRowProps) {
  const { t } = useTranslation('common')
  const wait = kind === 'rate_limited' ? waitSeconds : undefined
  const message = wait ? t('ask.error.rate_limited_wait', { count: wait }) : t(MESSAGE_KEY[kind])
  const canRetry = kind !== 'forbidden' && kind !== 'license' && kind !== 'session'
  const [waiting, setWaiting] = useState(!!wait)
  useEffect(() => {
    if (!wait) return
    const timer = setTimeout(() => setWaiting(false), wait * 1000)
    return () => clearTimeout(timer)
  }, [wait])
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <p role="alert" className="flex min-w-0 items-start gap-2 text-sm">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden />
        <span>{message}</span>
      </p>
      {canRetry && onRetry && (
        <Button type="button" variant="outline" size="sm" disabled={waiting} onClick={onRetry}>
          {t('ask.try_again')}
        </Button>
      )}
      {kind === 'session' && (
        <Button asChild variant="outline" size="sm"><a href={SIGN_IN_HREF}>{t('route.sign_in')}</a></Button>
      )}
    </div>
  )
}
