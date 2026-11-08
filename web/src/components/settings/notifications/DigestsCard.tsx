import { useTranslation } from 'react-i18next'

import { CHANNELS } from '@/api/notification-prefs'
import { Checkbox } from '@/components/ui/shadcn/checkbox'
import { cn } from '@/lib/cn'

import { SettingsCard } from '../SettingsCard'
import { channelInSentence, eventLabel } from './eventCopy'
import { EventRows } from './EventRows'
import type { MatrixDraft } from './useMatrixDraft'

const GRID = cn(
  'grid grid-cols-[minmax(0,1fr)_repeat(6,64px)] items-center gap-4 px-6',
  'max-[800px]:px-4 [@container_(max-width:479px)]:px-4',
)

export function DigestsCard({ matrix }: { matrix: MatrixDraft }) {
  const { t } = useTranslation('common')
  if (matrix.status !== 'ready') return null
  return (
    <SettingsCard title={t('settings.notif.digests')} lead={t('settings.notif.digest')}>
      <div className="overflow-x-auto">
        <div className="min-w-[680px]">
          <div className={cn(GRID, 'bg-table-head py-2.5 text-xs font-medium text-muted-foreground')}>
            <span>{t('settings.notif.event')}</span>
            {CHANNELS.map((channel) => (
              <span key={channel} className="text-center">
                {t(`settings.notif.channel.${channel}`)}
              </span>
            ))}
          </div>
          <EventRows>
            {(event) => {
              const label = eventLabel(t, event)
              return (
                <div className={cn(GRID, 'border-t py-3')}>
                  <p className="min-w-0 text-sm font-medium text-foreground">{label}</p>
                  {CHANNELS.map((channel) => {
                    const cell = matrix.cell(event, channel)
                    return (
                      <div key={channel} className="flex justify-center">
                        <Checkbox
                          hitArea
                          data-testid={`prefs-digest-${event}-${channel}`}
                          aria-label={t('settings.notif.digest_cell', {
                            event: label,
                            channel: channelInSentence(t, channel),
                          })}
                          checked={cell.digest_enabled}
                          disabled={!cell.is_enabled}
                          onCheckedChange={(on) => matrix.setDigest(event, channel, on === true)}
                        />
                      </div>
                    )
                  })}
                </div>
              )
            }}
          </EventRows>
        </div>
      </div>
    </SettingsCard>
  )
}
