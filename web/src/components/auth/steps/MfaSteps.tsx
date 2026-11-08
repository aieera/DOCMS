import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { Trans, useTranslation } from 'react-i18next'
import { Bell, Fingerprint, Loader2, Mail, MessageSquare, Smartphone, type LucideIcon } from 'lucide-react'

import type { MFAMethod } from '@/api/mfa'
import { AuthStepHeading } from '@/components/auth/AuthStepHeading'
import { digitsOnly } from '@/lib/authCodes'
import type { SignInController } from '../useSignIn'
import { SubmitButton } from '../SubmitButton'
import { BackButton, StepAlert, StepButton } from './CredentialFields'
import { MfaCodeField } from './MfaCodeField'
import { codeComplete, recoveryComplete } from './mfaCode'
import { handFocusOn, useAfterAttempt, useEntryFocus } from './useCredentialFields'

// The second-factor steps of sign-in (spec SP6 4.3): the method picker, the code, and a recovery code
// (DEF-05). Like the steps before them, each is a <form> named by its h1 and checks its own field; the
// controller (useMfaChallenge) talks to the server. A code is never shown back or logged.

interface StepProps {
  c: SignInController
}

const ICON: Record<MFAMethod, LucideIcon> = {
  passkey: Fingerprint,
  totp: Smartphone,
  push: Bell,
  email: Mail,
  sms: MessageSquare,
}

const ROW =
  'flex min-h-[52px] w-full items-center gap-3 rounded-[10px] border bg-outline-bg px-3 py-2 text-start shadow-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo aria-disabled:pointer-events-none aria-disabled:opacity-50'

const firstRow = (rows: RefObject<HTMLDivElement>) => rows.current?.querySelector<HTMLElement>('[data-focus]')

