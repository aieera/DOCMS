// The one rule both Trash views share: a selection never holds a row that is no
// longer shown. A filter that hides a row, a scope change or a refetch that drops
// one removes it from the selection too, so a bulk action (Restore, Remove from my
// trash, Delete forever) cannot reach a row the reader cannot see.
import { useState } from 'react'

/**
 * `selected` without the keys that are not in `visibleKeys`. Returns `selected`
 * itself when nothing is pruned, so a state update with the result bails out.
 */
export function pruneSelection(selected: ReadonlySet<string>, visibleKeys: Iterable<string>): ReadonlySet<string> {
  if (selected.size === 0) return selected
  const visible = new Set(visibleKeys)
  const kept = [...selected].filter((key) => visible.has(key))
  return kept.length === selected.size ? selected : new Set(kept)
}

/**
 * The selection of a Trash table, pruned to `visibleKeys` (the `TrashRow.key` of
 * every row shown, after filters). The pruning is part of the state, not a view of
 * it: a key that was dropped stays dropped when the rows that hid it come back.
 * It happens during render (React's documented way to adjust state to a changed
 * input), so no render ever shows a stale selection.
 */
export function usePrunedSelection(
  visibleKeys: readonly string[],
): readonly [ReadonlySet<string>, (next: ReadonlySet<string>) => void] {
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set())
  const pruned = pruneSelection(selected, visibleKeys)
  if (pruned !== selected) setSelected(pruned)
  return [pruned, setSelected]
}
