import { useMemo, useState } from 'react'
import { createFileRoute, Link } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAppMutation } from '@/hooks/useAppMutation'
import { useOpenNotification } from '@/hooks/useOpenNotification'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { readErrorMessage } from '@/api/client'
import {
  Bell,
  BellOff,
  CheckCheck,
  CheckSquare,
  FileText,
  Inbox,
  Layers,
  MessageSquare,
  PenLine,
  Settings,
  ShieldAlert,
  Workflow,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

import type { Notification } from '@/types/api'
import { PageHeader } from '@/components/shared/PageHeader'
import { EmptyState } from '@/components/ui/EmptyState'
import { ErrorState } from '@/components/ui/ErrorState'
import { Button } from '@/components/ui/shadcn/button'
import { Spinner } from '@/components/ui/Spinner'
import { getNotifications, markAllRead, markAsRead } from '@/api/notifications'
import { createSnooze } from '@/api/notification-prefs'
import { formatNumber, formatRelativeTime, notificationTypeLabel, formatDateTime } from '@/lib/formatters'
import { cn } from '@/lib/cn'
import { notificationText } from '@/lib/notificationText'
import { BidiText } from '@/components/shared/BidiText'

// Map the event-type taxonomy (dms.{domain}.{action}) onto an icon +
// colour so the list scans by kind at a glance. Prefix match keeps new
// actions within a domain (e.g. document.moved) working untouched.
//
// The glyph is tinted; it no longer sits on a filled disc. With most of
// an inbox coming from one or two domains the discs read as a column of
// identical coloured circles -- weight without information. Dropping the
// background also raises contrast, since these text tokens were being
// measured against a lightening tint of their own hue.
function typeVisual(type: string): { Icon: LucideIcon; fg: string } {
  if (type.startsWith('digest.')) return { Icon: Layers, fg: 'text-primary' }
  if (type.startsWith('document.')) return { Icon: FileText, fg: 'text-blue-600 dark:text-blue-400' }
  if (type.startsWith('comment.')) return { Icon: MessageSquare, fg: 'text-violet-600 dark:text-violet-400' }
  if (type.startsWith('workflow.')) return { Icon: Workflow, fg: 'text-amber-600 dark:text-amber-400' }
  if (type.startsWith('task.')) return { Icon: CheckSquare, fg: 'text-emerald-600 dark:text-emerald-400' }
  if (type.startsWith('signature.')) return { Icon: PenLine, fg: 'text-rose-600 dark:text-rose-400' }
  if (type.startsWith('security.') || type.startsWith('auth.'))
    return { Icon: ShieldAlert, fg: 'text-red-600 dark:text-red-400' }
  return { Icon: Bell, fg: 'text-muted-foreground' }
}

// Category rail is derived from the same domain taxonomy typeVisual uses.
// Each category self-hides when it has no notifications, so the rail only
// ever shows kinds the user actually has.
const CATEGORIES = [
  { key: 'task', label: 'notifications_page.cat.task', Icon: CheckSquare, match: (t) => t.startsWith('task.') },
  { key: 'document', label: 'notifications_page.cat.document', Icon: FileText, match: (t) => t.startsWith('document.') },
  { key: 'comment', label: 'notifications_page.cat.comment', Icon: MessageSquare, match: (t) => t.startsWith('comment.') },
  { key: 'workflow', label: 'notifications_page.cat.workflow', Icon: Workflow, match: (t) => t.startsWith('workflow.') },
  { key: 'signature', label: 'notifications_page.cat.signature', Icon: PenLine, match: (t) => t.startsWith('signature.') },
  { key: 'security', label: 'notifications_page.cat.security', Icon: ShieldAlert, match: (t) => t.startsWith('security.') || t.startsWith('auth.') },
] as const satisfies readonly { key: string; label: string; Icon: LucideIcon; match: (t: string) => boolean }[]

const GROUP_ORDER = [
  'notifications_page.group.today',
  'notifications_page.group.yesterday',
  'notifications_page.group.this_week',
  'notifications_page.group.earlier',
] as const
type GroupLabel = (typeof GROUP_ORDER)[number]

function dateGroup(iso: string): GroupLabel {
  const d = new Date(iso)
  const now = new Date()
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const startOfYesterday = new Date(startOfToday)
  startOfYesterday.setDate(startOfYesterday.getDate() - 1)
  const startOfWeek = new Date(startOfToday)
  startOfWeek.setDate(startOfWeek.getDate() - 6)
  if (d >= startOfToday) return GROUP_ORDER[0]
  if (d >= startOfYesterday) return GROUP_ORDER[1]
  if (d >= startOfWeek) return GROUP_ORDER[2]
  return GROUP_ORDER[3]
}

// `all` / `unread` are status views; anything else is a CATEGORIES key.
type View = 'all' | 'unread' | (typeof CATEGORIES)[number]['key']

function NotificationsPage() {
  const { t } = useTranslation('common')
  const qc = useQueryClient()
  const [view, setView] = useState<View>('all')
  const list = useQuery({ queryKey: ['notifications-inbox'], queryFn: () => getNotifications() })

  const openNotification = useOpenNotification()

  // Both mutations also invalidate the unread-count query so the
  // bell's red dot in the topbar clears without waiting for the
  // next 30s poll.
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['notifications-inbox'] })
    qc.invalidateQueries({ queryKey: ['notifications', 'unread-count'] })
  }

  // H-5: without onError, a failed mark-as-read left the item visually
  // unread with no feedback. readErrorMessage surfaces the server
  // reason (e.g. 404 if the row was already purged) so the user knows
  // their click did something.
  const readOne = useAppMutation({
    mutationFn: markAsRead,
    onSuccess: invalidate,
    onError: (e: unknown) =>
      toast.error(readErrorMessage(e) ?? t('notifications_menu.error_mark_read')),
  })
  const readAll = useAppMutation({
    mutationFn: markAllRead,
    onSuccess: () => {
      toast.success(t('notifications_menu.marked_all_read'))
      invalidate()
    },
    onError: (e: unknown) =>
      toast.error(readErrorMessage(e) ?? t('notifications_menu.error_mark_all')),
  })
  // ADR 0086 — per-notification "snooze this type for 1h" link.
  const snooze = useAppMutation({
    mutationFn: (eventType: string) => createSnooze({ event_type: eventType, duration_minutes: 60 }),
    onSuccess: () => toast.success(t('notifications_page.snoozed')),
    defaultErrorMessage: t('notifications_page.snooze_failed'),
  })

  const items = useMemo(() => list.data?.items ?? [], [list.data])
  const unreadCount = items.filter((n) => !n.read).length

  // Per-rail counts in a single pass over the inbox.
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: items.length, unread: unreadCount }
    for (const cat of CATEGORIES) c[cat.key] = 0
    for (const n of items) {
      for (const cat of CATEGORIES) {
        if (cat.match(n.type)) {
          c[cat.key]++
          break
        }
      }
    }
    return c
  }, [items, unreadCount])

  const visible = useMemo(() => {
    if (view === 'unread') return items.filter((n) => !n.read)
    if (view === 'all') return items
    const cat = CATEGORIES.find((c) => c.key === view)
    return cat ? items.filter((n) => cat.match(n.type)) : items
  }, [items, view])

  const groups = useMemo(() => {
    const byGroup = new Map<GroupLabel, Notification[]>()
    for (const n of visible) {
      const g = dateGroup(n.created_at)
      const bucket = byGroup.get(g)
      if (bucket) bucket.push(n)
      else byGroup.set(g, [n])
    }
    return GROUP_ORDER.filter((g) => byGroup.has(g)).map(
      (g) => [g, byGroup.get(g)!] as const,
    )
  }, [visible])

  const activeCategories = CATEGORIES.filter((c) => counts[c.key] > 0)

  return (
    // No padding of its own. app-layout already wraps every page in
    // `p-4 sm:p-6 lg:p-8`, so a page that adds p-6 is padded twice -- 56px
    // of gutter at lg where the shell intends 32. Dashboard, tasks, trash,
    // shared-with-me and ask all rely on the shell alone; this page and the
    // old centred max-w cap were the outliers, which is why it read as
    // floating in the middle of the screen.
    <div>
      <PageHeader
        title={t('notifications_menu.title')}
        description={
          unreadCount > 0
            ? t('notifications_page.unread_summary', { unread: unreadCount, total: items.length })
            : items.length > 0
              ? t('notifications_menu.empty')
              : undefined
        }
        actions={
          <div className="flex items-center gap-2">
            <Button size="sm" variant="ghost" asChild>
              <Link to="/settings" search={{ section: 'notifications' }} data-testid="notif-preferences-link">
                <Settings className="me-1.5 h-4 w-4" />
                {t('notifications_page.preferences')}
              </Link>
            </Button>
            {unreadCount > 0 && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => readAll.mutate()}
                loading={readAll.isPending}
                data-testid="notif-mark-all-read"
              >
                <CheckCheck className="me-1 h-4 w-4" /> {t('notifications_menu.mark_all_read')}
              </Button>
            )}
          </div>
        }
      />

      {list.isLoading ? (
        <Spinner />
      ) : list.isError ? (
        <ErrorState
          message={t('errors.notifications_load', "Couldn't load notifications")}
          onRetry={() => void list.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Bell className="h-12 w-12" />}
          title={t('notifications_page.empty_title')}
          description={t('notifications_menu.empty')}
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[210px_minmax(0,1fr)]">
          {/* Filter rail — horizontal scroll on mobile, vertical on lg. */}
          <nav
            className="flex flex-row gap-1 overflow-x-auto pb-1 lg:sticky lg:top-6 lg:flex-col lg:self-start lg:overflow-visible lg:pb-0 [&::-webkit-scrollbar]:hidden"
            aria-label={t('notifications_page.filter_label')}
          >
            <RailButton
              icon={Inbox}
              label={t('notifications_page.all')}
              count={counts.all}
              active={view === 'all'}
              onClick={() => setView('all')}
              testId="notif-filter-all"
            />
            <RailButton
              icon={Bell}
              label={t('notifications_menu.unread')}
              count={counts.unread}
              accent
              active={view === 'unread'}
              onClick={() => setView('unread')}
              testId="notif-filter-unread"
            />
            {activeCategories.length > 0 && (
              <>
                <p className="mt-3 hidden px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground lg:block">
                  {t('notifications_page.categories')}
                </p>
                {activeCategories.map((c) => (
                  <RailButton
                    key={c.key}
                    icon={c.Icon}
                    label={t(c.label)}
                    count={counts[c.key]}
                    active={view === c.key}
                    onClick={() => setView(c.key)}
                    testId={`notif-filter-${c.key}`}
                  />
                ))}
              </>
            )}
          </nav>

          {/* List pane */}
          <div className="min-w-0">
            {groups.length === 0 ? (
              <EmptyState
                icon={<CheckCheck className="h-12 w-12" />}
                title={t(view === 'unread' ? 'notifications_page.empty_unread_title' : 'notifications_page.empty_category_title')}
                description={t(view === 'unread' ? 'notifications_page.empty_unread_desc' : 'notifications_page.empty_category_desc')}
              />
            ) : (
              <div className="space-y-6" data-testid="notif-list">
                {groups.map(([label, groupItems]) => (
                  <section key={label} aria-label={t(label)}>
                    <h2 className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      {t(label)}
                    </h2>
                    <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
                      {groupItems.map((n) => (
                        <NotificationRow
                          key={n.id}
                          n={n}
                          onOpen={() => void openNotification(n)}
                          onRead={() => readOne.mutate(n.id)}
                          onSnooze={() => snooze.mutate(n.type)}
                          snoozing={snooze.isPending && snooze.variables === n.type}
                        />
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

// One entry in the filter rail: icon + label + count. Renders as a chip on
// mobile (content-sized, in a scrolling row) and a full-width row on lg.
function RailButton({
  icon: Icon,
  label,
  count,
  active,
  accent,
  onClick,
  testId,
}: {
  icon: LucideIcon
  label: string
  count: number
  active: boolean
  accent?: boolean
  onClick: () => void
  testId?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'true' : undefined}
      data-testid={testId}
      className={cn(
        'flex shrink-0 items-center gap-2 rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors lg:w-full',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background',
        active
          ? 'bg-primary/10 text-foreground'
          : 'text-muted-foreground hover:bg-muted hover:text-foreground',
      )}
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span className="lg:flex-1 lg:text-start">{label}</span>
      <span
        className={cn(
          'rounded-full px-1.5 text-[11px] font-semibold tabular-nums',
          accent && count > 0
            ? 'bg-destructive/10 text-foreground'
            : active
              ? 'bg-primary/10 text-foreground'
              : 'bg-muted text-muted-foreground',
        )}
      >
        {formatNumber(count)}
      </span>
    </button>
  )
}

interface RowProps {
  n: Notification
  onOpen: () => void
  onRead: () => void
  onSnooze: () => void
  snoozing: boolean
}

function NotificationRow({ n, onOpen, onRead, onSnooze, snoozing }: RowProps) {
  const { t } = useTranslation('common')
  const { Icon, fg } = typeVisual(n.type)
  // Never render n.type directly -- it's a raw dms.{domain}.{action}
  // event code. Used for the snooze control's label; the row no longer
  // shows it as a pill, because the pill restated the title on every
  // row ("Document uploaded" above `Document uploaded`).
  const kind = notificationTypeLabel(n.type)
  const { title, body } = notificationText(n)
  // Digest-produced rows carry a `digest.*` type prefix
  // (notification service's flushDigestsOnce in
  // services/notification/internal/service/decide.go).
  // Surface that as a "D" badge so users can recognize
  // a bundled notification at a glance -- matches the
  // caption on /settings/notifications.
  const isDigest = n.type?.startsWith('digest.') ?? false
  return (
    // flex-wrap below sm, nowrap from sm up. On a phone the fixed parts
    // (dot, icon, timestamp, two action buttons) eat ~180px of a 390px
    // screen, which left the text about twelve characters -- every row
    // read "Document ...". Letting the text take the full first line and
    // the timestamp drop underneath keeps the row scannable there; from
    // sm up it is the single line it was designed as.
    <li
      className="group flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 transition-colors hover:bg-muted/40 sm:flex-nowrap"
      data-testid={`notif-row-${n.id}`}
    >
      {/* Row body is the activator -- mark-read/snooze below are
          siblings, not nested inside, so keyboard/AT never see an
          interactive control inside another one. */}
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full min-w-0 items-center gap-2.5 rounded-md text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background sm:w-auto sm:flex-1"
        data-testid={`notif-open-${n.id}`}
      >
        {/* Fixed-width slot so read and unread rows share one text
            origin -- otherwise the whole column shifts left as items
            are read. Unread is signalled here and by the title's
            weight; the tinted row background it used to carry as a
            third cue only striped the list. */}
        <span className="flex w-1.5 shrink-0 justify-center">
          {!n.read && (
            <span className="h-1.5 w-1.5 rounded-full bg-destructive" aria-label={t('notifications_menu.unread')} />
          )}
        </span>

        <Icon className={cn('h-4 w-4 shrink-0', fg)} aria-hidden />

        {/* One truncating line. Title and body are inline inside a
            single truncating box rather than two flex children: there
            is no min-width floor to trip over, the separator vanishes
            with an absent body, and the browser trims whichever tail
            runs out of room. dir="auto" for the reason PageHeader
            carries it -- a Latin document name inside an RTL page
            otherwise has its quotes and full stop thrown to the wrong
            end. */}
        <span dir="auto" className="min-w-0 flex-1 truncate text-sm">
          <span className={n.read ? 'text-muted-foreground' : 'font-medium text-foreground'}>
            <BidiText text={title} />
          </span>
          {body && <span className="text-muted-foreground"> &middot; <BidiText text={body} /></span>}
        </span>

        {isDigest && (
          <span
            className="inline-flex shrink-0 items-center rounded bg-primary/10 px-1.5 py-0 text-[10px] font-semibold text-foreground"
            title={t('a11y.digest_title')}
            aria-label={t('a11y.digest_aria')}
            data-testid={`notif-digest-badge-${n.id}`}
          >
            <span aria-hidden="true">D</span>
            <span className="sr-only">{t('a11y.digest')}</span>
          </span>
        )}
      </button>

      <time
        dateTime={n.created_at}
        title={formatDateTime(n.created_at)}
        // dir="auto": "3 days ago" begins with a digit, which is bidi-weak,
        // so inside the RTL page the number was pushed to the end and the
        // column read "days ago 3". The first STRONG character is Latin,
        // so letting the browser choose resolves it to ltr. Same reasoning
        // as PageHeader's title/description.
        dir="auto"
        className="shrink-0 whitespace-nowrap ps-[26px] text-xs tabular-nums text-muted-foreground sm:ps-0"
      >
        {formatRelativeTime(n.created_at)}
      </time>

      {/* Fixed-width slot, not a collapsing one: the buttons fade in on
          hover rather than appearing, so the time above them never
          jumps sideways. They stay visible on touch, which has no
          hover to reveal them. */}
      <div className="ms-auto flex w-16 shrink-0 items-center justify-end gap-0.5 transition-opacity sm:ms-0 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
        {!n.read && (
          <Button
            size="sm"
            variant="ghost"
            className="h-8 w-8 p-0"
            onClick={onRead}
            title={t('notifications_menu.mark_as_read')}
            data-testid={`notif-read-${n.id}`}
          >
            <CheckCheck className="h-4 w-4" />
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="h-8 w-8 p-0"
          onClick={onSnooze}
          loading={snoozing}
          title={t('notifications_page.mute_title', { kind })}
          aria-label={t('notifications_page.snooze_aria', { kind })}
          data-testid={`notif-snooze-${n.id}`}
        >
          <BellOff className="h-4 w-4" />
        </Button>
      </div>
    </li>
  )
}

export const Route = createFileRoute('/_authenticated/notifications')({ component: NotificationsPage })
