// The explorer test harness itself: the fixtures, the fake context, the two renderers and the axe
// runner every explorer component test depends on.

import { act, fireEvent, screen } from '@testing-library/react'
import i18n from 'i18next'
import { describe, expect, it, vi } from 'vitest'

import { useContext } from 'react'

import { DndRulesContext } from '@/components/explorer/dnd'
import { toFileItem } from '@/components/explorer/explorerItem'
import { useDirection } from '@/hooks/useDirection'

import { useExplorer } from '../ExplorerProvider'
import { axeInModes, fakeExplorer, makeDoc, makeFolder, renderExplorerPage, renderWithExplorer } from './harness'

describe('makeDoc and makeFolder', () => {
  it('are complete rows that the item model accepts, with the test\'s fields on top', () => {
    const doc = makeDoc({ id: 'd7', title: 'Plan.pdf', total_size_bytes: 5 })
    expect(toFileItem(doc)).toMatchObject({ key: 'doc:d7', name: 'Plan.pdf', size: 5 })
    expect(makeDoc().lifecycle_state).toBe('active')
    const folder = makeFolder({ id: 'f2', name: 'NDAs' })
    expect(folder).toMatchObject({ id: 'f2', name: 'NDAs', workspace_id: 'ws-1', parent_folder_id: 'root' })
    expect(makeFolder().name).toBe('f1')
  })
})

describe('fakeExplorer', () => {
  it('is a complete value: every function a mock, empty data, the owner role', () => {
    const v = fakeExplorer()
    for (const fn of [
      v.openPicker, v.uploadFiles, v.openItem, v.goUp, v.quickLook, v.closeQuickLook, v.focusItem, v.focusAfterRemoval, v.registerScroller,
      v.history.back, v.history.forward, v.history.up, v.history.go, v.selection.click, v.selection.clear, v.actions.run, v.actions.move,
      v.view.setMode, v.view.setPaneOpen, v.view.setSort, v.view.setQuery, v.view.setColumns, v.dnd.onDragEnd, v.data.refetch, v.data.fetchNextPage,
    ]) {
      expect(vi.isMockFunction(fn)).toBe(true)
    }
    expect(v).toMatchObject({ workspaceId: 'ws-1', manage: true, writable: true, search: {} })
    expect(v.data).toMatchObject({ items: [], totalCount: 0, isLoading: false, cwdId: 'root', cwdName: 'Workspace' })
    expect(v.visibleItems).toEqual([])
    expect(v.selection.selected.size).toBe(0)
    expect(v.actions.movingKeys.size).toBe(0)
  })

  it('merges plain objects key by key and replaces everything else', () => {
    const items = [toFileItem(makeDoc({ id: 'a' })), toFileItem(makeDoc({ id: 'b' }))]
    const v = fakeExplorer({
      manage: false,
      data: { items, workspace: { name: 'NDAs' }, sort: 'size' },
      selection: { selected: new Set(['doc:b']) },
      view: { paneOpen: false },
    })
    expect(v.manage).toBe(false)
    expect(v.data.items).toBe(items)
    // The rest of the workspace survives the merge...
    expect(v.data.workspace).toMatchObject({ id: 'ws-1', name: 'NDAs', member_count: 1 })
    // ...and so does the rest of the view.
    expect(v.view).toMatchObject({ paneOpen: false, mode: 'list' })
    expect(vi.isMockFunction(v.view.setMode)).toBe(true)
    expect(v.data.sort).toBe('size')
  })

  it('derives what the real hooks derive, unless the test says otherwise', () => {
    const items = [toFileItem(makeDoc({ id: 'a' })), toFileItem(makeDoc({ id: 'b' }))]
    const v = fakeExplorer({ data: { items }, selection: { selected: new Set(['doc:b']) } })
    expect(v.data.totalCount).toBe(2)
    expect(v.visibleItems).toBe(items)
    expect(v.selection.selectedItems).toEqual([items[1]])
    expect(v.data.cwdName).toBe('Workspace')

    const inFolder = fakeExplorer({ data: { folder: makeFolder({ id: 'f2', name: 'NDAs' }) } })
    expect(inFolder.data.cwdName).toBe('NDAs')

    const told = fakeExplorer({ data: { items, totalCount: 40, cwdName: 'Elsewhere' }, visibleItems: [items[0]] })
    expect(told.data.totalCount).toBe(40)
    expect(told.data.cwdName).toBe('Elsewhere')
    expect(told.visibleItems).toEqual([items[0]])
  })

  it('lets a test say there is no workspace (still loading): an explicit undefined replaces', () => {
    expect(fakeExplorer({ data: { workspace: undefined } }).data.workspace).toBeUndefined()
  })

  it('gives each call its own mocks', () => {
    expect(fakeExplorer().actions.run).not.toBe(fakeExplorer().actions.run)
  })
})

function Reader({ read }: { read: (v: ReturnType<typeof useExplorer>) => void }) {
  read(useExplorer())
  return <p>mounted</p>
}

