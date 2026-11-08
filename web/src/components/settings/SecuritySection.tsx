import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/shadcn/button'
import { Capable } from '@/lib/capabilities'
import { useAuthStore } from '@/store/authStore'

import { OtherMethodsCard } from './security/OtherMethodsCard'
import { PasskeysCard } from './security/PasskeysCard'
import { RecoveryCodesDialog } from './security/RecoveryCodesDialog'
import { SessionsRows } from './security/SessionsRows'
import { TwoStepRow } from './security/TwoStepRow'
import { SettingsCard } from './SettingsCard'
import { SettingsField } from './SettingsField'

/**
 * My settings, Security: the Security card (password, two-step, recovery codes, where you're signed
 * in), then Passkeys, then Other verification methods. Everything here is an action that applies at
 * once: none of it is a draft.
 */
export function SecuritySection() {
  const { t } = useTranslation('common')
  const twoStepOn = useAuthStore((s) => s.user?.mfa_enabled === true)
  const [gettingCodes, setGettingCodes] = useState(false)
  const switchRef = useRef<HTMLButtonElement>(null)

  return (
    <>
      <SettingsCard title={t('settings.section.security')} lead={t('settings.security.lead')}>
        <Capable cap="security.changePassword">
          <SettingsField align="center" label={t('adm.cred.password')} help={t('settings.security.password_help')}>
            <Button type="button" variant="outline" size="sm">
              {t('settings.security.change_password')}
            </Button>
          </SettingsField>
        </Capable>
        <TwoStepRow switchRef={switchRef} />
        {twoStepOn && (
          <SettingsField
            id="recovery-codes"
            align="center"
            label={t('settings.recovery.title')}
            help={t('settings.security.recovery_help')}
          >
            <Button type="button" variant="outline" size="sm" onClick={() => setGettingCodes(true)}>
              {t('settings.security.get_new_codes')}
            </Button>
          </SettingsField>
        )}
        <SessionsRows />
        {/* Outside the row: a 409 removes the row while the dialog still has something to say. */}
        {gettingCodes && (
          <RecoveryCodesDialog onClose={() => setGettingCodes(false)} nearFocus={switchRef} />
        )}
      </SettingsCard>
      <PasskeysCard />
      <OtherMethodsCard />
    </>
  )
}
