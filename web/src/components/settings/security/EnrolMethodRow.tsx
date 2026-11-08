import { useId, useRef, useState, type FormEvent } from 'react'
import { AlertTriangle, Plus, ShieldCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { SILENT } from '@/api/callOptions'
import { httpStatus } from '@/api/client'
import { enrollEmailMFA, enrollSMSMFA, verifyEmailEnrollment, verifySMSEnrollment } from '@/api/mfa'
import { reportMutationFailure } from '@/lib/reportMutationFailure'
import { Spinner } from '@/components/ui/Spinner'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/shadcn/button'
import { Input } from '@/components/ui/shadcn/input'
import { normalizeOtp } from '@/lib/authCodes'
import { notify } from '@/lib/notify'
import { useAuthStore } from '@/store/authStore'

import { SettingsField } from '../SettingsField'
import { useSingleCall } from './useSingleCall'

const COPY = {
  email: {
    label: 'settings.mfa.email_codes',
    help: 'settings.mfa.email_hint',
    field: 'settings.mfa.email_label',
    placeholder: 'settings.mfa.email_placeholder',
    enrol: 'settings.mfa.enroll_email',
    replace: 'settings.mfa.replace_email',
    replaceWarning: 'settings.mfa.replace_email_warning',
    unknownWarning: 'settings.mfa.unknown_email_warning',
    previousOff: 'settings.mfa.previous_email_off',
    sent: 'settings.mfa.code_sent_email',
    activated: 'settings.mfa.email_enrolled',
  },
  sms: {
    label: 'settings.mfa.sms_codes',
    help: 'settings.mfa.sms_hint',
    field: 'settings.mfa.phone_label',
    placeholder: 'settings.mfa.sms_placeholder',
    enrol: 'settings.mfa.enroll_phone',
    replace: 'settings.mfa.replace_phone',
    replaceWarning: 'settings.mfa.replace_phone_warning',
    unknownWarning: 'settings.mfa.unknown_phone_warning',
    previousOff: 'settings.mfa.previous_phone_off',
    sent: 'settings.mfa.code_sent_sms',
    activated: 'settings.mfa.sms_enrolled',
  },
} as const

// The server takes any non-empty email and any "+" with 8 characters (service/mfa_methods.go:222, :280),
// writes the row, and only then hands the string to the sender, which wants a real address and E.164
// (C-3). So the screen asks for that itself. A phone may be typed with spaces, dashes, dots,
// parentheses or Arabic digits: those go before the check, and what is sent is E.164.
const E164 = /^\+[1-9]\d{7,14}$/
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const asE164 = (typed: string) => normalizeOtp(typed).replace(/[-.()]/g, '')

/**
 * What the methods list says about this kind. Enrolling demotes an active factor to pending at once,
 * before any code is typed (mfa_methods.go:227-238), so the row must know before it offers to send:
 * - `loading`: no answer yet, Send waits;
 * - `unknown`: the last read failed, Send says what it may cost;
 * - `active`: Send is "Replace", and says what it costs;
 * - `absent`: a plain enrolment.
 */
export type EnrolListState = 'loading' | 'unknown' | 'active' | 'absent'

interface EnrolMethodRowProps {
  kind: 'email' | 'sms'
  list: EnrolListState
  /** A code was sent: an active factor of this kind is pending now. */
  onSent: () => void
  /** The list may have changed: a send that failed after the server's write, or a verified code. */
  onChanged: () => void
}

// Statuses the server answers before it writes the pending row (mfa_methods.go:221-226, :280-286).
const BEFORE_WRITE = new Set([400, 409])

/**
 * Email or SMS codes (ADR 0063, AUTH CB-4): enrolling only sends a code to the address, and the
 * method stays pending until that code comes back through enroll/verify. Both calls report their own
 * failure, once (PF-18).
 */
export function EnrolMethodRow({ kind, list, onSent, onChanged }: EnrolMethodRowProps) {
  const { t } = useTranslation('common')
  const copy = COPY[kind]
  const myEmail = useAuthStore((s) => s.user?.email ?? '')
  const [address, setAddress] = useState(kind === 'email' ? myEmail : '+')
  const [awaiting, setAwaiting] = useState(false)
  // A code went out while a factor of this kind was active: that factor is off until a code is verified.
  const [demoted, setDemoted] = useState(false)
  const [code, setCode] = useState('')
  const sendRef = useRef<HTMLButtonElement>(null)
  const addressRef = useRef<HTMLInputElement>(null)
  const codeId = useId()
  const warningId = useId()
  const enrol = useSingleCall()
  const verify = useSingleCall()
  const value = kind === 'email' ? address.trim() : asE164(address)
  const ready = (kind === 'email' ? EMAIL : E164).test(value)
  const warning = list === 'active' ? copy.replaceWarning : list === 'unknown' ? copy.unknownWarning : null

  const send = () =>
    enrol.run(
      async () => {
        await (kind === 'email' ? enrollEmailMFA(value, SILENT) : enrollSMSMFA(value, SILENT))
        if (list === 'active') setDemoted(true)
        setCode('')
        setAwaiting(true)
        notify.success(t(copy.sent))
        onSent()
      },
      (err) => {
        const status = httpStatus(err)
        // No sender for this channel in this organization (handler.go:105-111).
        if (status === 409) notify.error(t('settings.mfa.method_unavailable'))
        else reportMutationFailure(t('settings.mfa.enroll_failed'), err)
        // Anything but a refusal before the write may have left the row pending (a mail or SMS outage),
        // and a factor that was active is then off as surely as after a send that worked (C M-3).
        if (status === undefined || !BEFORE_WRITE.has(status)) {
          if (list === 'active') setDemoted(true)
          onChanged()
        }
      },
    )

  // The step goes, and its controls with it: focus goes back to the button that started it, or to the
  // address when that button can't be pressed (the address was emptied meanwhile).
  const closeStep = () => {
    const send = sendRef.current
    if (send && !send.disabled) send.focus()
    else addressRef.current?.focus()
    setAwaiting(false)
    setCode('')
  }

  const confirm = (e: FormEvent) => {
    e.preventDefault()
    const typed = normalizeOtp(code)
    if (!typed) return
    void verify.run(
      async () => {
        await (kind === 'email' ? verifyEmailEnrollment(typed, SILENT) : verifySMSEnrollment(typed, SILENT))
        setDemoted(false)
        closeStep()
        notify.success(t(copy.activated))
        onChanged()
      },
      (err) => reportMutationFailure(t('settings.mfa.code_rejected'), err),
    )
  }

  return (
    <SettingsField label={t(copy.label)} help={t(copy.help)}>
      {kind === 'sms' && (
        <div className="mb-3 flex items-start gap-2 rounded-[10px] border border-warning/40 bg-warning/10 p-2.5 text-xs leading-4 text-warning-strong">
          <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          <div>{t('settings.mfa.sms_warning')}</div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Input
          ref={addressRef}
          type={kind === 'email' ? 'email' : 'tel'}
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          aria-label={t(copy.field)}
          placeholder={t(copy.placeholder)}
          autoComplete={kind === 'email' ? 'email' : 'tel'}
          dir="ltr"
          className="min-w-[12rem] flex-1"
          data-testid={kind === 'sms' ? 'mfa-sms-phone' : undefined}
        />
        {/* Disabled only while the address is unusable: not while it sends, which would drop focus. */}
        <Button
          ref={sendRef}
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void send()}
          // Never disabled while it runs (it would drop focus); only for an unusable address, and until the
          // list's first answer, before which nothing on screen can say what Send would switch off.
          disabled={!ready || list === 'loading'}
          aria-busy={enrol.pending || undefined}
          aria-describedby={warning ? warningId : undefined}
          data-testid={`mfa-enroll-${kind}`}
        >
          {enrol.pending ? <Spinner className="h-4 w-4 text-current" /> : <Plus aria-hidden="true" className="h-4 w-4" />}
          {t(list === 'active' ? copy.replace : copy.enrol)}
        </Button>
      </div>
      {/* A list that can't be read gets the weight of the turn-off warning: Send may switch a factor off. */}
      {warning && list === 'unknown' && (
        <div
          id={warningId}
          className="mt-2 flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm text-warning-strong"
        >
          <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="min-w-0">{t(warning)}</div>
        </div>
      )}
      {warning && list !== 'unknown' && (
        <div id={warningId} className="mt-2 text-xs leading-4 text-muted-foreground">
          {t(warning)}
        </div>
      )}
      {demoted && list !== 'active' && (
        <div className="mt-2 text-xs font-medium leading-4 text-foreground">{t(copy.previousOff)}</div>
      )}
      {awaiting && (
        <form onSubmit={confirm} noValidate className="mt-3 flex flex-wrap items-end gap-2">
          <div className="flex min-w-[10rem] flex-col gap-1.5">
            <Label htmlFor={codeId} className="text-xs font-normal text-muted-foreground">
              {t('settings.mfa.verify_code_label')}
            </Label>
            <Input
              id={codeId}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              spellCheck={false}
              dir="ltr"
              className="font-mono"
              autoFocus
              data-testid={`mfa-verify-code-${kind}`}
            />
          </div>
          <Button
            type="submit"
            size="sm"
            disabled={!normalizeOtp(code)}
            aria-busy={verify.pending || undefined}
            data-testid={`mfa-verify-${kind}`}
          >
            {verify.pending ? <Spinner className="h-4 w-4 text-current" /> : <ShieldCheck aria-hidden="true" className="h-4 w-4" />}
            {t('settings.mfa.verify_activate')}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={closeStep}>
            {t('actions.cancel')}
          </Button>
        </form>
      )}
    </SettingsField>
  )
}
