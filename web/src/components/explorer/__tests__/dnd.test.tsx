import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createPortal } from 'react-dom'
import { DndContext } from '@dnd-kit/core'
import i18n from 'i18next'
import type { ReactNode } from 'react'

import { DirectionProvider } from '@radix-ui/react-direction'

import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import type { Document, Folder } from '@/types/api'
import arCommon from '../../../../public/locales/ar/common.json'
import { toFileItem, toFolderItem, type ExplorerItem } from '../explorerItem'
import {
  DndRulesContext,
  DragOverlayContent,
  DroppableFolder,
  isDropAllowed,
  useDragSource,
  useDropTarget,
  type ActiveDrag,
  type DndRules,
  type DropData,
} from '../dnd'

// useDroppable is mocked only where a test needs `isOver`: dnd-kit tells a target it is hovered
// from pointer geometry, which jsdom does not have. The mock keeps every other export real.
const droppable = vi.hoisted(() => ({ isOver: false, last: undefined as unknown }))
vi.mock('@dnd-kit/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dnd-kit/core')>()
  return {
    ...actual,
    useDroppable: (args: Parameters<typeof actual.useDroppable>[0]) => {
      droppable.last = args
      const real = actual.useDroppable(args)
      return { ...real, isOver: droppable.isOver }
    },
  }
})

afterEach(() => {
  droppable.isOver = false
  droppable.last = undefined
})

const created = '2026-01-01T00:00:00Z'
const doc = (id: string): ExplorerItem => toFileItem({ id, title: `${id}.pdf`, workspace_id: 'ws-1', folder_id: 'cwd', created_at: created } as Document)
const folder = (id: string): ExplorerItem => toFolderItem({ id, name: id, workspace_id: 'ws-1', path: `/${id}`, document_count: 0, created_at: created } as Folder)
const drag = (...items: ExplorerItem[]): ActiveDrag => ({ items, label: items[0].name, count: items.length })
/** A document under legal hold, as the wire sends the state. */
const held = (id: string): ExplorerItem =>
  toFileItem({ id, title: `${id}.pdf`, workspace_id: 'ws-1', folder_id: 'cwd', created_at: created, lifecycle_state: 'LIFECYCLE_STATE_LEGAL_HOLD' } as Document)
/** The rules the explorer's provider hands the targets: the drag, the open folder "cwd", the root folder "root" and the role. */
const rules = (activeDrag: ActiveDrag | null, over: Partial<DndRules> = {}): DndRules => ({ activeDrag, cwdId: 'cwd', rootFolderId: 'root', manage: true, ...over })

// Dialogs and menus opened from a tile render through React portals, so
// their keyboard events bubble through the REACT tree — into the tile's
// dnd-kit listeners — even though their DOM nodes live under
// document.body. dnd-kit's keyboard activator treats Space/Enter as
// "start drag" and calls preventDefault, which silently ate those keys
// in any dialog opened from a tile (QA SD-03: renaming a document could
// not contain spaces).
function PortalInput() {
  return createPortal(
    <input aria-label="portal-input" defaultValue="" />,
    document.body,
  )
}

// The same trap on the pointer side: a pointerdown inside a portal bubbles through the React tree
// into the item's listeners, and without the guard it would arm a drag from a button that is not
// part of the item at all.
function PortalButton() {
  return createPortal(<button type="button">portal-button</button>, document.body)
}