export function MfaPickerStep({ c }: StepProps) {
  const { t } = useTranslation('auth')
  const rows = useRef<HTMLDivElement>(null)
  const [picked, setPicked] = useState<MFAMethod | null>(null)
  const form = useEntryFocus(c, () => firstRow(rows))
  // A row leaves when its method can't run here (a 409, passkeys off), and it may have had focus.
  useEffect(() => {
    handFocusOn(firstRow(rows))
  }, [c.methods])
  const busy = c.pending || c.blockedUntil !== null

  return (
    <form
      ref={form}
      aria-labelledby="mfa-picker-title"
      noValidate
      onSubmit={(e) => e.preventDefault()}
      data-testid="mfa-picker"
      className="flex flex-col gap-6"
    >
      <AuthStepHeading id="mfa-picker-title" title={t('common:settings.security.two_step')} lead={t('mfa.picker_lead')} />
      <StepAlert alert={c.alert} />
      <div ref={rows} className="flex flex-col gap-2">
        {c.methods.map((m) => {
          const Icon = ICON[m.method]
          const id = `mfa-pick-${m.method}`
          // `aria-disabled`, not `disabled`, while a start runs or a wait does: the row keeps focus.
          const starting = c.pending && picked === m.method
          return (
            <button
              key={m.method}
              type="button"
              data-testid={id}
              data-focus={id}
              aria-disabled={busy || undefined}
              aria-busy={starting || undefined}
              onClick={() => {
                if (busy) return
                setPicked(m.method)
                void c.pickMethod(m)
              }}
              className={ROW}
            >
              <span
                aria-hidden="true"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted text-foreground"
              >
                {starting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{t(`common:settings.mfa.method_${m.method}`)}</span>
                {/* A block of its own (inheriting the page's direction) around an isolated address:
                    `dir="ltr"` on the block would push it to the left edge in Arabic. */}
                {m.destination ? (
                  <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">
                    <bdi dir="ltr">{m.destination}</bdi>
                  </span>
                ) : null}
              </span>
            </button>
          )
        })}
      </div>
      <BackButton onClick={c.back} />
    </form>
  )
}

export function MfaVerifyStep({ c }: StepProps) {
  const { t } = useTranslation('auth')
  const method = c.chosen?.method ?? 'totp'
  const destination = c.chosen?.destination
  const push = method === 'push'
  const codeRef = useRef<HTMLInputElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const verifyRef = useRef<HTMLButtonElement>(null)
  const [code, setCode] = useState('')
  const [incomplete, setIncomplete] = useState(false)
  const submitted = useRef(false)
  const form = useEntryFocus(c, () => (push ? verifyRef.current : codeRef.current))
  // Push has no field: its wait hands focus to the heading.
  useAfterAttempt(c, submitted, push ? headingRef : codeRef, () => {
    setCode('')
    setIncomplete(false)
  })
  // The ways on stay put while a request runs: its answer would land on the next step as its own.
  const held = c.pending || undefined
  const resend = () => {
    submitted.current = true
    void c.resendCode()
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!push && !codeComplete(method, code)) {
      // Drawn before the focus moves, so the field is announced with its error.
      flushSync(() => setIncomplete(true))
      codeRef.current?.focus()
      return
    }
    submitted.current = true
    await c.verifyCode(code)
  }

  const lead = destination ? (
    <Trans i18nKey="auth:mfa.sent_to" values={{ destination }} components={[<bdi key="to" dir="ltr" />]} />
  ) : method === 'totp' ? (
    t('mfa.totp_lead')
  ) : undefined

  return (
    <form
      ref={form}
      aria-labelledby="mfa-verify-title"
      noValidate
      onSubmit={submit}
      data-testid="mfa-verify"
      className="flex flex-col gap-6"
    >
      <AuthStepHeading
        id="mfa-verify-title"
        headingRef={headingRef}
        title={t(`mfa.verify_title_${method}`)}
        lead={lead ? <span className="[overflow-wrap:anywhere]">{lead}</span> : undefined}
      />
      <StepAlert alert={c.alert} />
      {push ? (
        <div className="rounded-[10px] border bg-muted p-3 text-[13px] leading-[19px] text-foreground">
          <p>{t('mfa.push_note')}</p>
        </div>
      ) : (
        <MfaCodeField
          ref={codeRef}
          label={t('common:settings.mfa.verify_code_label')}
          name="one-time-code"
          data-testid="mfa-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          value={code}
          incomplete={incomplete}
          onValue={(value) => {
            // Arabic-Indic digits become ASCII; spaces and dashes from a pasted "123 456" go.
            setCode(digitsOnly(value))
            setIncomplete(false)
            c.clearAlert()
          }}
        />
      )}
      <div className="flex flex-col gap-3">
        <SubmitButton pending={c.pending} blocked={c.blockedUntil !== null} buttonRef={verifyRef}>
          {t('mfa.verify')}
        </SubmitButton>
        {/* Email and SMS: the code may never come (server review C2). The note after it says the
            earlier code may stop working, so an older message isn't typed against a newer code. */}
        {method === 'email' || method === 'sms' ? (
          <StepButton
            variant="ghost"
            data-testid="mfa-resend"
            aria-disabled={held ?? (c.blockedUntil !== null || undefined)}
            onClick={resend}
          >
            {t('mfa.resend')}
          </StepButton>
        ) : null}
        <StepButton
          variant="ghost"
          data-testid="mfa-use-recovery"
          data-focus="mfa-use-recovery"
          aria-disabled={held}
          onClick={() => c.goTo('mfa-recovery', 'mfa-use-recovery')}
        >
          {t('mfa.use_recovery')}
        </StepButton>
        {c.methods.length > 1 ? (
          <StepButton
            variant="ghost"
            data-testid="mfa-other-method"
            aria-disabled={held}
            onClick={() => c.returnTo('mfa-picker')}
          >
            {t('mfa.other_method')}
          </StepButton>
        ) : null}
      </div>
    </form>
  )
}

export function MfaRecoveryStep({ c }: StepProps) {
  const { t } = useTranslation('auth')
  const inputRef = useRef<HTMLInputElement>(null)
  const [code, setCode] = useState('')
  const [incomplete, setIncomplete] = useState(false)
  const submitted = useRef(false)
  const form = useEntryFocus(c, () => inputRef.current)
  useAfterAttempt(c, submitted, inputRef, () => {
    setCode('')
    setIncomplete(false)
  })

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!recoveryComplete(code)) {
      flushSync(() => setIncomplete(true))
      inputRef.current?.focus()
      return
    }
    submitted.current = true
    await c.verifyRecovery(code)
  }

  return (
    <form ref={form} aria-labelledby="mfa-recovery-title" noValidate onSubmit={submit} className="flex flex-col gap-6">
      <AuthStepHeading id="mfa-recovery-title" title={t('mfa.use_recovery')} lead={t('mfa.recovery_lead')} />
      <StepAlert alert={c.alert} />
      {/* As typed, hyphen or not: the code is normalised when it is sent (lib/authCodes). */}
      <MfaCodeField
        ref={inputRef}
        label={t('common:settings.totp.recovery_label')}
        name="recovery-code"
        data-testid="mfa-recovery-code"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        className="font-mono"
        value={code}
        incomplete={incomplete}
        onValue={(value) => {
          setCode(value)
          setIncomplete(false)
          c.clearAlert()
        }}
      />
      <div className="flex flex-col gap-3">
        <SubmitButton pending={c.pending} blocked={c.blockedUntil !== null}>
          {t('mfa.verify')}
        </SubmitButton>
        <BackButton onClick={c.back} held={c.pending} />
      </div>
    </form>
  )
}