describe('renderWithExplorer', () => {
  it('puts the fake value in the context and mounts a router at the URL', async () => {
    let seen: ReturnType<typeof useExplorer> | undefined
    const { value, router } = await renderWithExplorer(<Reader read={(v) => (seen = v)} />, {
      value: { manage: false },
      url: '/workspaces/ws-9?folder=f2',
    })
    expect(screen.getByText('mounted')).toBeInTheDocument()
    expect(seen).toBe(value)
    expect(value.manage).toBe(false)
    expect(router.state.location.pathname).toBe('/workspaces/ws-9')
    expect(router.state.location.search).toEqual({ folder: 'f2' })
  })

  it('wraps the UI in the mode: dark puts it under the dark class, light leaves it bare', async () => {
    const dark = await renderWithExplorer(<p>x</p>, { mode: 'dark' })
    expect(dark.container.querySelector('.dark')).not.toBeNull()
    dark.unmount()
    const light = await renderWithExplorer(<p>x</p>)
    expect(light.container.querySelector('.dark')).toBeNull()
  })

  it('rtl is a mode for axe: the container is dir="rtl" but the app\'s language is not switched', async () => {
    const { container } = await renderWithExplorer(<p>x</p>, { mode: 'rtl' })
    expect(container.querySelector('[dir="rtl"]')).not.toBeNull()
    expect(i18n.language).toBe('en')
  })

  it('renders under fake timers, for a test that drives a debounced field with fireEvent', async () => {
    vi.useFakeTimers()
    try {
      const onChange = vi.fn()
      await renderWithExplorer(<input aria-label="Name" onChange={(e) => setTimeout(() => onChange(e.target.value), 300)} />)
      fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'q' } })
      expect(onChange).not.toHaveBeenCalled()
      act(() => void vi.advanceTimersByTime(300))
      expect(onChange).toHaveBeenCalledWith('q')
    } finally {
      vi.useRealTimers()
    }
  })
})

type SeenRules = { activeDrag: unknown; cwdId: string | null; rootFolderId: string | null; manage: boolean }
function Rules({ read }: { read: (r: SeenRules) => void }) {
  read(useContext(DndRulesContext))
  return null
}

describe('the drag-and-drop rules', () => {
  // The drop targets judge a drop with `DndRulesContext`; the real provider supplies it, so the fake
  // must too, or a target under `renderWithExplorer` would judge every drop against nothing.
  it('are supplied from the fake context\'s drag, open folder, root folder and role', async () => {
    let seen: SeenRules | undefined
    const drag = { items: [toFileItem(makeDoc({ id: 'a' }))], label: 'a.pdf', count: 1 }
    await renderWithExplorer(<Rules read={(r) => (seen = r)} />, { value: { dnd: { activeDrag: drag }, data: { cwdId: 'f9' }, manage: false } })
    expect(seen).toEqual({ activeDrag: drag, cwdId: 'f9', rootFolderId: 'root', manage: false })
  })

  it('say there is no drag by default, in the root folder, for a manager', async () => {
    let seen: SeenRules | undefined
    await renderWithExplorer(<Rules read={(r) => (seen = r)} />)
    expect(seen).toEqual({ activeDrag: null, cwdId: 'root', rootFolderId: 'root', manage: true })
  })
})

function Direction() {
  return <p>{useDirection()}</p>
}

describe('lang', () => {
  it('switches the app language for the render, so mirrored behaviour reads rtl', async () => {
    await renderWithExplorer(<Direction />, { lang: 'ar' })
    expect(screen.getByText('rtl')).toBeInTheDocument()
    expect(i18n.language).toBe('ar')
  })

  it('and restores English after the test', async () => {
    expect(i18n.language).toBe('en')
    await renderWithExplorer(<Direction />)
    expect(screen.getByText('ltr')).toBeInTheDocument()
  })
})

describe('renderExplorerPage', () => {
  it('mounts the real provider on the route\'s params and search', async () => {
    let seen: ReturnType<typeof useExplorer> | undefined
    await renderExplorerPage(<Reader read={(v) => (seen = v)} />, { url: '/workspaces/ws-3?q=nda&sort=size' })
    expect(seen?.workspaceId).toBe('ws-3')
    expect(seen?.search).toEqual({ q: 'nda', sort: 'size' })
  })

  it('validates the search as the page does: a bad value is dropped', async () => {
    let seen: ReturnType<typeof useExplorer> | undefined
    await renderExplorerPage(<Reader read={(v) => (seen = v)} />, { url: '/workspaces/ws-1?sort=bogus&dir=desc&folder=' })
    expect(seen?.search).toEqual({ dir: 'desc' })
  })
})

describe('axeInModes', () => {
  it('renders once per SP1 mode, in order, and unmounts each', async () => {
    const modes: string[] = []
    const unmounted: string[] = []
    await axeInModes(async (mode) => {
      modes.push(mode)
      const r = await renderWithExplorer(<button type="button">Go</button>, { mode })
      return { container: r.container, unmount: () => { unmounted.push(mode); r.unmount() } }
    })
    expect(modes).toEqual(['light', 'dark', 'rtl'])
    expect(unmounted).toEqual(['light', 'dark', 'rtl'])
  })

  it('fails on a violation, and still unmounts', async () => {
    const unmount = vi.fn()
    const r = await renderWithExplorer(<img src="x.png" />)
    await expect(axeInModes(async () => ({ container: r.container, unmount }))).rejects.toThrow(/image-alt/)
    expect(unmount).toHaveBeenCalledTimes(1)
  })
})
