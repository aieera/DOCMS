import { useEffect, useRef } from 'react'
import { Link } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Bell, CheckCheck } from 'lucide-react'
import { toast } from 'sonner'

import { getNotifications, getUnreadCount, markAllRead, markAsRead } from '@/api/notifications'
import { CORNER_BADGE } from '@/components/layout/cornerBadge'
import { DirectionalIcon } from '@/components/shared/DirectionalIcon'
import { CountPill } from '@/components/ui/CountPill'
import { Button } from '@/components/ui/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu'
import { useAppMutation } from '@/hooks/useAppMutation'
import { useOpenNotification } from '@/hooks/useOpenNotification'
import { formatDateTime, formatRelativeTime } from '@/lib/formatters'
import { notificationText } from '@/lib/notificationText'
import { useUIStore } from '@/store/uiStore'
import type { Notification } from '@/types/api'
import { BidiText } from '@/components/shared/BidiText'

/**
 * The header's bell and its menu of the latest notifications. "See all" goes to the
 * /notifications page itself (QA 2026-11-04 #16: it opened a drawer that linked the page, three
 * levels for one list); the page is in the sidebar's Inbox too.
 *
 * Every control in the menu is a menu item (QA review X Minor 7): Radix Menu cancels Tab and moves
 * focus with the arrow keys between items only, so a plain button or link inside it cannot be
 * reached from the keyboard. Mark all read and a row's mark-read keep the menu open (the rows dim
 * in place); opening a row, See all and Preferences close it.
 */
