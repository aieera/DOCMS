// The explorer's drag and drop: which items a drag carries, where a drop may land, and that a drop
// goes through `actions.move` only when the drop rules AND the command matrix (legal hold) agree.
// `move` and `notify` are mocks: the move itself has its tests in useExplorerActions.

import { act, renderHook } from '@testing-library/react'
import { PointerSensor, type DragEndEvent, type DragStartEvent } from '@dnd-kit/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { toFileItem, toFolderItem, type ExplorerItem } from '@/components/explorer/explorerItem'
import type { DragData, DropData } from '@/components/explorer/dnd'
import type { Document, Folder } from '@/types/api'

import type { ActiveDrag } from '@/components/explorer/dnd'
import { dropFolderId, dropVerdict, useExplorerDnd, type ExplorerDnd } from '../useExplorerDnd'
import type { ExplorerSelection } from '../useExplorerSelection'

const notify = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }))
vi.mock('@/lib/notify', () => ({ notify }))

const created = '2026-01-01T00:00:00Z'
const doc = (id: string, over: Partial<Document> = {}) =>
  toFileItem({ id, title: `${id}.pdf`, workspace_id: 'ws-1', folder_id: 'cwd', lifecycle_state: 'active', created_at: created, ...over } as Document)
const folder = (id: string) => toFolderItem({ id, name: id, workspace_id: 'ws-1', path: `/${id}`, document_count: 0, parent_folder_id: 'cwd', created_at: created } as Folder)

const D1 = doc('d1')
const D2 = doc('d2')
const D4 = doc('d4')
const F3 = folder('f3')
const ITEMS: ExplorerItem[] = [F3, D1, D2, D4]

const selectionOf = (selected: ExplorerItem[]) =>
  ({ selected: new Set(selected.map((i) => i.key)) as ReadonlySet<string>, selectedItems: selected }) as unknown as ExplorerSelection

const dataOf = (item: ExplorerItem): DragData => ({ key: item.key, kind: item.kind === 'file' ? 'doc' : 'folder', id: item.id, label: item.name })
const startEvent = (item: ExplorerItem) => ({ active: { id: item.key, data: { current: dataOf(item) } } }) as unknown as DragStartEvent
const endEvent = (item: ExplorerItem, target: DropData | null) =>
  ({
    active: { id: item.key, data: { current: dataOf(item) } },
    over: target ? { id: 'drop:x', data: { current: target } } : null,
  }) as unknown as DragEndEvent

type Deps = Parameters<typeof useExplorerDnd>[0]

function setup(over: Partial<Deps> = {}) {
  const move = vi.fn().mockResolvedValue(undefined)
  const deps: Deps = { items: ITEMS, selection: selectionOf([]), move, rootFolderId: 'root', cwdId: 'cwd', ...over }
  const view = renderHook((props: Deps) => useExplorerDnd(props), { initialProps: deps })
  const dnd = () => view.result.current as ExplorerDnd
  /** A whole drag: start on `item`, drop on `target` (null: on nothing). */
  const drop = (item: ExplorerItem, target: DropData | null) => {
    act(() => dnd().onDragStart(startEvent(item)))
    act(() => dnd().onDragEnd(endEvent(item, target)))
  }
  return { move, dnd, drop, view, deps }
}

beforeEach(() => {
  for (const fn of Object.values(notify)) fn.mockReset()
})

describe('what a drag carries', () => {
  it('a selected item drags the whole selection, documents and folders', () => {
    const selected = [F3, D1, D2]
    const { dnd } = setup({ selection: selectionOf(selected) })
    act(() => dnd().onDragStart(startEvent(D1)))
    expect(dnd().activeDrag).toEqual({ items: selected, label: 'd1.pdf', count: 3 })
  })

  it('an unselected item drags itself, whatever else is selected', () => {
    const { dnd } = setup({ selection: selectionOf([D1, D2]) })
    act(() => dnd().onDragStart(startEvent(D4)))
    expect(dnd().activeDrag).toEqual({ items: [D4], label: 'd4.pdf', count: 1 })
  })

  it('a drag of an item that is not in the list starts nothing', () => {
    const { dnd } = setup()
    act(() => dnd().onDragStart(startEvent(doc('gone'))))
    expect(dnd().activeDrag).toBeNull()
  })

  it('a drag with no data starts nothing', () => {
    const { dnd } = setup()
    act(() => dnd().onDragStart({ active: { id: 'x', data: { current: undefined } } } as unknown as DragStartEvent))
    expect(dnd().activeDrag).toBeNull()
  })

  it('onDragCancel clears the drag and moves nothing', () => {
    const { dnd, move } = setup()
    act(() => dnd().onDragStart(startEvent(D1)))
    expect(dnd().activeDrag).not.toBeNull()
    act(() => dnd().onDragCancel())
    expect(dnd().activeDrag).toBeNull()
    expect(move).not.toHaveBeenCalled()
  })
})

