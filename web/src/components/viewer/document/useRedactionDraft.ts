// The regions marked in Redaction mode and not applied yet (spec §10: local, per version). They
// belong to the version they were drawn on: when the version changes (a new upload, a restore, or
// a redacted copy arriving) the draft starts empty, since its boxes describe pages that are not
// shown any more, and a draft that held regions says how many it dropped (fix round 1, I1).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { notify } from '@/lib/notify'

import { sameBox, type NormBox } from './redactionGeometry'

export type DraftRegion = { id: string; page: number; box: NormBox; source: 'draw' | 'find' }

export interface RedactionDraft {
  regions: DraftRegion[]
  add(r: Omit<DraftRegion, 'id'>): void
  /** Adds several; a box already in the draft on the same page (a second Mark) is not added again. */
  addMany(rs: Omit<DraftRegion, 'id'>[]): void
  remove(id: string): void
  /** Removes the regions an Apply sends, keeping any marked since. */
  removeMany(ids: readonly string[]): void
  /** Puts back regions an Apply took (its request failed), with their ids, unless already there. */
  restore(rs: readonly DraftRegion[]): void
  clear(): void
}

let lastId = 0
const nextId = () => `region-${++lastId}`

function merge(current: DraftRegion[], added: Omit<DraftRegion, 'id'>[]): DraftRegion[] {
  const out = [...current]
  for (const r of added) {
    if (out.some((o) => o.page === r.page && sameBox(o.box, r.box))) continue
    out.push({ ...r, id: nextId() })
  }
  return out.length === current.length ? current : out
}

type DraftState = {
  versionId?: string
  regions: DraftRegion[]
  /** The last time a version change emptied a draft that held regions: how many, and a counter. */
  dropped: { n: number; count: number }
}

export function useRedactionDraft(versionId?: string): RedactionDraft {
  const { t } = useTranslation('documents')
  const [draft, setDraft] = useState<DraftState>({ versionId, regions: [], dropped: { n: 0, count: 0 } })
  // Another version: start afresh (adjusting state while rendering, React's documented pattern).
  let regions = draft.regions
  if (draft.versionId !== versionId) {
    regions = []
    const lost = draft.regions.length
    setDraft({ versionId, regions, dropped: lost > 0 ? { n: draft.dropped.n + 1, count: lost } : draft.dropped })
  }

  const announced = useRef(0)
  useEffect(() => {
    if (draft.dropped.n === announced.current) return
    announced.current = draft.dropped.n
    notify.warning(t('viewer.redaction.dropped', { count: draft.dropped.count }))
  }, [draft.dropped, t])

  // Each update names the version it is for, so a call that lands after the version changed (an
  // async Mark) cannot carry boxes of the old pages into the new draft.
  const update = useCallback(
    (fn: (rs: DraftRegion[]) => DraftRegion[]) =>
      setDraft((d) => (d.versionId === versionId ? { ...d, regions: fn(d.regions) } : d)),
    [versionId],
  )
  const add = useCallback((r: Omit<DraftRegion, 'id'>) => update((rs) => merge(rs, [r])), [update])
  const addMany = useCallback((rs: Omit<DraftRegion, 'id'>[]) => update((cur) => merge(cur, rs)), [update])
  const remove = useCallback((id: string) => update((rs) => rs.filter((r) => r.id !== id)), [update])
  const removeMany = useCallback(
    (ids: readonly string[]) => update((rs) => rs.filter((r) => !ids.includes(r.id))),
    [update],
  )
  const restore = useCallback(
    (rs: readonly DraftRegion[]) =>
      update((cur) => {
        const back = rs.filter((r) => !cur.some((c) => c.id === r.id || (c.page === r.page && sameBox(c.box, r.box))))
        return back.length === 0 ? cur : [...cur, ...back]
      }),
    [update],
  )
  const clear = useCallback(() => update(() => []), [update])

  return useMemo(
    () => ({ regions, add, addMany, remove, removeMany, restore, clear }),
    [regions, add, addMany, remove, removeMany, restore, clear],
  )
}
