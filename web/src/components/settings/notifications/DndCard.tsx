import { useId, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/shadcn/button'
import { Input } from '@/components/ui/shadcn/input'

import { SettingsCard } from '../SettingsCard'
import { SettingsField } from '../SettingsField'
import { CardBody } from './CardBody'
import { useDndDraft } from './useDndDraft'

// An older browser has no `Intl.supportedValuesOf` (PF-9).
function suggestedZones(browserZone: string): readonly string[] {
  return typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [browserZone]
}

export function DndCard() {
  const { t } = useTranslation('common')
  const startRef = useRef<HTMLInputElement>(null)
  const turnOffRef = useRef<HTMLButtonElement>(null)
  const dnd = useDndDraft(() => {
    // The button goes with the window. Only its own focus moves: the user may have gone on.
    if (document.activeElement === turnOffRef.current) startRef.current?.focus()
  })
  const id = useId()
  const zones = useMemo(() => suggestedZones(dnd.browserZone), [dnd.browserZone])
  const both = t('settings.notif.dnd_both')

  return (
    <div data-testid="prefs-dnd-section">
      <SettingsCard title={t('settings.notif.dnd')} lead={t('settings.notif.dnd_lead')}>
        <CardBody status={dnd.status} onRetry={dnd.retry}>
          <SettingsField label={t('settings.notif.dnd_from')} labelFor={`${id}-start`}>
            <Input
              ref={startRef}
              id={`${id}-start`}
              type="time"
              dir="ltr"
              className="w-36"
              data-testid="dnd-start"
              value={dnd.form.start}
              error={dnd.missing === 'start' ? both : undefined}
              onChange={(e) => dnd.setField('start', e.target.value)}
            />
          </SettingsField>
          <SettingsField label={t('settings.notif.dnd_to')} labelFor={`${id}-end`}>
            <Input
              id={`${id}-end`}
              type="time"
              dir="ltr"
              className="w-36"
              data-testid="dnd-end"
              value={dnd.form.end}
              error={dnd.missing === 'end' ? both : undefined}
              onChange={(e) => dnd.setField('end', e.target.value)}
            />
          </SettingsField>
          <SettingsField label={t('settings.notif.timezone')} labelFor={`${id}-zone`}>
            <Input
              id={`${id}-zone`}
              dir="ltr"
              list={`${id}-zones`}
              autoComplete="off"
              spellCheck={false}
              data-testid="dnd-tz"
              value={dnd.form.timezone}
              onChange={(e) => dnd.setField('timezone', e.target.value)}
            />
            <datalist id={`${id}-zones`}>
              {zones.map((zone) => (
                <option key={zone} value={zone} />
              ))}
            </datalist>
          </SettingsField>
          {dnd.saved && (
            <div className="flex justify-end border-t px-6 py-3 max-[800px]:px-4 [@container_(max-width:479px)]:px-4">
              {/* Not `loading`: a disabled button drops the focus it holds. `turnOff` is single-flight. */}
              <Button
                ref={turnOffRef}
                type="button"
                variant="outline"
                size="sm"
                data-testid="dnd-clear"
                aria-busy={dnd.turningOff}
                aria-disabled={dnd.turnOffHeld || undefined}
                className="aria-disabled:opacity-50"
                onClick={dnd.turnOff}
              >
                {t('actions.turn_off')}
              </Button>
            </div>
          )}
        </CardBody>
      </SettingsCard>
    </div>
  )
}