describe('useDragSource', () => {
  function Source({ item, children }: { item: ExplorerItem; children?: ReactNode }) {
    const { setNodeRef, listeners, isDragging } = useDragSource(item)
    return (
      <div ref={setNodeRef} {...listeners} data-testid="source" data-dragging={isDragging}>
        {item.name}
        {children}
      </div>
    )
  }

  // The sensors the explorer uses: the pointer only, after 6 px of travel.
  async function sensors() {
    const { PointerSensor, useSensor, useSensors } = await import('@dnd-kit/core')
    return function useExplorerSensors() {
      return useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))
    }
  }

  async function mountSource(item: ExplorerItem, children?: ReactNode) {
    const useExplorerSensors = await sensors()
    const onDragStart = vi.fn()
    function Host() {
      return (
        <DndContext sensors={useExplorerSensors()} onDragStart={onDragStart}>
          <Source item={item}>{children}</Source>
        </DndContext>
      )
    }
    render(<Host />)
    return { onDragStart }
  }

  const pointer = (clientX: number, clientY: number) => ({ clientX, clientY, pointerId: 1, isPrimary: true, button: 0, buttons: 1 })

  it('starts a drag after the pointer has travelled, carrying the item as DragData', async () => {
    const { onDragStart } = await mountSource(doc('d1'))
    const source = screen.getByTestId('source')
    fireEvent.pointerDown(source, pointer(10, 10))
    fireEvent.pointerMove(document, pointer(30, 30))
    expect(onDragStart).toHaveBeenCalledTimes(1)
    const event = onDragStart.mock.calls[0][0]
    expect(event.active.id).toBe('doc:d1')
    expect(event.active.data.current).toEqual({ key: 'doc:d1', kind: 'doc', id: 'd1', label: 'd1.pdf' })
    fireEvent.pointerUp(document, pointer(30, 30))
  })

  it('a folder is DragData of kind folder', async () => {
    const { onDragStart } = await mountSource(folder('f1'))
    fireEvent.pointerDown(screen.getByTestId('source'), pointer(10, 10))
    fireEvent.pointerMove(document, pointer(40, 10))
    expect(onDragStart.mock.calls[0][0].active.data.current).toEqual({ key: 'folder:f1', kind: 'folder', id: 'f1', label: 'f1' })
    fireEvent.pointerUp(document, pointer(40, 10))
  })

  it('a click without travel starts nothing, so click-to-select and double-click still work', async () => {
    const { onDragStart } = await mountSource(doc('d1'))
    fireEvent.pointerDown(screen.getByTestId('source'), pointer(10, 10))
    fireEvent.pointerMove(document, pointer(12, 11))
    fireEvent.pointerUp(document, pointer(12, 11))
    expect(onDragStart).not.toHaveBeenCalled()
  })

  // A pointerdown inside a portal bubbles through the React tree into the item's listeners (PF-22).
  it('a pointerdown from a portal child does not start a drag', async () => {
    const { onDragStart } = await mountSource(doc('d1'), <PortalButton />)
    fireEvent.pointerDown(screen.getByRole('button', { name: 'portal-button' }), pointer(10, 10))
    fireEvent.pointerMove(document, pointer(80, 80))
    fireEvent.pointerUp(document, pointer(80, 80))
    expect(onDragStart).not.toHaveBeenCalled()
  })

  it('does not swallow keystrokes typed in portal-rendered children', async () => {
    await mountSource(doc('d1'), <PortalInput />)
    const input = screen.getByLabelText('portal-input')
    await userEvent.type(input, 'Test One Two')
    expect(input).toHaveValue('Test One Two')
  })

  it('adds no role or tab stop to the row: it keeps its own', async () => {
    await mountSource(doc('d1'))
    const source = screen.getByTestId('source')
    // A row keeps its own role and tab stop: no role="button" or tabindex from dnd-kit.
    expect(source).not.toHaveAttribute('role')
    expect(source).not.toHaveAttribute('tabindex')
  })
})

