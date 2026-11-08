import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'

import { SILENT } from '@/api/callOptions'
import { getMatrix, putMatrix, type Channel } from '@/api/notification-prefs'
import {
  buildMatrixSave,
  cellKey,
  displayedCell,
  editsAfterSave,
  realEdits,
  type CellValue,
  type MatrixEdits,
} from '@/lib/notificationMatrix'

import { useRegisterDraft } from '../useSettingsDraft'
import type { CardStatus } from './CardBody'

const QUERY_KEY = ['notif-matrix']
const NO_EDITS: MatrixEdits = new Map()

export interface MatrixDraft {
  status: CardStatus
  retry(): void
  cell(event: string, channel: Channel): CellValue
  setEnabled(event: string, channel: Channel, on: boolean): void
  setDigest(event: string, channel: Channel, on: boolean): void
}

/**
 * The three matrix cards' draft: edits over a local baseline. `dirty` must flip with the save itself
 * (SettingsDraft reads a part still dirty after its save as a new edit), and query observers notify
 * on a timer, so the baseline is state here, taken from the server only while the draft is clean:
 * a window focus refetches, and must not move the ground under a draft.
 */
export function useMatrixDraft(): MatrixDraft {
  const qc = useQueryClient()
  const query = useQuery({ queryKey: QUERY_KEY, queryFn: () => getMatrix(SILENT) })
  const [baseline, setBaseline] = useState(query.data)
  const [seen, setSeen] = useState(query.data)
  const [edits, setEdits] = useState(NO_EDITS)
  // While a PUT is out, the server's rows are not the ground: a cell put back meanwhile reads as no
  // edit against the old ones, and a refetch landing then must not wipe it (T13).
  const [saving, setSaving] = useState(false)

  const rows = useMemo(() => baseline ?? [], [baseline])
  const pending = useMemo(() => realEdits(rows, edits), [rows, edits])
  // What a save would leave. The cards read it too: a save can move a cell nobody touched (the last
  // enabled channel off brings the default back), and that shows as the user toggles.
  const preview = useMemo(() => buildMatrixSave(rows, pending), [rows, pending])

  if (query.data !== undefined && query.data !== seen && pending.size === 0 && !saving) {
    setSeen(query.data)
    setBaseline(query.data)
    setEdits(NO_EDITS)
  }

  useRegisterDraft({
    id: 'notifications-matrix',
    section: 'notifications',
    dirty: pending.size > 0,
    save: async () => {
      // The whole map, not `pending`: a cell put back by hand must go too, or the save can make it real.
      const sent = edits
      setSaving(true)
      try {
        // A refetch started before the PUT would land the old rows on the clean draft.
        await qc.cancelQueries({ queryKey: QUERY_KEY })
        await putMatrix(preview, SILENT)
        setBaseline(preview)
        // Never a bare clear: an edit made while this ran is not in `sent`.
        setEdits((current) => editsAfterSave(current, sent))
        qc.setQueryData(QUERY_KEY, preview)
        void qc.invalidateQueries({ queryKey: QUERY_KEY })
      } finally {
        setSaving(false)
      }
    },
    discard: () => setEdits(NO_EDITS),
  })

  const change = (event: string, channel: Channel, patch: Partial<CellValue>) => {
    const key = cellKey(event, channel)
    setEdits((current) =>
      new Map(current).set(key, { ...(current.get(key) ?? displayedCell(preview, event, channel)), ...patch }),
    )
  }

  return {
    // Nothing to edit until the rows are in: `PUT /matrix` would replace the ones never read.
    status: baseline ? 'ready' : query.isError ? 'error' : 'loading',
    retry: () => void query.refetch(),
    cell: (event, channel) => displayedCell(preview, event, channel),
    setEnabled: (event, channel, on) => change(event, channel, { is_enabled: on }),
    setDigest: (event, channel, on) => change(event, channel, { digest_enabled: on }),
  }
}
