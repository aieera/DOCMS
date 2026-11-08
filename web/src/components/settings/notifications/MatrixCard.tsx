import { useTranslation } from 'react-i18next'

import { Switch } from '@/components/ui/shadcn/switch'
import { cn } from '@/lib/cn'

import { SettingsCard } from '../SettingsCard'
import { CardBody } from './CardBody'
import { eventDescription, eventLabel } from './eventCopy'
import { EventRows } from './EventRows'
import type { MatrixDraft } from './useMatrixDraft'

// From 801px the rail and the section list can leave the form column about 260px: 48px columns (the
// switch fits, a long heading wraps) and a tighter gap are what keep a label readable there.
const GRID = cn(
  'grid grid-cols-[minmax(0,1fr)_80px_80px] items-center gap-4 px-6',
  'max-[800px]:grid-cols-[minmax(0,1fr)_64px_64px] max-[800px]:px-4',
  '[@container_(max-width:479px)]:px-4',
  'min-[801px]:[@container_(max-width:479px)]:grid-cols-[minmax(0,1fr)_48px_48px]',
  'min-[801px]:[@container_(max-width:479px)]:gap-2',
)

/** The canvas's card: each event, in SeDoc and by email. */
export function MatrixCard({ matrix }: { matrix: MatrixDraft }) {
  const { t } = useTranslation('common')
  return (
    <div data-testid="prefs-matrix-section">
      <SettingsCard title={t('settings.notif.title')} lead={t('settings.notif.lead')}>
        <CardBody status={matrix.status} onRetry={matrix.retry}>
          <div className={cn(GRID, 'bg-table-head py-2.5 text-xs font-medium text-muted-foreground')}>
            <span>{t('settings.notif.event')}</span>
            <span className="text-center">{t('settings.notif.channel.in_app')}</span>
            <span className="text-center">{t('settings.notif.channel.email')}</span>
          </div>
          <EventRows>{(event) => <EventRow event={event} matrix={matrix} />}</EventRows>
        </CardBody>
      </SettingsCard>
      {/* True of today's server: `decide.go` keeps the default for an event with no enabled row, and
          `service.go` writes the in-app row whenever any channel survives. This sentence comes off
          when the server honours an explicit off (backlog). Build nothing on that behaviour. */}
      <p className="mt-2 px-6 text-xs leading-4 text-muted-foreground max-[800px]:px-4 [@container_(max-width:479px)]:px-4">
        {t('settings.notif.delivery_note')}
      </p>
    </div>
  )
}

function EventRow({ event, matrix }: { event: string; matrix: MatrixDraft }) {
  const { t } = useTranslation('common')
  const label = eventLabel(t, event)
  const description = eventDescription(t, event)
  return (
    <div className={cn(GRID, 'border-t py-3.5')}>
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">{label}</p>
        {description && <p className="text-xs leading-4 text-muted-foreground">{description}</p>}
      </div>
      <div className="flex justify-center">
        <Switch
          data-testid={`prefs-cell-${event}-in_app`}
          aria-label={t('settings.notif.cell_in_app', { event: label })}
          checked={matrix.cell(event, 'in_app').is_enabled}
          onCheckedChange={(on) => matrix.setEnabled(event, 'in_app', on)}
        />
      </div>
      <div className="flex justify-center">
        <Switch
          data-testid={`prefs-cell-${event}-email`}
          aria-label={t('settings.notif.cell_email', { event: label })}
          checked={matrix.cell(event, 'email').is_enabled}
          onCheckedChange={(on) => matrix.setEnabled(event, 'email', on)}
        />
      </div>
    </div>
  )
}
