import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { TFunction } from 'i18next'
import { Fingerprint, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { SILENT } from '@/api/callOptions'
import { httpStatus } from '@/api/client'
import { listMyEnrolledMethods } from '@/api/mfa'
import { deletePasskey, isWebAuthnSupported, listPasskeys, type PasskeyView } from '@/api/webauthn'
import { reportMutationFailure } from '@/lib/reportMutationFailure'
import { Spinner } from '@/components/ui/Spinner'
import { Button } from '@/components/ui/shadcn/button'
import { ConfirmDialog } from '@/components/ui/shadcn/confirm-dialog'
import { isolate, isolateLtr } from '@/lib/bidi'
import { formatRelativeTime, intlLocale } from '@/lib/formatters'
import { focusIsLost } from '@/lib/focusIsLost'
import { notify } from '@/lib/notify'
import { useAuthStore } from '@/store/authStore'

import { SettingsCard } from '../SettingsCard'
import { AddPasskeyDialog } from './AddPasskeyDialog'
import { Blocker, PasskeyItem } from './PasskeyItem'
import { METHODS_KEY, dropMethod, leavesNoFactor, leavingKinds, setLeaving } from './lastFactor'
import { LoadFailed, RefreshFailed } from '../LoadFailed'
import { useRetryFocus, useRowFocus } from './rowFocus'
import { usePendingIds } from './usePendingIds'

const PASSKEYS_KEY = ['passkeys']
const NONE: PasskeyView[] = []
const BODY = 'px-6 pb-5 max-[800px]:px-4 [@container_(max-width:479px)]:px-4'
const TRANSPORTS = new Set(['usb', 'nfc', 'ble', 'hybrid', 'internal', 'smart-card'])

// Browsers only expose the passkey APIs in a "secure context" (HTTPS, or localhost). Over plain HTTP
// `PublicKeyCredential` is simply missing, which looks like an old browser; telling someone on the
// latest Chrome to update it sends them after the wrong problem, so the context is checked first.
function passkeyBlocker(): 'insecure-context' | 'unsupported-browser' | null {
  if (typeof window === 'undefined') return null
  if (window.isSecureContext === false) return 'insecure-context'
  return isWebAuthnSupported() ? null : 'unsupported-browser'
}

// The service's own 404 (webauthn_repo.go:119-121): this account has no such passkey. A 404 from
// anything in front of it (a gateway with no route) says nothing about the passkey.
const isGone = (err: unknown) =>
  httpStatus(err) === 404 && (err as { response?: { data?: { type?: unknown } } }).response?.data?.type === 'NOT_FOUND'

/** No other passkey stays: each one is `removing` or has a removal on its way (C M-2). */
const lastPasskey = (all: readonly PasskeyView[], removing: PasskeyView, pending: ReadonlySet<string>) =>
  all.every((k) => k.credential_id === removing.credential_id || pending.has(k.credential_id))

/** "USB, NFC · added last month · last used 2 days ago". An unknown transport keeps its own token. */
function passkeyMeta(t: TFunction<'common'>, p: PasskeyView): string {
  const names = p.transports.map((tr) => (TRANSPORTS.has(tr) ? t(`settings.security.transport.${tr}`) : isolateLtr(tr)))
  const locale = intlLocale()
  return t('settings.security.passkey_meta', {
    transports: names.length
      ? new Intl.ListFormat(locale, { style: 'short', type: 'unit' }).format(names)
      : t('settings.security.transport_unknown'),
    added:
      Date.now() - Date.parse(p.created_at) < 60_000
        ? t('settings.security.added_just_now')
        : t('settings.sec.added', { when: formatRelativeTime(p.created_at) }),
    used: p.last_used_at
      ? t('settings.sec.last_used', { when: formatRelativeTime(p.last_used_at) })
      : t('settings.sec.never_used'),
  })
}

/** Passkeys (ADR 0061), the second card of Security: list, add, and remove through a ConfirmDialog. */
export function PasskeysCard() {
  const { t } = useTranslation('common')
  const qc = useQueryClient()
  const blocker = passkeyBlocker()
  const query = useQuery({ queryKey: PASSKEYS_KEY, queryFn: () => listPasskeys(SILENT) })
  const passkeys = query.data ?? NONE
  // For the last-factor warning: the list the Other verification methods card reads.
  const methods = useQuery({ queryKey: METHODS_KEY, queryFn: () => listMyEnrolledMethods(SILENT) })
  const twoStepOn = useAuthStore((s) => s.user?.mfa_enabled === true)
  const cardRef = useRef<HTMLDivElement>(null)
  const addRef = useRef<HTMLButtonElement>(null)
  const heading = () => cardRef.current?.querySelector<HTMLElement>('h2')
  const focus = useRowFocus(heading)
  const onRetried = useRetryFocus(query.isSuccess, heading)
  const rowsOut = usePendingIds<string>()
  const pending = rowsOut.pending
  const [adding, setAdding] = useState(false)
  const [removing, setRemoving] = useState<PasskeyView | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const justAdded = useRef(false)

  // The first passkey replaces the empty state and its button, which opened the dialog. Whichever
  // comes first, the list or the dialog's close, focus ends on the list's Add button.
  useEffect(() => {
    if (!justAdded.current || !addRef.current) return
    justAdded.current = false
    if (focusIsLost()) addRef.current.focus()
  }, [passkeys])

  const added = (p: PasskeyView) => {
    justAdded.current = true
    // The 201's created_at is Go's zero time (no RETURNING, webauthn_repo.go:65-83): it was added now.
    const fresh = { ...p, created_at: new Date().toISOString() }
    qc.setQueryData<PasskeyView[]>(PASSKEYS_KEY, (rows) => [...(rows ?? NONE).filter((k) => k.credential_id !== p.credential_id), fresh])
    void qc.invalidateQueries({ queryKey: PASSKEYS_KEY })
    void qc.invalidateQueries({ queryKey: METHODS_KEY })
  }

  // While every passkey left is on its way out, passkeys are no way in for the other cards (C M-2).
  const markLeaving = () => {
    const rows = qc.getQueryData<PasskeyView[]>(PASSKEYS_KEY) ?? NONE
    setLeaving(qc, 'passkey', rows.length > 0 && rows.every((k) => rowsOut.isRunning(k.credential_id)))
  }

  const remove = async (p: PasskeyView) => {
    if (rowsOut.isRunning(p.credential_id)) return
    rowsOut.set(p.credential_id, true)
    markLeaving()
    try {
      try {
        await deletePasskey(p.credential_id, SILENT)
      } catch (err) {
        // Already gone (another tab, another device): what the user asked for is true.
        if (!isGone(err)) throw err
      }
      const ids = (qc.getQueryData<PasskeyView[]>(PASSKEYS_KEY) ?? NONE).map((k) => k.credential_id)
      focus.leaving(ids, p.credential_id)
      const left = qc.setQueryData<PasskeyView[]>(PASSKEYS_KEY, (rows) => rows?.filter((k) => k.credential_id !== p.credential_id))
      // The last one gone: the methods list says so now, not on its next read (C M-1).
      if (left?.length === 0) dropMethod(qc, 'passkey')
      void qc.invalidateQueries({ queryKey: PASSKEYS_KEY })
      void qc.invalidateQueries({ queryKey: METHODS_KEY })
      notify.success(t('settings.sec.passkey_removed'))
    } catch (err) {
      reportMutationFailure(t('settings.security.passkey_remove_failed'), err)
    } finally {
      rowsOut.set(p.credential_id, false)
      markLeaving()
    }
  }

  const supported = blocker === null
  // A list on screen stays when a later read fails, under a line that says it may be out of date.
  const retry = () => {
    onRetried()
    void query.refetch()
  }
  let body
  if (query.data === undefined && query.isError) {
    body = (
      <LoadFailed message={t('settings.security.passkeys_failed')} onRetry={retry} />
    )
  } else if (query.data === undefined) {
    body = <Spinner className="h-4 w-4 text-muted-foreground" />
  } else if (passkeys.length === 0) {
    body = (
      <div className="rounded-[10px] border border-dashed p-6 text-center">
        <Fingerprint aria-hidden="true" className="mx-auto mb-2 h-8 w-8 text-muted-foreground" />
        <div className="text-sm font-medium text-foreground">{t('settings.sec.none_yet')}</div>
        <div className="mx-auto mb-4 mt-1 max-w-sm text-sm text-muted-foreground">{t('settings.sec.none_yet_body')}</div>
        <Button type="button" size="sm" onClick={() => setAdding(true)} disabled={!supported} data-testid="add-first-passkey">
          <Plus aria-hidden="true" className="h-4 w-4" />
          {t('settings.sec.add_first')}
        </Button>
      </div>
    )
  } else {
    body = (
      <>
        <ul data-testid="passkey-list" className="flex flex-col gap-2.5">
          {passkeys.map((p) => (
            <PasskeyItem
              key={p.credential_id}
              passkey={p}
              meta={passkeyMeta(t, p)}
              pending={pending.has(p.credential_id)}
              buttonRef={focus.bind(p.credential_id)}
              onRemove={() => {
                setRemoving(p)
                setConfirmOpen(true)
              }}
            />
          ))}
        </ul>
        <Button
          ref={addRef}
          type="button"
          variant="outline"
          size="sm"
          className="mt-3"
          onClick={() => setAdding(true)}
          disabled={!supported}
          data-testid="add-passkey"
        >
          <Plus aria-hidden="true" className="h-4 w-4" />
          {t('settings.sec.add_passkey')}
        </Button>
      </>
    )
  }

  return (
    <div ref={cardRef} data-testid="passkeys-card">
      <SettingsCard title={t('settings.security.passkeys')} lead={t('settings.security.passkeys_lead')}>
        <div className={BODY}>
          {blocker && <Blocker kind={blocker} />}
          <RefreshFailed show={query.isRefetchError} onRetry={retry} />
          {body}
        </div>
      </SettingsCard>
      {adding && <AddPasskeyDialog onAdded={added} onClose={() => setAdding(false)} nearFocus={addRef} />}
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t('settings.security.remove_passkey_title', { name: isolate(removing?.name ?? '') })}
        description={
          <div className="flex flex-col gap-2">
            <div>{t('settings.security.remove_passkey_body')}</div>
            {/* The server has no guard (webauthn_flows.go:443-453): the warning is all there is. */}
            {removing && lastPasskey(passkeys, removing, pending) &&
              leavesNoFactor(methods.isError ? undefined : methods.data, twoStepOn, 'passkey', leavingKinds(qc)) && (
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
          focus.dialogClosed(event, removing?.credential_id ?? null, removing ? focus.control(removing.credential_id) : null)
        }
      />
    </div>
  )
}
