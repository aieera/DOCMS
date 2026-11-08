import { useLayoutEffect, useRef, useState, type FormEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'

import { Spinner } from '@/components/ui/Spinner'
import { Button } from '@/components/ui/shadcn/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/shadcn/dialog'
import { httpStatus } from '@/api/client'
import { regenerateRecoveryCodes } from '@/api/security'
import { isSixDigits, normalizeOtp } from '@/lib/authCodes'
import { totpErrorKey } from '@/lib/totpErrors'
import { useAuthStore } from '@/store/authStore'

import { CodeField } from './CodeField'
import { keepFocusOnPage } from './focusFallback'
import { RecoveryCodesList } from './RecoveryCodesList'
import { useCodesStepGuard } from './useCodesStepGuard'
import { useSingleCall } from './useSingleCall'

interface RecoveryCodesDialogProps {
  onClose: () => void
  /** Where focus goes if the opener has left with its row (two-step turned out to be off). */
  nearFocus: RefObject<HTMLElement>
}

/**
 * New recovery codes. DEF-01: this posts the current authenticator code to /auth/mfa/recovery-codes,
 * which changes only the recovery codes. Never call /auth/mfa/setup from here: it would replace the
 * secret in the user's authenticator.
 *
 * The old codes die the moment the call succeeds, so from then on only Finish closes this (PF-3).
 */
export function RecoveryCodesDialog({ onClose, nearFocus }: RecoveryCodesDialogProps) {
  const { t } = useTranslation('common')
  const updateUser = useAuthStore((s) => s.updateUser)
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [codes, setCodes] = useState<string[] | null>(null)
  const [saved, setSaved] = useState(false)
  const { pending, run } = useSingleCall()
  const titleRef = useRef<HTMLHeadingElement>(null)
  const codeRef = useRef<HTMLInputElement>(null)

  const held = pending || codes !== null
  useCodesStepGuard(held)

  const hasCodes = codes !== null
  useLayoutEffect(() => {
    if (hasCodes) titleRef.current?.focus()
  }, [hasCodes])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!isSixDigits(code)) return
    void run(
      async () => setCodes(await regenerateRecoveryCodes(normalizeOtp(code))),
      (err) => {
        // Two-step was off all along: the store catches up, and the row goes.
        if (httpStatus(err) === 409) updateUser({ mfa_enabled: false })
        setError(t(totpErrorKey(err, 'regenerate')))
        codeRef.current?.focus()
        codeRef.current?.select()
      },
    )
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !held) onClose()
      }}
    >
      <DialogContent
        width={480}
        hideCloseButton={held}
        className="max-h-[calc(100dvh-32px)] overflow-y-auto"
        onCloseAutoFocus={keepFocusOnPage(nearFocus)}
      >
        <DialogHeader>
          <DialogTitle ref={titleRef} tabIndex={-1} className="outline-none">
            {t(hasCodes ? 'settings.totp.new_codes_title' : 'settings.totp.get_codes_title')}
          </DialogTitle>
          <DialogDescription>
            {t(hasCodes ? 'settings.totp.new_codes_lead' : 'settings.totp.get_codes_lead')}
          </DialogDescription>
        </DialogHeader>
        {codes ? (
          <>
            <RecoveryCodesList codes={codes} saved={saved} onSavedChange={setSaved} />
            <DialogFooter>
              <Button type="button" disabled={!saved} onClick={onClose}>
                {t('settings.totp.finish')}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form onSubmit={submit} noValidate className="flex flex-col gap-4">
            <CodeField
              ref={codeRef}
              label={t('settings.recovery.code_label')}
              hint={t('settings.recovery.code_hint')}
              value={code}
              onChange={(next) => {
                setCode(next)
                setError(null)
              }}
              error={error}
              autoFocus
              data-testid="recovery-totp-code"
            />
            <DialogFooter className="mt-0">
              <Button type="submit" disabled={!isSixDigits(code)} aria-busy={pending || undefined}>
                {pending && <Spinner className="h-4 w-4 text-current" />}
                {t(pending ? 'settings.recovery.generating' : 'settings.security.get_new_codes')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