describe('the sensors', () => {
  it('are the pointer sensor alone, after 6 px: no keyboard sensor, Space and Enter belong to the list', () => {
    const { dnd } = setup()
    expect(dnd().sensors).toHaveLength(1)
    expect(dnd().sensors[0].sensor).toBe(PointerSensor)
    expect(dnd().sensors[0].options).toEqual({ activationConstraint: { distance: 6 } })
  })

  it('keep their identity across renders', () => {
    const { dnd, view, deps } = setup()
    const first = dnd().sensors
    view.rerender({ ...deps })
    expect(dnd().sensors).toBe(first)
  })
})

describe('a drop that is allowed', () => {
  it('moves the whole selection to the folder', () => {
    const { drop, move } = setup({ selection: selectionOf([F3, D1, D2]) })
    drop(D1, { folderId: 'f9' })
    expect(move).toHaveBeenCalledTimes(1)
    expect(move).toHaveBeenCalledWith([F3, D1, D2], 'f9')
  })

  it('hands the selection over as the selection lists it: the order is the selection\'s, not re-sorted here', () => {
    // `selectedItems` is already in the order the selection hook keeps (list order); the drag adds nothing to it.
    const { drop, move } = setup({ selection: selectionOf([D4, F3, D2]) })
    drop(D2, { folderId: 'f9' })
    expect(move).toHaveBeenCalledWith([D4, F3, D2], 'f9')
  })

  it('moves an unselected item alone', () => {
    const { drop, move } = setup({ selection: selectionOf([D1, D2]) })
    drop(D4, { folderId: 'f9' })
    expect(move).toHaveBeenCalledWith([D4], 'f9')
  })

  it('documents dropped on the workspace root go to the root folder, whether or not the target knew its id', () => {
    const { drop, move } = setup({ selection: selectionOf([D1, D2]) })
    drop(D1, { root: true, folderId: null })
    expect(move).toHaveBeenLastCalledWith([D1, D2], 'root')
    drop(D1, { root: true, folderId: 'root' })
    expect(move).toHaveBeenLastCalledWith([D1, D2], 'root')
    expect(move).toHaveBeenCalledTimes(2)
  })

  it('a folder dropped on another folder moves', () => {
    const { drop, move } = setup()
    drop(F3, { folderId: 'f9' })
    expect(move).toHaveBeenCalledWith([F3], 'f9')
  })

  it('clears the drag once it has dropped', () => {
    const { drop, dnd } = setup()
    drop(D1, { folderId: 'f9' })
    expect(dnd().activeDrag).toBeNull()
  })

  it('a drag started and dropped in one tick still moves (the drop reads the drag, not a render of it)', () => {
    const { dnd, move } = setup()
    act(() => {
      dnd().onDragStart(startEvent(D1))
      dnd().onDragEnd(endEvent(D1, { folderId: 'f9' }))
    })
    expect(move).toHaveBeenCalledWith([D1], 'f9')
  })

  it('reads the latest root folder when it drops, not the one of the render the drag began in', () => {
    const { dnd, move, view, deps } = setup()
    act(() => dnd().onDragStart(startEvent(D1)))
    view.rerender({ ...deps, rootFolderId: 'root-2', items: ITEMS })
    act(() => dnd().onDragEnd(endEvent(D1, { root: true, folderId: null })))
    expect(move).toHaveBeenCalledWith([D1], 'root-2')
  })
})

