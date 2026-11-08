import { useCallback, useInsertionEffect, useMemo, useRef, useState } from 'react'

import type { ExplorerItem } from '@/components/explorer/explorerItem'

// The selection of the files explorer: which items are selected, the anchor a Shift range starts
// from, and the active item the keyboard focus is on. Every list, pane and command reads it. It is
// always reconciled with the items it is given, in the render that gets them, so no render ever
// shows a key that is not in `items`.

export type ExplorerSelection = {
  /** The selected keys, in the order they were added. A Set is only replaced when its content changes. */
  selected: ReadonlySet<string>
  /** Where a Shift range starts. */
  anchor: string | null
  /** The item the keyboard focus is on (it need not be selected). */
  activeKey: string | null
  /** The selected items in list order. */
  selectedItems: ExplorerItem[]
  /**
   * A click on an item: plain selects it alone (`selectOnly`), Ctrl/⌘ toggles it (`toggle`), Shift
   * extends from the anchor (`extendTo`), Ctrl/⌘+Shift adds the range to the selection (`toggle`
   * with `shift`, the way the OS file managers do).
   */
  click(key: string, e: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }): void
  /**
   * The checkbox and Ctrl/⌘+Space: flips `key`, which becomes the active item and the anchor. With
   * `shift`, the range from the anchor to `key` is added to the selection instead (the checkbox's
   * Shift-click), and the anchor stays.
   */
  toggle(key: string, shift?: boolean): void
  /** The selection becomes `key` alone; it is the anchor and the active item. */
  selectOnly(key: string): void
  /**
   * The selection becomes the range from the anchor to `key`; `key` is active, the anchor stays. With no anchor
   * (focus arrived by Tab, which only moves the active item) the range starts at the active item, else at `key` itself.
   */
  extendTo(key: string): void
  /** Moves the focus only: the selection and the anchor stay. */
  setActive(key: string): void
  /** Selects every item given to the hook (the loaded ones). */
  selectAll(): void
  /** Empties the selection. The active item stays, and is the anchor from here on. */
  clear(): void
}

type Model = {
  items: ExplorerItem[]
  /** key -> position in `items`, for ranges and membership. */
  index: ReadonlyMap<string, number>
}

type State = {
  /** The folder the selection belongs to. */
  cwdKey: string | null
  selected: ReadonlySet<string>
  anchor: string | null
  activeKey: string | null
}

const NONE: ReadonlySet<string> = new Set()
/** The selected items when nothing is selected: one array, so an empty selection never changes identity. */
const NO_ITEMS: ExplorerItem[] = []

/** Every key of the state is an item of `model`, and a change of folder starts over. Returns `state` itself when nothing changes. */
function reconcile(state: State, cwdKey: string | null, model: Model): State {
  if (state.cwdKey !== cwdKey) return { cwdKey, selected: NONE, anchor: null, activeKey: null }
  const { index } = model
  const present = (key: string | null) => (key !== null && index.has(key) ? key : null)
  let dropped = false
  for (const key of state.selected) {
    if (!index.has(key)) {
      dropped = true
      break
    }
  }
  const selected = dropped ? new Set([...state.selected].filter((key) => index.has(key))) : state.selected
  const anchor = present(state.anchor)
  const activeKey = present(state.activeKey)
  return selected === state.selected && anchor === state.anchor && activeKey === state.activeKey
    ? state
    : { cwdKey, selected, anchor, activeKey }
}

/** `next`, or `current` when it holds the same keys, so a Set that did not change keeps its identity. */
function sameOr(current: ReadonlySet<string>, next: ReadonlySet<string>): ReadonlySet<string> {
  if (current === next) return current
  if (current.size !== next.size) return next
  for (const key of next) if (!current.has(key)) return next
  return current
}

/** `state` with a new selection, anchor and active item; `state` itself when none of them changed. */
function put(state: State, selected: ReadonlySet<string>, anchor: string | null, activeKey: string | null): State {
  const kept = sameOr(state.selected, selected)
  return kept === state.selected && anchor === state.anchor && activeKey === state.activeKey ? state : { ...state, selected: kept, anchor, activeKey }
}

/** The keys from `from` to `to` in list order, whichever comes first; just `to` when `from` is not in the list. */
function between(model: Model, from: string, to: string): string[] {
  const a = model.index.get(from)
  const b = model.index.get(to)
  if (b === undefined) return []
  if (a === undefined) return [to]
  const keys: string[] = []
  for (let i = Math.min(a, b); i <= Math.max(a, b); i++) keys.push(model.items[i].key)
  return keys
}

