import { Fragment, type ReactNode } from 'react'

import { Capable } from '@/lib/capabilities'
import { MATRIX_EVENTS } from '@/lib/notificationMatrix'

/**
 * The rows of the three matrix cards, one list. The last two need a backend first (BB-610, BB-611).
 * On the canvas "Weekly summary" has no in-app cell: BB-611's PR takes that switch away.
 */
export function EventRows({ children }: { children: (event: string) => ReactNode }) {
  return (
    <>
      {MATRIX_EVENTS.map((event) => (
        <Fragment key={event}>{children(event)}</Fragment>
      ))}
      <Capable cap="notifications.aiTagSuggestions">{children('intelligence.tags_suggested')}</Capable>
      <Capable cap="notifications.weeklySummary">{children('summary.weekly')}</Capable>
    </>
  )
}