describe('isDropAllowed', () => {
  const f1 = folder('f1')
  const d1 = doc('d1')
  const d2 = doc('d2')

  it.each<[string, ActiveDrag | null, DropData, string | null, boolean]>([
    ['no drag in flight', null, { folderId: 'f2' }, 'cwd', false],
    ['a target that is no folder', drag(d1), { folderId: null }, 'cwd', false],
    ['a folder over itself', drag(f1), { folderId: 'f1' }, 'cwd', false],
    ['a folder of a mixed drag over itself', drag(d1, f1), { folderId: 'f1' }, 'cwd', false],
    ['documents over the folder they sit in', drag(d1, d2), { folderId: 'cwd' }, 'cwd', false],
    ['a folder over the folder it sits in', drag(f1), { folderId: 'cwd' }, 'cwd', false],
    ['documents over the root target', drag(d1), { root: true, folderId: 'root' }, 'cwd', true],
    ['documents over a root target with no id yet', drag(d1), { root: true, folderId: null }, 'cwd', true],
    ['documents over the root target while the root is open', drag(d1), { root: true, folderId: 'root' }, 'root', false],
    ['a folder over the root target', drag(f1), { root: true, folderId: 'root' }, 'cwd', true],
    ['a folder over the root target while the root is open', drag(f1), { root: true, folderId: 'root' }, 'root', false],
    ['a folder over a root target with no id yet', drag(f1), { root: true, folderId: null }, 'cwd', true],
    ['a mixed drag over the root target', drag(d1, f1), { root: true, folderId: 'root' }, 'cwd', true],
    ['documents over another folder', drag(d1), { folderId: 'f2' }, 'cwd', true],
    ['a folder over another folder', drag(f1), { folderId: 'f2' }, 'cwd', true],
    ['a mixed drag over another folder', drag(d1, f1), { folderId: 'f2' }, 'cwd', true],
    ['documents over a folder when no folder is open', drag(d1), { folderId: 'f2' }, null, true],
  ])('%s -> %s', (_name, activeDrag, target, cwdId, expected) => {
    expect(isDropAllowed(activeDrag, target, cwdId)).toBe(expected)
  })
})

describe('DroppableFolder', () => {
  function Rules({ activeDrag, cwdId = 'cwd', children }: { activeDrag: ActiveDrag | null; cwdId?: string | null; children: ReactNode }) {
    return <DndRulesContext.Provider value={rules(activeDrag, { cwdId })}>{children}</DndRulesContext.Provider>
  }
  const crumb = () => document.querySelector('[data-drop-target]') as HTMLElement

  it('carries data-drop-target for structural queries', () => {
    render(
      <DndContext>
        <DroppableFolder target={{ folderId: 'f2' }}>Contracts</DroppableFolder>
      </DndContext>,
    )
    expect(crumb()).toHaveTextContent('Contracts')
    expect(crumb().tagName).toBe('SPAN')
  })

  it('draws no ring while nothing hovers it', () => {
    render(
      <DndContext>
        <Rules activeDrag={drag(doc('d1'))}>
          <DroppableFolder target={{ folderId: 'f2' }}>Contracts</DroppableFolder>
        </Rules>
      </DndContext>,
    )
    expect(crumb().className).not.toMatch(/ring-primary|ring-destructive/)
  })

  it('a folder dragged over the root target is accepted: it lands on the top level, primary ring with offset', () => {
    droppable.isOver = true
    render(
      <DndContext>
        <Rules activeDrag={drag(folder('f1'))}>
          <DroppableFolder target={{ root: true, folderId: 'root' }}>Workspace</DroppableFolder>
        </Rules>
      </DndContext>,
    )
    expect(crumb()).toHaveClass('ring-2', 'ring-primary')
    expect(crumb()).not.toHaveClass('ring-destructive', 'cursor-not-allowed')
  })

  it('a document dragged over the root target is accepted: primary ring with offset', () => {
    droppable.isOver = true
    render(
      <DndContext>
        <Rules activeDrag={drag(doc('d1'))}>
          <DroppableFolder target={{ root: true, folderId: 'root' }}>Workspace</DroppableFolder>
        </Rules>
      </DndContext>,
    )
    expect(crumb()).toHaveClass('ring-2', 'ring-primary', 'ring-offset-2', 'ring-offset-background')
    expect(crumb()).not.toHaveClass('ring-destructive')
  })

  it('judges against the open folder: the folder the items sit in is refused', () => {
    droppable.isOver = true
    render(
      <DndContext>
        <Rules activeDrag={drag(doc('d1'))} cwdId="f2">
          <DroppableFolder target={{ folderId: 'f2' }}>Contracts</DroppableFolder>
        </Rules>
      </DndContext>,
    )
    expect(crumb()).toHaveClass('ring-destructive')
  })

  it('a drag under legal hold over a folder that would take any other drag is REFUSED: destructive ring, not-allowed cursor', () => {
    droppable.isOver = true
    render(
      <DndContext>
        <Rules activeDrag={drag(held('dh'))}>
          <DroppableFolder target={{ folderId: 'f2' }}>Contracts</DroppableFolder>
        </Rules>
      </DndContext>,
    )
    expect(crumb()).toHaveClass('ring-2', 'ring-destructive', 'cursor-not-allowed')
    expect(crumb()).not.toHaveClass('ring-primary')
  })

  it('a mixed drag with one held document is refused too, over the root target as over a folder', () => {
    droppable.isOver = true
    render(
      <DndContext>
        <Rules activeDrag={drag(doc('d1'), held('dh'))}>
          <DroppableFolder target={{ root: true, folderId: 'root' }}>Workspace</DroppableFolder>
        </Rules>
      </DndContext>,
    )
    expect(crumb()).toHaveClass('ring-destructive')
    expect(crumb()).not.toHaveClass('ring-primary')
  })

  it('takes a class name for its layout', () => {
    render(
      <DndContext>
        <DroppableFolder target={{ folderId: 'f2' }} className="inline-flex">
          Contracts
        </DroppableFolder>
      </DndContext>,
    )
    expect(crumb()).toHaveClass('inline-flex')
  })
})