/**
 * The explorer's selection over `items` (the rows as listed, in order). `items` must be
 * referentially stable (memoised by the caller): the key-to-index model and `selectedItems` are
 * rebuilt whenever its identity changes. The provider passes the FULL `data.items`, including the
 * items a move is hiding from the lists, so a move that fails leaves the selection as it was (spec
 * §5). `cwdKey` names the folder being listed: a change of it starts a new, empty selection. A
 * change of `items` drops the keys that are no longer in it (a deleted item, a page that was
 * reloaded without it): a dropped key does not come back if the item does, and the anchor and the
 * active item fall to `null` when they go. Keys that are not in `items` are ignored by every action.
 * The actions never change identity: they read the current items when they are called.
 */
export function useExplorerSelection(items: ExplorerItem[], cwdKey: string | null): ExplorerSelection {
  const model = useMemo<Model>(() => ({ items, index: new Map(items.map((item, i) => [item.key, i])) }), [items])
  // The actions read the model from here, at the moment they are called, so they never have to be
  // rebuilt (and their consumers never re-render) when the items change. It is written in an
  // insertion effect, which runs before any layout effect of the same commit: a child that calls an
  // action from its own layout effect already sees the new items.
  const modelRef = useRef(model)
  useInsertionEffect(() => {
    modelRef.current = model
  })
  const [raw, setRaw] = useState<State>({ cwdKey, selected: NONE, anchor: null, activeKey: null })

  // Reconciled in the render that gets new items, never after it: the state is adjusted while
  // rendering, so React re-renders at once and the stale one is never committed.
  const state = useMemo(() => reconcile(raw, cwdKey, model), [raw, cwdKey, model])
  if (state !== raw) setRaw(state)

  // The model is read when an action is called, not inside the state updater, so an updater that
  // runs later (a batched render) still ranges over the list the user acted on.
  const selectOnly = useCallback((key: string) => {
    if (!modelRef.current.index.has(key)) return
    setRaw((prev) => put(prev, new Set([key]), key, key))
  }, [])

  const toggle = useCallback((key: string, shift = false) => {
    const model = modelRef.current
    if (!model.index.has(key)) return
    setRaw((prev) => {
      const next = new Set(prev.selected)
      if (shift) {
        const anchor = prev.anchor ?? key
        for (const k of between(model, anchor, key)) next.add(k)
        return put(prev, next, anchor, key)
      }
      if (!next.delete(key)) next.add(key)
      return put(prev, next, key, key)
    })
  }, [])

  const extendTo = useCallback((key: string) => {
    const model = modelRef.current
    if (!model.index.has(key)) return
    setRaw((prev) => {
      const anchor = prev.anchor ?? prev.activeKey ?? key
      return put(prev, new Set(between(model, anchor, key)), anchor, key)
    })
  }, [])

  const click = useCallback(
    (key: string, e: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }) => {
      const modifier = !!(e.ctrlKey || e.metaKey)
      if (modifier) toggle(key, !!e.shiftKey)
      else if (e.shiftKey) extendTo(key)
      else selectOnly(key)
    },
    [toggle, extendTo, selectOnly],
  )

  const setActive = useCallback((key: string) => {
    if (!modelRef.current.index.has(key)) return
    setRaw((prev) => put(prev, prev.selected, prev.anchor, key))
  }, [])

  const selectAll = useCallback(() => {
    const keys = new Set(modelRef.current.index.keys())
    setRaw((prev) => put(prev, keys, prev.anchor, prev.activeKey))
  }, [])

  const clear = useCallback(() => {
    setRaw((prev) => put(prev, NONE, prev.activeKey, prev.activeKey))
  }, [])

  const { selected, anchor, activeKey } = state
  const selectedItems = useMemo(() => (selected.size === 0 ? NO_ITEMS : items.filter((item) => selected.has(item.key))), [items, selected])

  return useMemo(
    () => ({ selected, anchor, activeKey, selectedItems, click, toggle, selectOnly, extendTo, setActive, selectAll, clear }),
    [selected, anchor, activeKey, selectedItems, click, toggle, selectOnly, extendTo, setActive, selectAll, clear],
  )
}
