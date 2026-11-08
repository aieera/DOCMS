import { useRef, useState, type Ref } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell, Fingerprint, Mail, MessageSquare, Smartphone, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { SILENT } from '@/api/callOptions'
import { disableMFAMethod, listMyEnrolledMethods, type EnrolledMethod, type MFAMethod } from '@/api/mfa'
import { reportMutationFailure } from '@/lib/reportMutationFailure'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { Spinner } from '@/components/ui/Spinner'
import { Button } from '@/components/ui/shadcn/button'
import { ConfirmDialog } from '@/components/ui/shadcn/confirm-dialog'
import { isolateLtr } from '@/lib/bidi'
import type { DotTone } from '@/lib/tones'
import { notify } from '@/lib/notify'
import { useAuthStore } from '@/store/authStore'

import { SettingsCard } from '../SettingsCard'
import { SettingsField } from '../SettingsField'
import { EnrolMethodRow, type EnrolListState } from './EnrolMethodRow'
import { LoadFailed, RefreshFailed } from '../LoadFailed'
import { METHODS_KEY, leavesNoFactor, leavingKinds, setLeaving } from './lastFactor'
import { useRetryFocus, useRowFocus } from './rowFocus'
import { usePendingIds } from './usePendingIds'

const NONE: EnrolledMethod[] = []

// Only these have a row the server turns off (service/mfa_methods.go:655-665). A 204 for totp, push
// or passkey changes nothing, so those rows are information only (PF-15); two-step is the switch's job.
const REMOVABLE: ReadonlySet<MFAMethod> = new Set(['email', 'sms'])

const ICONS: Record<MFAMethod, LucideIcon> = {
  passkey: Fingerprint,
  totp: Smartphone,
  push: Bell,
  email: Mail,
  sms: MessageSquare,
}

// Today's scale (the server's MethodStrength, mfa_methods.go:58-73), now in words.
function strength(n: number): { key: string; tone: DotTone } | null {
  if (n >= 5) return { key: 'settings.mfa.strength_strongest', tone: 'chart-2' }
  if (n >= 3) return { key: 'settings.mfa.strength_strong', tone: 'chart-2' }
  if (n === 2) return { key: 'settings.mfa.strength_medium', tone: 'chart-5' }
  if (n === 1) return { key: 'settings.mfa.strength_weak', tone: 'destructive' }
  return null
}

/**
 * Other verification methods (ADR 0063), the last card of Security: what is set up, in the server's
 * order (strongest first, never re-sorted here), email and SMS enrolment, and the push note.
 */
