import { DigestsCard } from './notifications/DigestsCard'
import { DndCard } from './notifications/DndCard'
import { MatrixCard } from './notifications/MatrixCard'
import { OtherChannelsCard } from './notifications/OtherChannelsCard'
import { SnoozesCard } from './notifications/SnoozesCard'
import { useMatrixDraft } from './notifications/useMatrixDraft'

/**
 * My settings, Notifications (SP6 spec 5.5). Two draft parts in one section: the three matrix cards
 * save through `PUT /matrix`, the window through `/dnd`. Turn off and Cancel snooze act at once.
 */
export function NotificationsSection() {
  const matrix = useMatrixDraft()
  return (
    <>
      <MatrixCard matrix={matrix} />
      <OtherChannelsCard matrix={matrix} />
      <DigestsCard matrix={matrix} />
      <DndCard />
      <SnoozesCard />
    </>
  )
}
