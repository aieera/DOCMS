import { useTranslation } from 'react-i18next'

import { CHANNELS } from '@/api/notification-prefs'
import { Switch } from '@/components/ui/shadcn/switch'
import { cn } from '@/lib/cn'

import { SettingsCard } from '../SettingsCard'
import { eventLabel } from './eventCopy'
import { EventRows } from './EventRows'
import type { MatrixDraft } from './useMatrixDraft'

const OTHER_CHANNELS = CHANNELS.filter((channel) => channel !== 'in_app' && channel !== 'email')

const GRID = cn(
  'grid grid-cols-[minmax(0,1fr)_repeat(4,64px)] items-center gap-4 px-6',
  'max-[800px]:px-4 [@container_(max-width:479px)]:px-4',
)

export function OtherChannelsCard({ matrix }: { matrix: MatrixDraft }) {
  const { t } = useTranslation('common')
  if (matrix.status !== 'ready') return null
  return (
    <SettingsCard title={t('settings.notif.other_channels')} lead={t('settings.notif.other_channels_lead')}>
      <div className="overflow-x-auto">
        <div className="min-w-[560px]">
          <div className={cn(GRID, 'bg-table-head py-2.5 text-xs font-medium text-muted-foreground')}>
            <span>{t('settings.notif.event')}</span>
            {OTHER_CHANNELS.map((channel) => (
              <span key={channel} className="text-center">
                {t(`settings.notif.channel.${channel}`)}
              </span>
            ))}
          </div>
          <EventRows>
            {(event) => {
              const label = eventLabel(t, event)
              return (
                <div className={cn(GRID, 'border-t py-3.5')}>
                  <p className="min-w-0 text-sm font-medium text-foreground">{label}</p>
                  {OTHER_CHANNELS.map((channel) => (
                    <div key={channel} className="flex justify-center">
                      <Switch
                        data-testid={`prefs-cell-${event}-${channel}`}
                        aria-label={t('settings.notif.toggle_aria', {
                          event: label,
                          channel: t(`settings.notif.channel.${channel}`),
                        })}
                        checked={matrix.cell(event, channel).is_enabled}
                        onCheckedChange={(on) => matrix.setEnabled(event, channel, on)}
                      />
                    </div>
                  ))}
                </div>
              )
            }}
          </EventRows>
        </div>
      </div>
    </SettingsCard>
  )
}
