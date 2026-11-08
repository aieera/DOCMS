// The one redaction burn a viewer runs at a time (spec 7.5, BB-404/BB-405). Two paths burn a new
// version: the drawn regions (`POST /redact`, the band's Apply) and the approved candidates
// (`POST /redaction/apply`, the queue's Apply). Neither server path refuses a stale `version_id`
// yet (BB-405), and a second burn from the same version would make whichever lands last current
// without the other's spans. So:
// - The lock is taken when a request is SENT (`reserve`, from the version the request carries),
//   confirmed on 202 (`confirm`) and dropped on failure (`cancel`). A second `reserve` while one
//   is held is refused (null): the caller sends nothing and says so.
// - Nothing reports a burn's status (BB-404), so after the 202 the document is polled. A new
//   current version unlocks only when it is this burn's copy: change summary "Redacted version"
//   (both worker paths write it) and, when the version names its creator, the signed-in user (the
//   worker writes `created_by = applied_by`). Any other version, or a version list that cannot be
//   read, keeps the lock as `stalled` with a warning, and polling goes on.
// - After two minutes the burn is `stalled` too, counted from the request going out (a request that
//   never answers stalls) and again from the 202. Only the user's explicit "Unlock and try again"
//   (`release`) lifts a stalled lock; it hands back the regions that were sent.
// - The lock belongs to one document: another `documentId` starts with none (N5).
//
// A `.ts` file (PF-23): the provider is written with `createElement`, so the file exports a
// component and a hook without a react-refresh warning.
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { getDocument, getVersions } from '@/api/documents'
import { notify } from '@/lib/notify'
import { isRedactedCopy } from '@/lib/redactedCopy'
import { useAuthStore } from '@/store/authStore'
import type { Version } from '@/types/api'

import type { DraftRegion } from './useRedactionDraft'

export type BurnKind = 'regions' | 'candidates'
export type BurnRegion = Omit<DraftRegion, 'id'>

export interface PendingBurn {
  id: number
  kind: BurnKind
  documentId: string
  /** The version the request carried. */
  fromVersionId: string
  /** `sending`: the request is out; `queued`: the server took it (202) and the wait has begun. */
  phase: 'sending' | 'queued'
  /** When the request went out, then when the server queued it (the stall clock counts from it). */
  startedAt: number
  /** The copy has not appeared (two minutes), or another version became current: locked until the user unlocks. */
  stalled: boolean
  /** What a `regions` burn sent, handed back by `release`. */
  regions?: BurnRegion[]
  /** A current version found not to be this burn's copy: not checked again. */
  otherSeen?: string
  /** A current version that could not be checked: warned once, checked again at the next poll. */
  uncheckedSeen?: string
}

export interface RedactionBurn {
  pending: PendingBurn | null
  /** Takes the lock for a request about to be sent from `fromVersionId`: its id, or null when another burn holds it (send nothing). */
  reserve(kind: BurnKind, regions: BurnRegion[] | undefined, fromVersionId: string): number | null
  /** The server queued it (202). */
  confirm(id: number): void
  /** The request failed: the lock goes. */
  cancel(id: number): void
  /** The user's explicit choice: drop the lock and get back what was pending. */
  release(): PendingBurn | null
}

export const BURN_POLL_MS = 5_000
export const BURN_TIMEOUT_MS = 120_000
/** Once stalled the document is still watched, less often, so a late landing unlocks. */
export const BURN_STALLED_POLL_MS = 30_000

// A redacted copy (`isRedactedCopy`, lib/redactedCopy: the worker's change summary) whose creator,
// the user who applied it, is the signed-in user.
export function isThisBurnsCopy(v: Version | undefined, userId: string | undefined): boolean {
  // Fail closed (B1): no creator, an empty one or no signed-in user is not a match.
  return isRedactedCopy(v) && Boolean(userId) && v?.created_by === userId
}

let lastId = 0

type Held = { documentId: string; pending: PendingBurn | null }

// The lock as the callbacks read it: written at once by them (so two requests sent in one tick
// cannot both take it) and re-synced from state after every render.
function createLock() {
  let held: Held | null = null
  return {
    get: (documentId: string) => (held && held.documentId === documentId ? held.pending : null),
    set: (next: Held) => {
      held = next
    },
  }
}

const BurnContext = createContext<RedactionBurn | null>(null)

