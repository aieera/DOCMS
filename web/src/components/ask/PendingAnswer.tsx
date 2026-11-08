import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { QAStage } from '@/api/doc-qa'
import { Skeleton } from '@/components/ui/Skeleton'
import { isolate } from '@/lib/bidi'
import { cn } from '@/lib/cn'

const LINE_WIDTHS = ['w-[92%]', 'w-[84%]', 'w-[56%]']
/** An ordinary answer starts within this. Past it, the wait says it is still alive. */
const LONG_WAIT_SECONDS = 8

/** Three lines standing in for an answer's text. */
export function SkeletonLines() {
  return (
    <div className="flex flex-col gap-2.5">
      {LINE_WIDTHS.map((width) => (
        <Skeleton key={width} className={cn('h-2.5 rounded motion-reduce:animate-none', width)} />
      ))}
    </div>
  )
}

/** Whole seconds since this mounted. */
function useElapsedSeconds() {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const started = Date.now()
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [])
  return seconds
}

/**
 * What the reader sees until the first text arrives. `scopeLabel` is the workspace, or null for all
 * of them; `stage` is what the service last reported. A stage is announced as it changes. On a long
 * wait the "still working" sentence is announced once and the seconds count where only eyes see
 * them, or a screen reader would read out every tick.
 */
export function PendingAnswer({ scopeLabel, stage }: { scopeLabel: string | null; stage?: QAStage }) {
  const { t } = useTranslation('common')
  const elapsed = useElapsedSeconds()
  const searching = scopeLabel ? t('ask.searching_ws', { name: isolate(scopeLabel) }) : t('ask.searching_all')
  const line = stage === 'preparing' ? t('ask.stage_preparing')
    : stage === 'writing' ? t('ask.stage_writing')
    : searching
  return (
    <div role="status" className="flex flex-col gap-2.5 pt-[3px]">
      <p className="text-muted-foreground">{line}</p>
      {elapsed >= LONG_WAIT_SECONDS && (
        <p className="text-xs text-muted-foreground" data-testid="ask-still-working">
          {t('ask.still_working')}{' '}
          <span aria-hidden="true" className="tabular-nums">{t('ask.elapsed', { seconds: elapsed })}</span>
        </p>
      )}
      <SkeletonLines />
    </div>
  )
}