export function OtherMethodsCard() {
  const { t } = useTranslation('common')
  const qc = useQueryClient()
  const twoStepOn = useAuthStore((s) => s.user?.mfa_enabled === true)
  const query = useQuery({ queryKey: METHODS_KEY, queryFn: () => listMyEnrolledMethods(SILENT) })
  const methods = query.data ?? NONE
  const cardRef = useRef<HTMLDivElement>(null)
  const heading = () => cardRef.current?.querySelector<HTMLElement>('h2')
  const focus = useRowFocus(heading)
  const onRetried = useRetryFocus(query.isSuccess, heading)
  const rowsOut = usePendingIds<MFAMethod>()
  const pending = rowsOut.pending
  const [removing, setRemoving] = useState<EnrolledMethod | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const refresh = () => void qc.invalidateQueries({ queryKey: METHODS_KEY })
  // A method the server adds later has no words yet: its token, as it is, left to right.
  const methodName = (m: MFAMethod) => t(`settings.mfa.method_${m}`, { defaultValue: isolateLtr(m) })
  // A list the card hasn't read, or whose last read failed, says nothing about what is live (C-1).
  const known = query.data !== undefined && !query.isError
  const listState = (kind: MFAMethod): EnrolListState => {
    if (query.isError) return 'unknown'
    if (query.data === undefined) return 'loading'
    return methods.some((m) => m.method === kind) ? 'active' : 'absent'
  }
  // A code went out: a live factor of this kind is pending on the server now (mfa_methods.go:227-238).
  // Off the list at once, so the card is right even if the next read fails.
  const sent = (kind: MFAMethod) => {
    qc.setQueryData<EnrolledMethod[]>(METHODS_KEY, (rows) => rows?.filter((m) => m.method !== kind))
    refresh()
  }
  const retry = () => {
    onRetried()
    void query.refetch()
  }

  const remove = async (m: EnrolledMethod) => {
    if (rowsOut.isRunning(m.method)) return
    rowsOut.set(m.method, true)
    // On its way out, it is no way in for the other rows' warnings (C M-2).
    setLeaving(qc, m.method, true)
    try {
      await disableMFAMethod(m.method, SILENT)
      const ids = (qc.getQueryData<EnrolledMethod[]>(METHODS_KEY) ?? NONE).map((x) => x.method).filter((x) => REMOVABLE.has(x))
      focus.leaving(ids, m.method)
      qc.setQueryData<EnrolledMethod[]>(METHODS_KEY, (rows) => rows?.filter((x) => x.method !== m.method))
      refresh()
      notify.success(t('settings.mfa.disabled'))
    } catch (err) {
      reportMutationFailure(t('settings.mfa.remove_failed'), err)
    } finally {
      rowsOut.set(m.method, false)
      setLeaving(qc, m.method, false)
    }
  }

  // A list on screen stays when a later read fails, under a line that says it may be out of date.
  let list
  if (query.data === undefined && query.isError) {
    list = (
      <LoadFailed message={t('settings.security.methods_failed')} onRetry={retry} />
    )
  } else if (query.data === undefined) list = <Spinner className="h-4 w-4 text-muted-foreground" />
  else if (methods.length === 0) list = <div className="text-sm text-muted-foreground">{t('settings.mfa.none_enrolled')}</div>
  else {
    list = (
      <ul data-testid="mfa-method-list" className="flex flex-col gap-2.5">
        {methods.map((m) => (
          <MethodItem
            key={m.method}
            method={m}
            name={methodName(m.method)}
            pending={pending.has(m.method)}
            buttonRef={focus.bind(m.method)}
            onRemove={
              REMOVABLE.has(m.method)
                ? () => {
                    setRemoving(m)
                    setConfirmOpen(true)
                  }
                : undefined
            }
          />
        ))}
      </ul>
    )
  }

  const removingName = removing ? methodName(removing.method) : ''
  return (
    <div ref={cardRef} data-testid="other-methods-card">
      <SettingsCard title={t('settings.security.other_methods')} lead={t('settings.security.other_methods_lead')}>
        <SettingsField label={t('settings.mfa.enrolled')}>
          <RefreshFailed show={query.isRefetchError} onRetry={retry} />
          {list}
        </SettingsField>
        {/* An enrolment over an active factor demotes it at once (S-1): the row says so, and the list is
            read again when the code is sent. */}
        <EnrolMethodRow kind="email" list={listState('email')} onSent={() => sent('email')} onChanged={refresh} />
        <EnrolMethodRow kind="sms" list={listState('sms')} onSent={() => sent('sms')} onChanged={refresh} />
        <SettingsField label={t('settings.mfa.method_push')} help={t('settings.mfa.push_hint')}>
          <div className="text-sm text-muted-foreground">{t('settings.mfa.push_body')}</div>
        </SettingsField>
      </SettingsCard>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t('settings.mfa.remove_method_title', { method: removingName })}
        description={
          <div className="flex flex-col gap-2">
            <div>{t('settings.mfa.remove_method_body')}</div>
            {removing && leavesNoFactor(known ? methods : undefined, twoStepOn, removing.method, leavingKinds(qc)) && (
              <div className="font-medium text-foreground">{t('settings.mfa.remove_method_last')}</div>
            )}
          </div>
        }
        confirmLabel={t('actions.remove')}
        destructive
        // Closes at once; the wait shows on the row's button, which stays enabled and keeps focus.
        onConfirm={() => {
          setConfirmOpen(false)
          if (removing) void remove(removing)
        }}
        onCloseAutoFocus={(event) =>
          focus.dialogClosed(event, removing?.method ?? null, removing ? focus.control(removing.method) : null)
        }
      />
    </div>
  )
}

interface MethodItemProps {
  method: EnrolledMethod
  name: string
  pending: boolean
  onRemove?: () => void
  buttonRef: Ref<HTMLButtonElement>
}

function MethodItem({ method, name, pending, onRemove, buttonRef }: MethodItemProps) {
  const { t } = useTranslation('common')
  const Icon = ICONS[method.method] ?? Smartphone
  const rated = strength(method.strength)
  return (
    <li data-testid={`mfa-method-${method.method}`} className="flex items-center gap-3 rounded-[10px] border p-3">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Icon aria-hidden="true" className="h-4 w-4" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium leading-5 text-foreground">{name}</span>
          {rated && <StatusBadge tone={rated.tone}>{t(rated.key)}</StatusBadge>}
        </div>
        {/* A <div> around the isolate: a <p> holding only it would sit on the wrong edge under RTL. */}
        {method.destination && (
          <div className="break-words text-xs leading-4 text-muted-foreground">
            <bdi dir="ltr">{method.destination}</bdi>
          </div>
        )}
      </div>
      {onRemove && (
        <Button
          ref={buttonRef}
          type="button"
          variant="ghost"
          size="sm"
          className="shrink-0"
          aria-label={t('settings.mfa.remove_method', { method: name })}
          aria-busy={pending || undefined}
          onClick={onRemove}
        >
          {pending && <Spinner className="h-4 w-4 text-current" />}
          {t('actions.remove')}
        </Button>
      )}
    </li>
  )
}
