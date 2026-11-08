import { lazy, Suspense, useId, useState, type Ref } from 'react'
import { useTranslation } from 'react-i18next'

import { reportMutationFailure } from '@/lib/reportMutationFailure'
import { Switch } from '@/components/ui/shadcn/switch'
import { Spinner } from '@/components/ui/Spinner'
import { httpStatus } from '@/api/client'
import { setupMFA, type MFASetupResult } from '@/api/security'
import { notify } from '@/lib/notify'
import { useAuthStore } from '@/store/authStore'

import { SettingsField } from '../SettingsField'
import { TotpDisableDialog } from './TotpDisableDialog'
import { useSingleCall } from './useSingleCall'

const loadSetupDialog = () => import('./TotpSetupDialog')
const TotpSetupDialog = lazy(loadSetupDialog)

/**
 * The switch shows the store and never flips by itself: on opens set-up, off opens the proof, and the
 * store moves when the server has answered.
 *
 * `setupMFA` runs here, from the change itself, and once (PF-27): every call replaces the pending
 * secret, so an effect that ran twice would show a QR code that no longer matches. The answer is held
 * in this state alone and dropped on close.
 */
export function TwoStepRow({ switchRef }: { switchRef: Ref<HTMLButtonElement> }) {
  const { t } = useTranslation('common')
  const on = useAuthStore((s) => s.user?.mfa_enabled === true)
  const updateUser = useAuthStore((s) => s.updateUser)
  const labelId = useId()
  const helpId = useId()
  const [setup, setSetup] = useState<MFASetupResult | null>(null)
  const [turningOff, setTurningOff] = useState(false)
  const { pending, run } = useSingleCall()

  const turnOn = () =>
    run(
      async () => {
        // The chunk first: a failed load is a message here, not a crashed page, and costs no secret.
        await loadSetupDialog()
        setSetup(await setupMFA())
      },
      (err) => {
        if (httpStatus(err) === 409) {
          // Already on: the store was stale (PF-2).
          updateUser({ mfa_enabled: true })
          notify.info(t('settings.totp.already_on'), { duration: 8000 })
        } else {
          reportMutationFailure(t('settings.totp.setup_failed'), err)
        }
      },
    )

  return (
    <>
      <SettingsField
        id="two-step"
        align="center"
        label={t('settings.security.two_step')}
        labelId={labelId}
        help={t('settings.security.two_step_help')}
        helpId={helpId}
      >
        <div className="flex items-center gap-3">
          <Switch
            ref={switchRef}
            checked={on}
            onCheckedChange={(next) => {
              if (next) void turnOn()
              else setTurningOff(true)
            }}
            aria-labelledby={labelId}
            aria-describedby={helpId}
            aria-busy={pending || undefined}
          />
          <span aria-hidden="true" className="text-sm text-muted-foreground">
            {t(on ? 'settings.on' : 'settings.off')}
          </span>
          {/* Set-up hashes eight codes on the server: about two seconds with nothing else to see. */}
          {pending && <Spinner className="h-4 w-4 text-muted-foreground" />}
        </div>
      </SettingsField>
      {setup && (
        <Suspense fallback={null}>
          <TotpSetupDialog setup={setup} onClose={() => setSetup(null)} />
        </Suspense>
      )}
      {turningOff && <TotpDisableDialog onClose={() => setTurningOff(false)} />}
    </>
  )
}