export function NotificationsMenu() {
  const qc = useQueryClient()
  const { t } = useTranslation('common')
  // Open state lives in the UI store so the menu can be opened from outside the header (the
  // dashboard's Unread card, the attention list).
  const open = useUIStore((s) => s.notificationsOpen)
  const openNotifications = useUIStore((s) => s.openNotifications)
  const closeNotifications = useUIStore((s) => s.closeNotifications)
  const setOpen = (next: boolean) => (next ? openNotifications() : closeNotifications())
  // The flag outlives this component, so a menu left open when the shell unmounts (logout, a
  // route outside the layout) must not reopen on the next mount.
  useEffect(() => () => closeNotifications(), [closeNotifications])

  const openResource = useOpenNotification()
  const openNotification = (n: Notification) => {
    setOpen(false)
    void openResource(n)
  }

  // The unread count polls every 30s and drives the badge. A single SQL COUNT, so polling is fine.
  const { data: unreadCount = 0 } = useQuery({
    queryKey: ['notifications', 'unread-count'],
    queryFn: getUnreadCount,
    refetchInterval: 30_000,
    staleTime: 15_000,
  })

  // The list is fetched only while the menu is open: most page views never open it.
  const { data: listData, isLoading } = useQuery({
    queryKey: ['notifications-inbox'],
    queryFn: () => getNotifications(),
    enabled: open,
    staleTime: 10_000,
  })
  const items = listData?.items ?? []

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['notifications-inbox'] })
    qc.invalidateQueries({ queryKey: ['notifications', 'unread-count'] })
  }
  const readOne = useAppMutation({
    mutationFn: markAsRead,
    onSuccess: invalidate,
    onError: () => toast.error(t('notifications_menu.error_mark_read')),
  })
  const readAll = useAppMutation({
    mutationFn: markAllRead,
    onSuccess: () => {
      toast.success(t('notifications_menu.marked_all_read'))
      invalidate()
    },
    onError: () => toast.error(t('notifications_menu.error_mark_all')),
  })

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative"
          aria-label={unreadCount > 0
            ? t('notifications_menu.with_count', { count: unreadCount })
            : t('notifications_menu.title')}
          data-testid="notifications-button"
        >
          <Bell className="h-4 w-4" />
          {/* A count, as on the tasks link beside it; the total is in the name too. */}
          {unreadCount > 0 && (
            <CountPill count={unreadCount} variant="badge" className={CORNER_BADGE} data-testid="notifications-unread-dot" />
          )}
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" sideOffset={8} className="flex w-80 flex-col overflow-hidden rounded-lg p-0">
        <div className="flex items-center justify-between border-b border-border px-3 py-2">
          <span className="text-sm font-semibold">{t('notifications_menu.title')}</span>
          <div className="flex items-center gap-1">
            {items.length > 0 && (
              <DropdownMenuItem
                className="min-h-7 gap-1 px-2 py-1 text-xs [&_svg]:h-3.5 [&_svg]:w-3.5"
                disabled={readAll.isPending}
                onSelect={(e) => {
                  e.preventDefault()
                  readAll.mutate()
                }}
                data-testid="notif-mark-all-read"
              >
                <CheckCheck aria-hidden />
                {t('notifications_menu.mark_all_read')}
              </DropdownMenuItem>
            )}
            {/* A menu item, so choosing it closes the menu as the page opens. */}
            <DropdownMenuItem asChild className="min-h-7 px-2 py-1 text-xs text-primary hover:underline">
              <Link to="/notifications" data-testid="notif-see-all">
                {t('notifications_menu.see_all')}
              </Link>
            </DropdownMenuItem>
          </div>
        </div>

        <div className="max-h-[420px] overflow-y-auto">
          {isLoading ? (
            <div className="flex items-center justify-center py-10 text-xs text-muted-foreground">{t('loading')}</div>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-10 text-center">
              <Bell className="h-8 w-8 text-muted-foreground/40" />
              <p className="text-sm text-muted-foreground">{t('notifications_menu.empty')}</p>
            </div>
          ) : (
            <DropdownMenuGroup aria-label={t('notifications_menu.title')} className="divide-y divide-border">
              {items.map((n) => (
                <NotificationRow
                  key={n.id}
                  n={n}
                  onOpen={() => openNotification(n)}
                  onRead={() => readOne.mutate(n.id)}
                />
              ))}
            </DropdownMenuGroup>
          )}
        </div>

        <div className="border-t border-border px-1 py-1">
          <DropdownMenuItem asChild className="min-h-7 w-fit gap-1 px-2 py-1 text-xs text-muted-foreground hover:text-foreground hover:underline [&_svg]:h-3 [&_svg]:w-3">
            <Link to="/settings" search={{ section: 'notifications' }} data-testid="notif-preferences">
              {t('notifications_menu.preferences')}
              <DirectionalIcon name="ArrowRight" aria-hidden />
            </Link>
          </DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function NotificationRow({ n, onOpen, onRead }: { n: Notification; onOpen: () => void; onRead: () => void }) {
  const { t } = useTranslation('common')
  const { title, body } = notificationText(n)
  // Marking the row read unmounts the mark-read item once the list comes back with the row read.
  // Focus would fall to the menu itself and the next arrow would start from the top, so it moves to
  // the row's own item: the reader keeps their place.
  const openRef = useRef<HTMLDivElement>(null)
  const refocus = useRef(false)
  useEffect(() => {
    if (n.read && refocus.current) {
      refocus.current = false
      openRef.current?.focus()
    }
  }, [n.read])
  return (
    <div
      className={`flex items-start gap-1 px-1 py-1 ${n.read ? 'opacity-60' : ''}`}
      data-testid={`notif-row-${n.id}`}
    >
      {/* The activator, a menu item; mark-read is the next item, a sibling, not nested, so keyboard
          and AT never meet a control inside another one. */}
      <DropdownMenuItem
        ref={openRef}
        onSelect={onOpen}
        className="min-w-0 flex-1 items-start gap-2 px-2 py-1.5 text-start"
        data-testid={`notif-open-${n.id}`}
      >
        <span className="mt-1.5 shrink-0">
          {!n.read ? (
            <span className="block h-2 w-2 rounded-full bg-destructive" aria-label={t('notifications_menu.unread')} />
          ) : (
            <span className="block h-2 w-2" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          {/* Titles and bodies carry document and people names (user text): their own
              direction, and the whole title on hover where the 320px menu truncates it. */}
          <p dir="auto" title={title} className="truncate text-sm font-medium"><BidiText text={title} /></p>
          {body && <p dir="auto" className="mt-0.5 line-clamp-2 text-xs text-muted-foreground"><BidiText text={body} /></p>}
          <p className="mt-0.5 text-[10px] text-muted-foreground" title={formatDateTime(n.created_at)}>
            {formatRelativeTime(n.created_at)}
          </p>
        </div>
      </DropdownMenuItem>
      {!n.read && (
        // Keeps the menu open: the row dims in place.
        <DropdownMenuItem
          onSelect={(e) => {
            e.preventDefault()
            refocus.current = true
            onRead()
          }}
          aria-label={t('notifications_menu.mark_as_read')}
          title={t('notifications_menu.mark_as_read')}
          className="h-9 w-9 shrink-0 justify-center p-0 [&_svg]:h-3.5 [&_svg]:w-3.5"
          data-testid={`notif-read-${n.id}`}
        >
          <CheckCheck aria-hidden />
        </DropdownMenuItem>
      )}
    </div>
  )
}
