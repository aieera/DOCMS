import { useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Trans, useTranslation } from 'react-i18next'

import { SILENT } from '@/api/callOptions'
import { deleteSnooze, listSnoozes, type Snooze } from '@/api/notification-prefs'
import { reportMutationFailure } from '@/lib/reportMutationFailure'
import { Button } from '@/components/ui/shadcn/button'
import { useAppMutation } from '@/hooks/useAppMutation'
import { isolate } from '@/lib/bidi'
import { formatDateTime } from '@/lib/formatters'
import { notify } from '@/lib/notify'

import { SettingsCard } from '../SettingsCard'
import { CardBody } from './CardBody'
import { eventLabel, hasEventCopy } from './eventCopy'

const QUERY_KEY = ['notif-snoozes']
const NO_SNOOZES: Snooze[] = []

export function SnoozesCard() {
  const { t } = useTranslation('common')
  const qc = useQueryClient()
  const query = useQuery({ queryKey: QUERY_KEY, queryFn: () => listSnoozes(SILENT) })
  const snoozes = query.data ?? NO_SNOOZES

  const cardRef = useRef<HTMLDivElement>(null)
  const buttons = useRef(new Map<string, HTMLButtonElement>())
  const running = useRef(new Set<string>())

  // While the row is still there. Only the row's own focus moves: the user may have gone on.
  const handFocusOn = (id: string) => {
    if (document.activeElement !== buttons.current.get(id)) return
    const at = snoozes.findIndex((s) => s.id === id)
    const neighbour = snoozes[at + 1] ?? snoozes[at - 1]
    const next = neighbour ? buttons.current.get(neighbour.id) : cardRef.current?.querySelector('h2')
    next?.focus()
  }

  const cancel = useAppMutation({
    mutationFn: (id: string) => deleteSnooze(id, SILENT),
    onSuccess: (_, id) => {
      handFocusOn(id)
      qc.setQueryData<Snooze[]>(QUERY_KEY, (current) => current?.filter((s) => s.id !== id))
      void qc.invalidateQueries({ queryKey: QUERY_KEY })
      notify.success(t('settings.notif.snooze_cancelled'))
    },
    onError: (error) => reportMutationFailure(t('settings.notif.snooze_cancel_failed'), error),
    onSettled: (_, __, id) => {
      running.current.delete(id)
    },
  })

  const onCancel = (id: string) => {
    if (running.current.has(id)) return
    running.current.add(id)
    cancel.mutate(id)
  }

  const status = query.data ? 'ready' : query.isError ? 'error' : 'loading'

  return (
    <div ref={cardRef} data-testid="prefs-snoozes-section">
      <SettingsCard title={t('settings.notif.snoozes')}>
        <CardBody status={status} onRetry={() => void query.refetch()}>
          {snoozes.length === 0 ? (
            <p className="px-6 pb-5 text-sm text-muted-foreground max-[800px]:px-4 [@container_(max-width:479px)]:px-4">
              <Trans
                t={t}
                i18nKey="settings.notif.no_snoozes"
                components={[<Link key="inbox" to="/notifications" className="text-primary underline underline-offset-2" />]}
              />
            </p>
          ) : (
            <ul>
              {snoozes.map((snooze) => (
                <SnoozeRow
                  key={snooze.id}
                  snooze={snooze}
                  onCancel={() => onCancel(snooze.id)}
                  buttonRef={(el) => {
                    if (el) buttons.current.set(snooze.id, el)
                    else buttons.current.delete(snooze.id)
                  }}
                />
              ))}
            </ul>
          )}
        </CardBody>
      </SettingsCard>
    </div>
  )
}

interface SnoozeRowProps {
  snooze: Snooze
  onCancel: () => void
  buttonRef: (el: HTMLButtonElement | null) => void
}

function SnoozeRow({ snooze, onCancel, buttonRef }: SnoozeRowProps) {
  const { t } = useTranslation('common')
  const type = snooze.event_type
  // `*`, a named event, or a type outside the catalogue, which only has its id to show (PF-23).
  const raw = type !== '*' && !hasEventCopy(t, type)
  const name = type === '*' ? t('settings.notif.all_events') : raw ? type : eventLabel(t, type)
  return (
    <li
      data-testid={`snooze-row-${snooze.id}`}
      className="flex items-center gap-4 border-t px-6 py-3 max-[800px]:px-4 [@container_(max-width:479px)]:px-4"
    >
      <div className="min-w-0 flex-1">
        {/* A <div>: under RTL, globals.css gives a <p> `unicode-bidi: plaintext`, and a paragraph holding
            only an isolate falls back to LTR, which would put the id on the far edge of the row. */}
        <div className="break-words text-sm font-medium text-foreground">
          {raw ? <bdi dir="ltr">{type}</bdi> : name}
        </div>
        <p className="text-xs leading-4 text-muted-foreground">
          {t('settings.notif.snooze_until', { datetime: isolate(formatDateTime(snooze.until_at)) })}
        </p>
        {/* A <div> in the page's direction, the reason isolated in it: a <p dir="auto"> holding
            English sits on the far edge under RTL (seat B M-4). */}
        {snooze.reason && (
          <div className="break-words text-xs leading-4 text-muted-foreground">
            <bdi>{snooze.reason}</bdi>
          </div>
        )}
      </div>
      {/* Not `loading`: a disabled button drops the focus it holds. `onCancel` is single-flight. */}
      <Button
        ref={buttonRef}
        type="button"
        variant="ghost"
        size="sm"
        data-testid={`snooze-cancel-${snooze.id}`}
        aria-label={t('settings.notif.cancel_snooze_aria', { event: isolate(name) })}
        onClick={onCancel}
      >
        {t('settings.notif.cancel_snooze')}
      </Button>
    </li>
  )
}
