// The presence strip (spec §6): the header's, and the one beside the comments (`inline`). Both read
// the viewer's one presence connection from the context (PF-12); neither opens its own.
import { WifiOff } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { AvatarStack } from '@/components/ui/AvatarStack'
import { Avatar } from '@/components/ui/shadcn/avatar'
import { cn } from '@/lib/cn'
import { useAuthStore } from '@/store/authStore'

import { useViewer } from './ViewerContext'

export function ViewerPresence({ variant }: { variant: 'header' | 'inline' }) {
  const { t } = useTranslation('documents')
  const { presence } = useViewer()
  const me = useAuthStore((s) => s.user)
  const { status, peers } = presence

  const root = cn('flex min-w-0 items-center gap-2 text-xs leading-4 text-muted-foreground', variant === 'header' && 'shrink-0')

  if (status === 'auth_failed' || status === 'access_revoked' || status === 'invalid_room') {
    return (
      <span className={root} data-testid={`viewer-presence-${variant}`}>
        <WifiOff aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
        {t('viewer.presence.unavailable')}
      </span>
    )
  }
  // Connecting, disconnected (y-websocket retries) or no connection yet: nothing worth saying.
  if (status !== 'connected') return null

  if (peers.length === 0) {
    return (
      <span className={root} data-testid={`viewer-presence-${variant}`}>
        <span className="relative inline-flex shrink-0">
          <Avatar name={me?.display_name || me?.email || ''} size={28} />
          <span aria-hidden="true" className="absolute -bottom-px -end-px h-[9px] w-[9px] rounded-full bg-chart-2 ring-2 ring-background" />
        </span>
        {t('viewer.presence.alone')}
      </span>
    )
  }

  // The stack is one image named by the count; the caption beside it says the same, so it is
  // hidden from assistive tech rather than read twice.
  const label = t('viewer.presence.others', { count: peers.length })
  return (
    <span className={root} data-testid={`viewer-presence-${variant}`}>
      <AvatarStack people={peers} label={label} size={28} max={3} />
      <span aria-hidden="true">{label}</span>
    </span>
  )
}
