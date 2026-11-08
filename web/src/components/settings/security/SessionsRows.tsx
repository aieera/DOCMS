import { useId, useRef, useState, type Ref } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { TFunction } from 'i18next'
import { Monitor, Smartphone } from 'lucide-react'
import { Trans, useTranslation } from 'react-i18next'

import { SILENT } from '@/api/callOptions'
import { listSessions, revokeAllSessions, revokeSession, type SessionRow } from '@/api/auth'
import { reportMutationFailure } from '@/lib/reportMutationFailure'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { Spinner } from '@/components/ui/Spinner'
import { Button } from '@/components/ui/shadcn/button'
import { ConfirmDialog } from '@/components/ui/shadcn/confirm-dialog'
import { isolate } from '@/lib/bidi'
import { formatRelativeTime } from '@/lib/formatters'
import { notify } from '@/lib/notify'
import { parseUA } from '@/lib/userAgent'

import { SettingsField } from '../SettingsField'
import { LoadFailed, RefreshFailed } from '../LoadFailed'
import { useRetryFocus, useRowFocus } from './rowFocus'
import { usePendingIds } from './usePendingIds'
import { useSingleCall } from './useSingleCall'

const QUERY_KEY = ['auth', 'sessions']
const NONE: SessionRow[] = []

/** "{os} · {browser}" in the UI's language; the product names stay as they are. */
function deviceName(t: TFunction<'common'>, userAgent: string): string {
  const { os, browser } = parseUA(userAgent)
  if (!os && !browser) return t('settings.sec.unknown_device')
  return t('settings.security.device', {
    os: os ?? t('settings.sec.generic_os'),
    browser: browser ?? t('settings.sec.generic_browser'),
  })
}

/**
 * "Where you're signed in", a row of the Security card. Each session but this one can be signed out;
 * the server would take this one too (session.go:279), so the screen never offers it (PF-1).
 */
export function SessionsRows() {
  const { t } = useTranslation('common')
  const qc = useQueryClient()
  const labelId = useId()
  const helpId = useId()
  const query = useQuery({ queryKey: QUERY_KEY, queryFn: () => listSessions(SILENT) })
  const sessions = query.data ?? NONE
  const listRef = useRef<HTMLUListElement>(null)
  const allRef = useRef<HTMLButtonElement>(null)
  const focus = useRowFocus(() => listRef.current)
  const onRetried = useRetryFocus(query.isSuccess, () => listRef.current)
  const rowsOut = usePendingIds<string>()
  const pending = rowsOut.pending
  const [confirming, setConfirming] = useState(false)
  const all = useSingleCall()

  const otherIds = () => (qc.getQueryData<SessionRow[]>(QUERY_KEY) ?? NONE).filter((s) => !s.is_current).map((s) => s.id)

  // Not a disabled button while it runs: a focused button that goes disabled drops focus.
  const signOut = async (session: SessionRow, device: string) => {
    if (rowsOut.isRunning(session.id)) return
    rowsOut.set(session.id, true)
    try {
      await revokeSession(session.id, SILENT)
      focus.leaving(otherIds(), session.id)
      qc.setQueryData<SessionRow[]>(QUERY_KEY, (rows) => rows?.filter((s) => s.id !== session.id))
      void qc.invalidateQueries({ queryKey: QUERY_KEY })
      notify.success(t('settings.security.signed_out', { device: isolate(device) }))
    } catch (err) {
      reportMutationFailure(t('settings.security.sign_out_failed'), err)
    } finally {
      rowsOut.set(session.id, false)
    }
  }

  const signOutOthers = () =>
    all.run(
      async () => {
        await revokeAllSessions(SILENT)
        // The button goes with the other sessions.
        focus.moveFrom('all', allRef.current, listRef.current)
        qc.setQueryData<SessionRow[]>(QUERY_KEY, (rows) => rows?.filter((s) => s.is_current))
        void qc.invalidateQueries({ queryKey: QUERY_KEY })
        notify.success(t('settings.security.signed_out_others'))
      },
      (err) => reportMutationFailure(t('settings.security.sign_out_others_failed'), err),
    )

  // Fail closed: with no row marked as this one, any button could sign the user out of this session,
  // and the dialog's "You stay signed in here" would not hold (service/session.go:228-236).
  const knowsCurrent = sessions.some((s) => s.is_current)

  // A list on screen stays when a later read fails, under a line that says it may be out of date.
  const retry = () => {
    onRetried()
    void query.refetch()
  }
  let body
  if (query.data === undefined && query.isError) {
    body = (
      <LoadFailed message={t('settings.sec.sessions_error')} retryTestId="sessions-retry" onRetry={retry} />
    )
  } else if (query.data === undefined) {
    body = <Spinner className="h-4 w-4 text-muted-foreground" />
  } else if (sessions.length === 0) {
    body = <div className="text-sm text-muted-foreground">{t('settings.sec.no_sessions')}</div>
  } else {
    body = (
      <>
        <ul
          ref={listRef}
          tabIndex={-1}
          aria-labelledby={labelId}
          data-testid="session-list"
          className="flex flex-col gap-2.5 outline-none"
        >
          {sessions.map((session) => {
            const device = deviceName(t, session.user_agent)
            return (
              <SessionItem
                key={session.id}
                session={session}
                device={device}
                pending={pending.has(session.id)}
                onSignOut={knowsCurrent ? () => void signOut(session, device) : undefined}
                buttonRef={focus.bind(session.id)}
              />
            )
          })}
        </ul>
        {knowsCurrent && sessions.length > 1 && (
          <Button
            ref={allRef}
            type="button"
            variant="outline"
            size="sm"
            data-testid="revoke-all-sessions"
            aria-busy={all.pending || undefined}
            onClick={() => setConfirming(true)}
            className="mt-3 text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            {all.pending && <Spinner className="h-4 w-4 text-current" />}
            {t('settings.security.sign_out_others')}
          </Button>
        )}
      </>
    )
  }

  return (
    <>
      <SettingsField
        label={t('settings.security.sessions')}
        labelId={labelId}
        help={t('settings.security.sessions_help')}
        helpId={helpId}
      >
        <RefreshFailed show={query.isRefetchError} onRetry={retry} />
        {body}
      </SettingsField>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('settings.security.sign_out_others_title')}
        description={t('settings.security.sign_out_others_body')}
        confirmLabel={t('account.sign_out')}
        destructive
        // Closes at once and shows the wait on its opener, so no focused button goes disabled.
        onConfirm={() => {
          setConfirming(false)
          void signOutOthers()
        }}
        onCloseAutoFocus={(event) => focus.dialogClosed(event, 'all', allRef.current)}
      />
    </>
  )
}