describe('useDropTarget', () => {
  function Target({ target }: { target: DropData | null }) {
    const { setNodeRef, state } = useDropTarget(target)
    return (
      <div ref={setNodeRef} data-testid="target" data-state={String(state)}>
        x
      </div>
    )
  }
  const withRules = (activeDrag: ActiveDrag | null, ui: ReactNode) => (
    <DndContext>
      <DndRulesContext.Provider value={rules(activeDrag)}>{ui}</DndRulesContext.Provider>
    </DndContext>
  )

  it('is null when nothing hovers it, valid or invalid when something does', () => {
    const { rerender } = render(withRules(drag(doc('d1')), <Target target={{ folderId: 'f2' }} />))
    expect(screen.getByTestId('target')).toHaveAttribute('data-state', 'null')
    droppable.isOver = true
    rerender(withRules(drag(doc('d1')), <Target target={{ folderId: 'f2' }} />))
    expect(screen.getByTestId('target')).toHaveAttribute('data-state', 'valid')
    rerender(withRules(drag(doc('d1')), <Target target={{ folderId: 'cwd' }} />))
    expect(screen.getByTestId('target')).toHaveAttribute('data-state', 'invalid')
  })

  it('is "valid" exactly when the drop would move: a held drag is "invalid" over a folder that is otherwise fine', () => {
    droppable.isOver = true
    const { rerender } = render(withRules(drag(doc('d1')), <Target target={{ folderId: 'f2' }} />))
    expect(screen.getByTestId('target')).toHaveAttribute('data-state', 'valid')
    rerender(withRules(drag(held('dh')), <Target target={{ folderId: 'f2' }} />))
    expect(screen.getByTestId('target')).toHaveAttribute('data-state', 'invalid')
    rerender(withRules(drag(doc('d1'), held('dh')), <Target target={{ folderId: 'f2' }} />))
    expect(screen.getByTestId('target')).toHaveAttribute('data-state', 'invalid')
  })

  it('judges a root target as the root folder it stands for: invalid while the root folder is unknown, or the items sit in it', () => {
    droppable.isOver = true
    const root: DropData = { root: true, folderId: null }
    const { rerender } = render(withRules(drag(doc('d1')), <Target target={root} />))
    expect(screen.getByTestId('target')).toHaveAttribute('data-state', 'valid')
    // The drop has nowhere to land while the root folder is unknown, so the ring says so.
    rerender(
      <DndContext>
        <DndRulesContext.Provider value={rules(drag(doc('d1')), { rootFolderId: null })}>
          <Target target={root} />
        </DndRulesContext.Provider>
      </DndContext>,
    )
    expect(screen.getByTestId('target')).toHaveAttribute('data-state', 'invalid')
    // The items already sit in the root folder.
    rerender(
      <DndContext>
        <DndRulesContext.Provider value={rules(drag(doc('d1')), { cwdId: 'root' })}>
          <Target target={root} />
        </DndRulesContext.Provider>
      </DndContext>,
    )
    expect(screen.getByTestId('target')).toHaveAttribute('data-state', 'invalid')
  })

  it('registers the target data for the drop, and each use is its own droppable', () => {
    render(
      withRules(
        drag(doc('d1')),
        <>
          <Target target={{ folderId: 'f2' }} />
          <Target target={{ folderId: 'f2' }} />
        </>,
      ),
    )
    expect((droppable.last as { data: unknown }).data).toEqual({ folderId: 'f2' })
  })

  it('a null target is not a droppable at all, and never shows a state', () => {
    droppable.isOver = true
    render(withRules(drag(doc('d1')), <Target target={null} />))
    expect(screen.getByTestId('target')).toHaveAttribute('data-state', 'null')
    expect(droppable.last).toMatchObject({ disabled: true })
  })

  it('two uses of the same folder get different droppable ids', () => {
    const ids: string[] = []
    function Spy({ target }: { target: DropData }) {
      useDropTarget(target)
      ids.push((droppable.last as { id: string }).id)
      return null
    }
    render(
      <DndContext>
        <Spy target={{ folderId: 'f2' }} />
        <Spy target={{ folderId: 'f2' }} />
      </DndContext>,
    )
    expect(ids).toHaveLength(2)
    expect(new Set(ids).size).toBe(2)
  })
})