export function RedactionBurnProvider({ documentId, children }: { documentId: string; children?: ReactNode }) {
  const { t } = useTranslation('documents')
  const qc = useQueryClient()
  const userId = useAuthStore((s) => s.user?.id)

  // The lock and the document it belongs to; another document starts with none (adjusting state
  // while rendering). `lock` is the same, readable at once by the callbacks.
  const [held, setHeld] = useState<Held>({ documentId, pending: null })
  if (held.documentId !== documentId) setHeld({ documentId, pending: null })
  const pending = held.documentId === documentId ? held.pending : null
  const [lock] = useState(createLock)
  useLayoutEffect(() => lock.set(held))
  const current = useCallback(() => lock.get(documentId), [lock, documentId])
  const write = useCallback(
    (p: PendingBurn | null) => {
      const next = { documentId, pending: p }
      lock.set(next)
      setHeld(next)
    },
    [lock, documentId],
  )
  const patch = useCallback(
    (id: number, change: Partial<PendingBurn>) => {
      const p = current()
      if (p?.id === id) write({ ...p, ...change })
    },
    [current, write],
  )

  // The viewer's own document query (same key and call as the viewer), polled while a queued burn
  // waits. A failed poll is a background read: no toast, the next one tries again.
  const waiting = pending?.phase === 'queued'
  const doc = useQuery({
    queryKey: ['document', documentId],
    queryFn: () => getDocument(documentId, { suppressErrorToast: true }),
    enabled: waiting,
    refetchInterval: waiting ? (pending?.stalled ? BURN_STALLED_POLL_MS : BURN_POLL_MS) : false,
  })
  const latest = doc.data?.current_version_id
  const polled = doc.dataUpdatedAt

  // A new current version: is it this burn's copy? Checked once per poll.
  const checkedPoll = useRef(0)
  useEffect(() => {
    if (!pending || pending.phase !== 'queued' || !latest || latest === pending.fromVersionId || latest === pending.otherSeen) return
    if (polled === checkedPoll.current) return
    checkedPoll.current = polled
    const { id } = pending
    const target = latest
    // Could not be checked (the list failed, or does not list the version yet): stalled, warned once
    // per version, checked again at the next poll (N2, B2).
    const unchecked = () => {
      const p = current()
      if (p?.id !== id) return
      if (p.uncheckedSeen !== target) notify.warning(t('viewer.redaction.unchecked'))
      patch(id, { stalled: true, uncheckedSeen: target })
    }
    // A fresh read, never one already in flight from before the copy existed (B2); it then fills
    // the version history's cache.
    getVersions(documentId, { suppressErrorToast: true })
      .then((versions) => {
        qc.setQueryData(['versions', documentId], versions)
        if (current()?.id !== id) return
        const landed = versions.find((v) => v.id === target)
        if (!landed) return unchecked()
        if (isThisBurnsCopy(landed, userId)) {
          write(null)
          notify.success(t('viewer.redaction.ready'))
        } else {
          patch(id, { stalled: true, otherSeen: target })
          notify.warning(t('viewer.redaction.other_version'))
        }
      })
      .catch(unchecked)
  }, [pending, latest, polled, qc, documentId, userId, current, write, patch, t])

  // Two minutes without the copy, counted from the request going out (a request that never
  // answers stalls too, B3) and again from its 202: say so, keep the lock, offer the unlock.
  useEffect(() => {
    if (!pending || pending.stalled) return
    const { id, startedAt } = pending
    const timer = setTimeout(() => {
      patch(id, { stalled: true })
      notify.warning(t('viewer.redaction.stalled'))
    }, Math.max(0, startedAt + BURN_TIMEOUT_MS - Date.now()))
    return () => clearTimeout(timer)
  }, [pending, patch, t])

  const reserve = useCallback(
    (kind: BurnKind, regions: BurnRegion[] | undefined, fromVersionId: string) => {
      if (current()) return null
      const id = ++lastId
      write({ id, kind, documentId, fromVersionId, phase: 'sending', startedAt: Date.now(), stalled: false, regions })
      return id
    },
    [current, write, documentId],
  )
  const confirm = useCallback((id: number) => patch(id, { phase: 'queued', startedAt: Date.now() }), [patch])
  const cancel = useCallback(
    (id: number) => {
      if (current()?.id === id) write(null)
    },
    [current, write],
  )
  const release = useCallback(() => {
    const p = current()
    write(null)
    return p
  }, [current, write])

  const value = useMemo<RedactionBurn>(
    () => ({ pending, reserve, confirm, cancel, release }),
    [pending, reserve, confirm, cancel, release],
  )
  return createElement(BurnContext.Provider, { value }, children)
}

/** The burn lock and its operations; throws outside a `RedactionBurnProvider`. */
export function useRedactionBurn(): RedactionBurn {
  const value = useContext(BurnContext)
  if (!value) throw new Error('useRedactionBurn must be used inside a RedactionBurnProvider')
  return value
}