describe('a drop that is refused', () => {
  it('a folder dropped on itself moves nothing', () => {
    const { drop, move, dnd } = setup()
    drop(F3, { folderId: 'f3' })
    expect(move).not.toHaveBeenCalled()
    expect(dnd().activeDrag).toBeNull()
  })

  it('a selection that holds the target folder moves nothing, whichever row was grabbed', () => {
    const { drop, move } = setup({ selection: selectionOf([F3, D1]) })
    drop(D1, { folderId: 'f3' })
    expect(move).not.toHaveBeenCalled()
  })

  it('a folder dropped on the workspace root moves into the root folder: the top level shows what is in it', () => {
    const { drop, move } = setup()
    drop(F3, { root: true, folderId: 'root' })
    expect(move).toHaveBeenCalledWith([F3], 'root')
  })

  it('a selection with a folder in it, dropped on the root, moves whole', () => {
    const { drop, move } = setup({ selection: selectionOf([F3, D1, D2]) })
    drop(D1, { root: true, folderId: null })
    expect(move).toHaveBeenCalledWith([F3, D1, D2], 'root')
  })

  it('items dropped on the folder they sit in move nothing', () => {
    const { drop, move } = setup({ selection: selectionOf([D1, D2]) })
    drop(D1, { folderId: 'cwd' })
    expect(move).not.toHaveBeenCalled()
  })

  it('documents dropped on the root while the root is the open folder move nothing', () => {
    const { drop, move } = setup({ cwdId: 'root' })
    drop(D1, { root: true, folderId: null })
    drop(D1, { root: true, folderId: 'root' })
    expect(move).not.toHaveBeenCalled()
  })

  it('a root target while the workspace root is unknown moves nothing', () => {
    const { drop, move } = setup({ rootFolderId: null })
    drop(D1, { root: true, folderId: null })
    expect(move).not.toHaveBeenCalled()
  })

  it('a target with no folder moves nothing', () => {
    const { drop, move } = setup()
    drop(D1, { folderId: null })
    expect(move).not.toHaveBeenCalled()
  })

  it('a drop on nothing moves nothing and clears the drag', () => {
    const { drop, move, dnd } = setup()
    drop(D1, null)
    expect(move).not.toHaveBeenCalled()
    expect(dnd().activeDrag).toBeNull()
  })

  it('a drop that never had a start moves nothing', () => {
    const { dnd, move } = setup()
    act(() => dnd().onDragEnd(endEvent(D1, { folderId: 'f9' })))
    expect(move).not.toHaveBeenCalled()
  })

  it('a refused drop says nothing: the ring already did', () => {
    const { drop } = setup({ selection: selectionOf([F3]) })
    drop(F3, { folderId: 'f3' })
    expect(notify.info).not.toHaveBeenCalled()
  })
})

describe('legal hold: the command bar rule holds for a drop too', () => {
  const HELD = doc('dh', { lifecycle_state: 'LIFECYCLE_STATE_LEGAL_HOLD' })

  it('a drag that holds an item under legal hold moves nothing and says why, as the Move command does', () => {
    const { drop, move } = setup({ items: [...ITEMS, HELD], selection: selectionOf([D1, HELD]) })
    drop(D1, { folderId: 'f9' })
    expect(move).not.toHaveBeenCalled()
    expect(notify.info).toHaveBeenCalledWith('1 selected item is under legal hold')
  })

  it('names how many are held', () => {
    const HELD2 = doc('dh2', { lifecycle_state: 'legal_hold' })
    const { drop, move } = setup({ items: [...ITEMS, HELD, HELD2], selection: selectionOf([HELD, HELD2]) })
    drop(HELD, { folderId: 'f9' })
    expect(move).not.toHaveBeenCalled()
    expect(notify.info).toHaveBeenCalledWith('2 selected items are under legal hold')
  })

  it('a held document dragged alone is refused too', () => {
    const { drop, move } = setup({ items: [...ITEMS, HELD] })
    drop(HELD, { folderId: 'f9' })
    expect(move).not.toHaveBeenCalled()
    expect(notify.info).toHaveBeenCalledTimes(1)
  })

  it('an invalid drop of held items is refused silently: one reason, the ring, and no toast on top', () => {
    const { drop, move } = setup({ items: [...ITEMS, HELD], selection: selectionOf([HELD]) })
    drop(HELD, { folderId: 'cwd' })
    expect(move).not.toHaveBeenCalled()
    expect(notify.info).not.toHaveBeenCalled()
  })

  it('an unselected item is dragged alone: a held selection does not stop it', () => {
    const { drop, move } = setup({ items: [...ITEMS, HELD], selection: selectionOf([HELD]) })
    drop(D4, { folderId: 'f9' })
    expect(move).toHaveBeenCalledWith([D4], 'f9')
    expect(notify.info).not.toHaveBeenCalled()
  })
})

