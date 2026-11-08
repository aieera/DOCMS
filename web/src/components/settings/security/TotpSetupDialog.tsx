import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import QRCode from 'qrcode'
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
import { confirmMFA, type MFASetupResult } from '@/api/security'
import { formatSecret, isSixDigits, normalizeOtp } from '@/lib/authCodes'
import { copyText } from '@/lib/clipboard'
import { notify } from '@/lib/notify'
import { totpErrorKey } from '@/lib/totpErrors'
import { useAuthStore } from '@/store/authStore'

import { CodeField } from './CodeField'
import { keepFocusOnPage } from './focusFallback'
import { RecoveryCodesList } from './RecoveryCodesList'
import { useCodesStepGuard } from './useCodesStepGuard'
import { twoStepAfterLostReply } from './twoStepProbe'
import { useSingleCall } from './useSingleCall'

interface TotpSetupDialogProps {
  /** What `setupMFA` answered. The caller holds it, once, and drops it on close (PF-27). */
  setup: MFASetupResult
  onClose: () => void
}

/**
 * Turning two-step on. Lazy, so `qrcode` stays in this chunk.
 *
 * `confirmMFA` is the commit: the server turns two-step on there, not at Finish, and the codes on the
 * next step exist nowhere else (PF-3). So the store updates on confirm, and from the moment that call
 * leaves nothing but Finish takes this dialog away.
 */
export default function TotpSetupDialog({ setup, onClose }: TotpSetupDialogProps) {
  const { t } = useTranslation('common')
  const queryClient = useQueryClient()
  const updateUser = useAuthStore((s) => s.updateUser)
  const [step, setStep] = useState<'scan' | 'codes'>('scan')
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const { pending, run } = useSingleCall()
  const titleRef = useRef<HTMLHeadingElement>(null)
  const codeRef = useRef<HTMLInputElement>(null)

  const held = pending || step === 'codes'
  useCodesStepGuard(held)

  // The submit button leaves with the step. The heading says where the user is now.
  useLayoutEffect(() => {
    if (step === 'codes') titleRef.current?.focus()
  }, [step])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!isSixDigits(code)) return
    void run(
      async () => {
        await confirmMFA(normalizeOtp(code)).catch(async (err: unknown) => {
          // A reply lost after the commit: if two-step is on now, the codes held here are the live ones.
          if ((await twoStepAfterLostReply(err)) !== true) throw err
        })
        updateUser({ mfa_enabled: true })
        void queryClient.invalidateQueries({ queryKey: ['mfa', 'methods'] })
        setStep('codes')
      },
      (err) => {
        setError(t(httpStatus(err) === 409 ? 'settings.totp.setup_ended' : totpErrorKey(err, 'confirm')))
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
        // Short viewports: the box scrolls, so Finish stays reachable.
        className="max-h-[calc(100dvh-32px)] overflow-y-auto"
        // The heading, not the code box: the user has a QR code to scan first, and on a phone the
        // keyboard would cover it.
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          titleRef.current?.focus()
        }}
        onCloseAutoFocus={keepFocusOnPage()}
      >
        <DialogHeader>
          <DialogTitle ref={titleRef} tabIndex={-1} className="outline-none">
            {t(step === 'scan' ? 'settings.totp.setup_title' : 'settings.totp.codes_title')}
          </DialogTitle>
          <DialogDescription>
            {t(step === 'scan' ? 'settings.totp.setup_lead' : 'settings.totp.codes_lead')}
          </DialogDescription>
        </DialogHeader>
        {step === 'scan' ? (
          <>
            <QrAndKey setup={setup} />
            <form onSubmit={submit} noValidate className="flex flex-col gap-4">
              <CodeField
                ref={codeRef}
                label={t('settings.recovery.code_label')}
                value={code}
                onChange={(next) => {
                  setCode(next)
                  setError(null)
                }}
                error={error}
              />
              <DialogFooter className="mt-0">
                <Button type="submit" disabled={!isSixDigits(code)} aria-busy={pending || undefined}>
                  {pending && <Spinner className="h-4 w-4 text-current" />}
                  {t('settings.totp.turn_on')}
                </Button>
              </DialogFooter>
            </form>
          </>
        ) : (
          <>
            <RecoveryCodesList codes={setup.recovery_codes} saved={saved} onSavedChange={setSaved} />
            <DialogFooter>
              <Button type="button" disabled={!saved} onClick={onClose}>
                {t('settings.totp.finish')}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function QrAndKey({ setup }: { setup: MFASetupResult }) {
  const { t } = useTranslation('common')
  const [qr, setQr] = useState<string | null>(null)
  const [qrFailed, setQrFailed] = useState(false)

  useEffect(() => {
    let live = true
    // Rendered here, so the secret in the URI never goes to a third party. A white margin of four
    // modules, the quiet zone a scanner needs: in dark mode nothing else around the tile is white (C M-6).
    QRCode.toDataURL(setup.qr_code_uri, { width: 192, margin: 4 })
      .then((url) => {
        if (live) setQr(url)
      })
      .catch(() => {
        if (live) setQrFailed(true)
      })
    return () => {
      live = false
    }
  }, [setup.qr_code_uri])

  const copySecret = async () => {
    try {
      await copyText(setup.secret)
      notify.success(t('settings.recovery.copied'))
    } catch {
      notify.error(t('ask.copy_failed'))
    }
  }

  return (
    <div className="flex flex-col items-center gap-3">
      {qrFailed ? (
        <p className="w-full text-sm text-muted-foreground">{t('settings.totp.qr_failed')}</p>
      ) : (
        <div className="size-[208px] rounded-[8px] bg-white p-2">
          {qr && <img src={qr} width={192} height={192} alt={t('settings.totp.qr_alt')} />}
        </div>
      )}
      <div className="flex w-full flex-col gap-1.5">
        <div className="text-sm font-medium leading-none text-foreground">{t('settings.totp.key_label')}</div>
        <div className="flex items-center gap-2">
          {/* Breaks between the groups first, never inside one when a space will do (C M-7). */}
          <code dir="ltr" className="min-w-0 flex-1 font-mono text-sm text-foreground [overflow-wrap:anywhere]">
            {formatSecret(setup.secret)}
          </code>
          <Button type="button" variant="outline" size="sm" onClick={() => void copySecret()}>
            {t('api_keys.copy')}
          </Button>
        </div>
      </div>
      {/* Only the scheme authenticators register. The URI comes from the server, but an href runs what it says. */}
      {setup.qr_code_uri.startsWith('otpauth://') && (
        <a href={setup.qr_code_uri} className="self-start text-sm text-primary underline underline-offset-4">
          {t('settings.totp.open_app')}
        </a>
      )}
    </div>
  )
}
