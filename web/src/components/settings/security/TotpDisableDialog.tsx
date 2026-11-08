import { useId, useRef, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/shadcn/alert-dialog'
import { Spinner } from '@/components/ui/Spinner'
import { Button } from '@/components/ui/shadcn/button'
import { httpStatus } from '@/api/client'
import { listMyEnrolledMethods } from '@/api/mfa'
import { disableMFA } from '@/api/security'
import { isSixDigits, normalizeOtp, normalizeRecoveryCode } from '@/lib/authCodes'
import { notify } from '@/lib/notify'
import { outcomeUnknown, totpErrorKey } from '@/lib/totpErrors'
import { useAuthStore } from '@/store/authStore'

import { CodeField } from './CodeField'
import { keepFocusOnPage } from './focusFallback'
import { METHODS_KEY, dropMethod, leavesNoFactor, leavingKinds } from './lastFactor'
import { twoStepAfterLostReply } from './twoStepProbe'
import { useSingleCall } from './useSingleCall'

type Proof = 'totp' | 'recovery'

/** Turning two-step off, with a code from the app or a recovery code. */
export function TotpDisableDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('common')
  const queryClient = useQueryClient()
  const updateUser = useAuthStore((s) => s.updateUser)
  const [proof, setProof] = useState<Proof>('totp')
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const { pending, run } = useSingleCall()
  const codeRef = useRef<HTMLInputElement>(null)
  const warningId = useId()

  // Silent: a list that can't be read has its own answer below.
  const methods = useQuery({
    queryKey: METHODS_KEY,
    queryFn: () => listMyEnrolledMethods({ suppressErrorToast: true }),
  })
  // Is anything left to sign in with? An empty list counts as no: a tenant policy can filter totp out
  // of it. So does push, which can't finish a sign-in today (ADR 0122), and a factor whose removal is
  // still on its way. A list that can't be read warns too, since the warning is what stands between
  // this user and a lockout.
  const noOtherMethod =
    methods.isError ||
    (methods.data !== undefined && leavesNoFactor(methods.data, false, 'totp', leavingKinds(queryClient)))

  const isTotp = proof === 'totp'
  // Not while the list loads: the warning has to be on screen before the user can act.
  const ready = !methods.isPending && (isTotp ? isSixDigits(code) : normalizeRecoveryCode(code) !== '')

  const off = () => {
    updateUser({ mfa_enabled: false })
    dropMethod(queryClient, 'totp')
    void queryClient.invalidateQueries({ queryKey: METHODS_KEY })
    onClose()
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!ready) return
    void run(
      async () => {
        await disableMFA(isTotp ? { totp_code: normalizeOtp(code) } : { recovery_code: normalizeRecoveryCode(code) }).catch(
          async (err: unknown) => {
            // A reply lost after the commit: the switch follows what the server says now.
            if ((await twoStepAfterLostReply(err)) !== false) throw err
          },
        )
        off()
      },
      (err) => {
        // Not knowing, the list is read again: the last-factor checks go by it.
        if (outcomeUnknown(err)) void queryClient.invalidateQueries({ queryKey: METHODS_KEY })
        if (httpStatus(err) === 409) {
          // Already off: the store was stale (PF-2).
          off()
          notify.info(t('settings.totp.already_off'))
          return
        }
        setError(t(totpErrorKey(err, isTotp ? 'disable' : 'disable_recovery')))
        codeRef.current?.focus()
        codeRef.current?.select()
      },
    )
  }

  const switchProof = () => {
    setProof(isTotp ? 'recovery' : 'totp')
    setCode('')
    setError(null)
    codeRef.current?.focus()
  }

  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose()
      }}
    >
      <AlertDialogContent className="max-h-[calc(100dvh-32px)] overflow-y-auto" onCloseAutoFocus={keepFocusOnPage()}>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('settings.totp.disable_title')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t(isTotp ? 'settings.totp.disable_lead' : 'settings.totp.disable_lead_recovery')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <form onSubmit={submit} noValidate className="mt-4">
          {/* Mounted from the start, or a warning that arrives with the list would not be announced. A
              list already in the cache arrives with the dialog, so the field carries it as well. */}
          <div role="status">
            {noOtherMethod && (
              <div
                id={warningId}
                className="mb-3 flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm text-warning-strong"
              >
                <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                <p className="min-w-0">{t('settings.totp.disable_warning')}</p>
              </div>
            )}
          </div>
          <div className="flex flex-col gap-3">
            <CodeField
              ref={codeRef}
              kind={proof}
              label={t(isTotp ? 'settings.recovery.code_label' : 'settings.totp.recovery_label')}
              describedBy={noOtherMethod ? warningId : undefined}
              value={code}
              onChange={(next) => {
                setCode(next)
                setError(null)
              }}
              error={error}
              autoFocus
            />
            <Button type="button" variant="link" onClick={switchProof} className="h-auto min-h-6 self-start px-0 underline">
              {t(isTotp ? 'settings.totp.use_recovery' : 'settings.totp.use_app')}
            </Button>
            <AlertDialogFooter className="mt-2">
              <AlertDialogCancel type="button">{t('actions.cancel')}</AlertDialogCancel>
              <Button type="submit" variant="destructive" disabled={!ready} aria-busy={pending || undefined}>
                {pending && <Spinner className="h-4 w-4 text-current" />}
                {t('actions.turn_off')}
              </Button>
            </AlertDialogFooter>
          </div>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  )
}