describe('DragOverlayContent', () => {
  beforeAll(() => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
  })

  it('shows the name of one item', () => {
    render(<DragOverlayContent label="Contract.pdf" count={1} />)
    expect(screen.getByText('Contract.pdf')).toBeInTheDocument()
  })

  it('shows "N items" for several, with the figure formatted', () => {
    const { rerender } = render(<DragOverlayContent label="Contract.pdf" count={3} />)
    expect(screen.getByText('3 items')).toBeInTheDocument()
    rerender(<DragOverlayContent label="Contract.pdf" count={1200} />)
    expect(screen.getByText('1,200 items')).toBeInTheDocument()
  })

  it('a name in the other script is isolated from the sentence around it', () => {
    render(<DragOverlayContent label="عقد.pdf" count={1} />)
    expect(screen.getByText('عقد.pdf').tagName).toBe('BDI')
  })

  it('is the card of the design: rounded-lg, 14px medium, shadow-md, never in the way of the pointer', () => {
    render(<DragOverlayContent label="Contract.pdf" count={1} />)
    const card = screen.getByText('Contract.pdf').parentElement as HTMLElement
    expect(card).toHaveClass('pointer-events-none', 'rounded-lg', 'bg-card', 'px-3', 'py-2', 'text-sm', 'font-medium', 'shadow-md')
  })

  it('says the count in Arabic with the right form', async () => {
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    try {
      const { rerender } = render(
        <DirectionProvider dir="rtl">
          <DragOverlayContent label="x" count={2} />
        </DirectionProvider>,
      )
      expect(screen.getByText('عنصران')).toBeInTheDocument()
      rerender(
        <DirectionProvider dir="rtl">
          <DragOverlayContent label="x" count={11} />
        </DirectionProvider>,
      )
      expect(screen.getByText('11 عنصرًا')).toBeInTheDocument()
    } finally {
      await act(async () => {
        await i18n.changeLanguage('en')
      })
    }
  })
})

describe('accessibility', () => {
  it.each(AXE_MODES)('a drop target around a crumb and the drag overlay have no axe violations (%s)', async (mode) => {
    droppable.isOver = true
    const { container } = render(
      inMode(
        <DndContext>
          <DndRulesContext.Provider value={rules(drag(folder('f1')))}>
            <nav aria-label="Path">
              <DroppableFolder target={{ root: true, folderId: 'root' }}>
                <a href="#root">Workspace</a>
              </DroppableFolder>
            </nav>
            <DragOverlayContent label="Contract.pdf" count={3} />
          </DndRulesContext.Provider>
        </DndContext>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
