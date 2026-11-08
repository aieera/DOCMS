// Who else has the document open: the Yjs awareness logic of the old `RealtimePresence` (deleted at
// the switch, Task 14), as the one presence connection of a viewer (PF-12). `DocumentViewer` calls
// it once and puts the result in the viewer's context, where both presence strips (the header's,
// the comments') read it, so the server gets one socket per open document, not one per strip.
import { useEffect, useMemo, useState } from 'react'

import { useYDoc } from '@/lib/useYDoc'
import { useAuthStore } from '@/store/authStore'

import type { ViewerPresenceInfo } from './ViewerContext'

type Peer = ViewerPresenceInfo['peers'][number]

/** What a client publishes under `user` (the CollaborativeEditor publishes the same shape). */
interface AwarenessUser {
  id?: string
  name?: string
}

const NO_PEERS: Peer[] = []

const samePeers = (a: Peer[], b: Peer[]) => a.length === b.length && a.every((p, i) => p.id === b[i].id && p.name === b[i].name)

/**
 * Publishes the signed-in user to the document's room and lists the other people in it: one entry
 * per user id, in the order they appear, leaving out the signed-in user (whose other tabs, and
 * whose own editor connection, are clients of the same room) and clients that have not said who
 * they are. `status` is null until there is a connection.
 */
export function usePresence(documentId: string): ViewerPresenceInfo {
  const handle = useYDoc(documentId)
  const me = useAuthStore((s) => s.user)
  const [peers, setPeers] = useState<Peer[]>([])
  const awareness = handle?.awareness
  const myId = me?.id

  // Say who we are once connected; withdraw it when the viewer closes.
  useEffect(() => {
    if (!awareness || !me) return
    awareness.setLocalStateField('user', { id: me.id, name: me.display_name || me.email, email: me.email })
    return () => awareness.setLocalStateField('user', null)
  }, [awareness, me])

  // Follow everyone else.
  useEffect(() => {
    if (!awareness) return
    const update = () => {
      const byId = new Map<string, Peer>()
      awareness.getStates().forEach((state, clientID) => {
        if (clientID === awareness.clientID) return
        const user = (state as { user?: AwarenessUser | null }).user
        if (!user?.id || user.id === myId || byId.has(user.id)) return
        byId.set(user.id, { id: user.id, name: user.name ?? '' })
      })
      const next = [...byId.values()]
      // Awareness changes on every heartbeat; only a different list is a new render.
      setPeers((prev) => (samePeers(prev, next) ? prev : next))
    }
    update()
    awareness.on('change', update)
    return () => awareness.off('change', update)
  }, [awareness, myId])

  const status = handle?.status ?? null
  // Without a connection there is no one to list, whatever the last one said.
  const shown = awareness ? peers : NO_PEERS
  return useMemo(() => ({ status, peers: shown }), [status, shown])
}