interface SessionItemProps {
  session: SessionRow
  device: string
  pending: boolean
  /** Absent when the list marks no session as this one: then no row may be signed out. */
  onSignOut?: () => void
  buttonRef: Ref<HTMLButtonElement>
}

function SessionItem({ session, device, pending, onSignOut, buttonRef }: SessionItemProps) {
  const { t } = useTranslation('common')
  const Icon = parseUA(session.user_agent).mobile ? Smartphone : Monitor
  // The server knows when and from where a session signed in (service/session.go:51-61), not when it
  // was last used: last_activity_at moves only on the auth service's own checks, every 3 minutes at
  // most and never for document traffic. So only this one, in use right now, reads "Active now".
  const when = formatRelativeTime(session.created_at)
  let seen
  if (session.is_current) seen = t('settings.security.this_device_now')
  else if (session.ip_address) {
    seen = (
      <Trans
        t={t}
        i18nKey="settings.security.session_signed_in"
        values={{ ip: session.ip_address, when }}
        components={[<bdi key="ip" dir="ltr" />]}
      />
    )
  } else seen = t('settings.security.session_signed_in_no_ip', { when })

  return (
    <li data-testid={`session-row-${session.id}`} className="flex items-center gap-3 rounded-[10px] border p-3">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Icon aria-hidden="true" className="h-4 w-4" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="break-words text-sm font-medium leading-5 text-foreground">{device}</div>
        {/* A <div>: under RTL a <p> gets `unicode-bidi: plaintext` (globals.css), and an IPv6 address
            is long enough to need its own break points: break-words gives them. */}
        <div className="break-words text-xs leading-4 text-muted-foreground">{seen}</div>
      </div>
      {session.is_current && (
        <StatusBadge tone="chart-2" className="shrink-0">
          {t('settings.security.current')}
        </StatusBadge>
      )}
      {!session.is_current && onSignOut && (
        <Button
          ref={buttonRef}
          type="button"
          variant="ghost"
          size="sm"
          className="shrink-0"
          aria-label={t('settings.security.sign_out_of', { device: isolate(device) })}
          aria-busy={pending || undefined}
          onClick={onSignOut}
        >
          {pending && <Spinner className="h-4 w-4 text-current" />}
          {t('account.sign_out')}
        </Button>
      )}
    </li>
  )
}