describe('the hook as a dependency of a provider', () => {
  it('keeps the identity of its callbacks across renders, so a DndContext is not rebuilt by every refetch', () => {
    const { dnd, view, deps } = setup()
    const { onDragStart, onDragEnd, onDragCancel } = dnd()
    view.rerender({ ...deps, items: [...ITEMS], selection: selectionOf([D1]) })
    expect(dnd().onDragStart).toBe(onDragStart)
    expect(dnd().onDragEnd).toBe(onDragEnd)
    expect(dnd().onDragCancel).toBe(onDragCancel)
  })

  it('drags the selection of the render it drops in: it was read when the drag started', () => {
    const { dnd, view, deps, move } = setup({ selection: selectionOf([D1, D2]) })
    act(() => dnd().onDragStart(startEvent(D1)))
    // The selection changes mid-drag (a refetch): the drag keeps what it picked up.
    view.rerender({ ...deps, selection: selectionOf([D4]) })
    act(() => dnd().onDragEnd(endEvent(D1, { folderId: 'f9' })))
    expect(move).toHaveBeenCalledWith([D1, D2], 'f9')
  })
})

// The one verdict on a drop: the drop itself and the announcements while the drag is over a target
// both ask it, so what is said and what happens cannot disagree.
describe('dropVerdict', () => {
  const ctx = { rootFolderId: 'root', cwdId: 'cwd', manage: true }
  const dragOf = (...items: ExplorerItem[]): ActiveDrag => ({ items, label: items[0].name, count: items.length })
  const HELD = doc('dh', { lifecycle_state: 'LIFECYCLE_STATE_LEGAL_HOLD' })

  it('is "move" for items that may go to the folder', () => {
    expect(dropVerdict(dragOf(D1), { folderId: 'f9' }, ctx)).toBe('move')
    expect(dropVerdict(dragOf(D1, D2), { folderId: 'f9' }, ctx)).toBe('move')
  })

  it('resolves a root target to the workspace\'s root folder, for documents', () => {
    expect(dropVerdict(dragOf(D1), { root: true, folderId: null }, ctx)).toBe('move')
    expect(dropVerdict(dragOf(D1), { root: true, folderId: 'ignored' }, ctx)).toBe('move')
    expect(dropFolderId({ root: true, folderId: 'ignored' }, 'root')).toBe('root')
    expect(dropFolderId({ folderId: 'f9' }, 'root')).toBe('f9')
  })

  it.each<[string, () => ReturnType<typeof dropVerdict>]>([
    ['no drag', () => dropVerdict(null, { folderId: 'f9' }, ctx)],
    ['a target that is no folder', () => dropVerdict(dragOf(D1), { folderId: null }, ctx)],
    ['the folder the items already sit in', () => dropVerdict(dragOf(D1), { folderId: 'cwd' }, ctx)],
    ['a folder onto itself', () => dropVerdict(dragOf(F3), { folderId: 'f3' }, ctx)],
    ['a root target while the root folder is unknown', () => dropVerdict(dragOf(D1), { root: true, folderId: null }, { ...ctx, rootFolderId: null })],
  ])('is "refused" for %s', (_why, verdict) => {
    expect(verdict()).toBe('refused')
  })

  it('is "blocked" when the command matrix blocks the move (legal hold), even to a folder that would take it', () => {
    expect(dropVerdict(dragOf(HELD), { folderId: 'f9' }, ctx)).toBe('blocked')
    expect(dropVerdict(dragOf(D1, HELD), { root: true, folderId: null }, ctx)).toBe('blocked')
  })

  it('"refused" wins over "blocked": a target that takes nothing needs no reason', () => {
    expect(dropVerdict(dragOf(HELD), { folderId: 'cwd' }, ctx)).toBe('refused')
  })

  it('agrees with what the drop does', () => {
    // move -> moves; refused -> silent; blocked -> says why. One verdict, three behaviours.
    const moved = setup()
    moved.drop(D1, { folderId: 'f9' })
    expect(moved.move).toHaveBeenCalledTimes(1)

    const refused = setup()
    refused.drop(D1, { folderId: 'cwd' })
    expect(refused.move).not.toHaveBeenCalled()
    expect(notify.info).not.toHaveBeenCalled()

    const blocked = setup({ items: [...ITEMS, HELD] })
    blocked.drop(HELD, { folderId: 'f9' })
    expect(blocked.move).not.toHaveBeenCalled()
    expect(notify.info).toHaveBeenCalledTimes(1)
  })
})
