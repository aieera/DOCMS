import { screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { toFileItem, toFolderItem, type ExplorerItem } from '@/components/explorer/explorerItem'
import { formatFileSize as formatBytes } from '@/lib/formatters'
import { expectNoAxeViolations } from '@/test/axe'
import type { Workspace } from '@/types/api'

import { StatusBar } from '../StatusBar'
import { axeInModes, fakeExplorer, makeDoc, makeFolder, renderWithExplorer, type DeepPartial } from './harness'
import { ExplorerContext, type ExplorerContextValue } from '../ExplorerProvider'

// The workspace-size capability is off in the catalogue (BB-302); a test turns it on. `can` and
// `Capable` are replaced together: `Capable` calls the module's own `can`, which a spy on the
// export alone does not reach.
const capability = vi.hoisted(() => ({ workspaceSize: false }))
vi.mock('@/lib/capabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/capabilities')>()
  const can = (cap: Parameters<typeof actual.can>[0]) => (cap === 'files.workspaceSize' ? capability.workspaceSize : actual.can(cap))
  return {
    ...actual,
    can,
    Capable: (p: { cap: Parameters<typeof actual.can>[0]; children: React.ReactNode; fallback?: React.ReactNode }) =>
      can(p.cap) ? p.children : (p.fallback ?? null),
  }
})

afterEach(() => {
  capability.workspaceSize = false
})

// A name inside a sentence is wrapped in a bidi isolate; the sentence is read without it.
const bare = (s: string | null) => (s ?? '').replace(/[⁦-⁩]/g, '')
/** A size as the DOM reads it for a matcher: the formatter glues its number to the unit with a no-break space. */
const formatFileSize = (bytes: number) => formatBytes(bytes).replace(/\u00A0/g, ' ')
const WORKSPACE: Workspace = { id: 'ws-1', name: 'Workspace', document_count: 42, member_count: 1, created_at: '2026-01-01T09:00:00Z' }

/** A file as the wire sends it: its size is a JSON string. */
const file = (id: string, size: string) => toFileItem(makeDoc({ id, total_size_bytes: size as unknown as number }))

const A = file('a', '1024')
const B = file('b', '2048')
const FOLDER = toFolderItem(makeFolder({ id: 'f1', name: 'Drafts' }))

/** The sentence the screen reader gets, and the visible items-and-selection segment. */
const liveRegions = () => {
  const regions = [...document.querySelectorAll('[aria-live]')] as HTMLElement[]
  const spoken = regions.find((r) => r.classList.contains('sr-only'))!
  const visible = regions.find((r) => !r.classList.contains('sr-only'))!
  return { regions, spoken, visible }
}

const inNdas = (over: DeepPartial<ExplorerContextValue> = {}): DeepPartial<ExplorerContextValue> => ({
  search: { folder: 'f-nda' },
  data: {
    workspace: WORKSPACE,
    folder: makeFolder({ id: 'f-nda', name: 'NDAs' }),
    cwdName: 'NDAs',
    totalCount: 15,
    items: [A, B],
    ...over.data,
  },
  ...(over.selection ? { selection: over.selection } : {}),
  ...(over.view ? { view: over.view } : {}),
  ...(over.visibleItems ? { visibleItems: over.visibleItems } : {}),
})

const select = (...items: ExplorerItem[]) => ({ selection: { selected: new Set(items.map((i) => i.key)) } })

describe('StatusBar', () => {
  describe('the items segment', () => {
    it('counts the folder\'s items and sums its files when nothing is selected and every page is loaded', async () => {
      await renderWithExplorer(<StatusBar />, { value: inNdas() })
      expect(liveRegions().visible).toHaveTextContent(`15 items · ${formatFileSize(3072)}`)
      expect(formatBytes(3072)).toContain('3.0')
    })

    it('leaves the size out while more pages are to come: it would be the loaded files\' only', async () => {
      await renderWithExplorer(<StatusBar />, { value: inNdas({ data: { hasNextPage: true } }) })
      expect(liveRegions().visible.textContent).toBe('15 items')
    })

    it('leaves the size out while the previous sort\'s or search\'s rows are still on show, and has it back once the new ones arrive', async () => {
      const { unmount } = await renderWithExplorer(<StatusBar />, { value: inNdas({ data: { isReloading: true } }) })
      expect(liveRegions().visible.textContent).toBe('15 items')
      unmount()
      await renderWithExplorer(<StatusBar />, { value: inNdas({ data: { isReloading: false } }) })
      expect(liveRegions().visible).toHaveTextContent(`15 items · ${formatFileSize(3072)}`)
    })

    it('sums files only: a folder has no size here', async () => {
      await renderWithExplorer(<StatusBar />, { value: inNdas({ data: { items: [FOLDER, A] } }) })
      expect(liveRegions().visible).toHaveTextContent(`15 items · ${formatFileSize(1024)}`)
    })

    it('prints the count with its grouping and reads one item as one', async () => {
      const { unmount } = await renderWithExplorer(<StatusBar />, { value: inNdas({ data: { totalCount: 1234 } }) })
      expect(liveRegions().visible).toHaveTextContent('1,234 items')
      unmount()
      await renderWithExplorer(<StatusBar />, { value: inNdas({ data: { totalCount: 1, items: [A] } }) })
      expect(liveRegions().visible).toHaveTextContent(/^1 item · /)
    })

    it('says nothing while the folder itself loads, whatever the list does', async () => {
      const loading: DeepPartial<ExplorerContextValue['data']>[] = [
        { folderSettled: false },
        { isFoldersLoading: true },
        { cwdName: '' },
      ]
      for (const data of loading) {
        const { unmount } = await renderWithExplorer(<StatusBar />, { value: inNdas({ data: { isLoading: true, totalCount: 0, items: [], ...data } }) })
        expect(liveRegions().visible.textContent).toBe('')
        expect(liveRegions().spoken.textContent).toBe('')
        unmount()
      }
    })

    it('keeps the sentence and the count while only the list reloads (a sort, a search), and leaves the size out', async () => {
      await renderWithExplorer(<StatusBar />, {
        value: inNdas({ data: { isLoading: true, folderSettled: true, isFoldersLoading: false, items: [] } }),
      })
      expect(bare(liveRegions().spoken.textContent)).toBe('NDAs, 15 items')
      expect(liveRegions().visible.textContent).toBe('15 items')
    })

    it('keeps the sentence\'s text node as it is when the selection changes: only the visible segment moves', async () => {
      const unselected = fakeExplorer(inNdas())
      const selected = fakeExplorer(inNdas({ ...select(A, B) }))
      function Toggle() {
        const [on, setOn] = useState(false)
        return (
          <ExplorerContext.Provider value={on ? selected : unselected}>
            <button type="button" onClick={() => setOn(true)}>
              select
            </button>
            <StatusBar />
          </ExplorerContext.Provider>
        )
      }
      const { user } = await renderWithExplorer(<Toggle />)
      const { spoken, visible } = liveRegions()
      const node = spoken.firstChild
      expect(bare(node?.textContent ?? '')).toBe('NDAs, 15 items')
      await user.click(screen.getByRole('button', { name: 'select' }))
      expect(spoken.firstChild).toBe(node)
      expect(bare(spoken.textContent)).toBe('NDAs, 15 items')
      expect(visible).toHaveTextContent('2 selected')
    })

    it('says nothing of a folder that could not be opened, nor of a workspace that could not', async () => {
      for (const data of [{ folderFailure: 'forbidden' as const, folder: undefined }, { folderFailure: 'not-found' as const, folder: undefined, cwdName: '' }, { workspaceFailure: 'forbidden' as const }]) {
        const { unmount } = await renderWithExplorer(<StatusBar />, { value: inNdas({ data: { totalCount: 0, items: [], ...data } }) })
        expect(liveRegions().visible.textContent).toBe('')
        expect(liveRegions().spoken.textContent).toBe('')
        unmount()
      }
    })

    it('has no size for a search: the files are its matches only', async () => {
      await renderWithExplorer(<StatusBar />, { value: { ...inNdas(), search: { folder: 'f-nda', q: 'nda' } } })
      expect(liveRegions().visible.textContent).toBe('15 items')
    })

    it('a query of spaces is no search: the size stays', async () => {
      await renderWithExplorer(<StatusBar />, { value: { ...inNdas(), search: { folder: 'f-nda', q: '   ' } } })
      expect(liveRegions().visible).toHaveTextContent(`15 items · ${formatFileSize(3072)}`)
    })

    it('has no size when the list failed, and still counts the folder', async () => {
      await renderWithExplorer(<StatusBar />, { value: inNdas({ data: { error: new Error('boom') } }) })
      expect(liveRegions().visible.textContent).toBe('15 items')
    })

    it('still sums a selection during a search: the selected files are what they are', async () => {
      await renderWithExplorer(<StatusBar />, { value: { ...inNdas({ ...select(A) }), search: { folder: 'f-nda', q: 'nda' } } })
      expect(liveRegions().visible).toHaveTextContent(`1 selected · ${formatFileSize(1024)}`)
    })

    it('counts what the list shows: an item that a move is hiding is neither counted nor summed', async () => {
      await renderWithExplorer(<StatusBar />, { value: inNdas({ visibleItems: [A] }) })
      expect(liveRegions().visible).toHaveTextContent(`14 items · ${formatFileSize(1024)}`)
    })
  })

  describe('the selection', () => {
    it('counts the selected items and sums their files, apart from the items', async () => {
      await renderWithExplorer(<StatusBar />, { value: inNdas({ ...select(B) }) })
      const { visible } = liveRegions()
      expect(visible).toHaveTextContent(`15 items`)
      expect(visible).toHaveTextContent(`1 selected · ${formatFileSize(2048)}`)
      // The items segment keeps no size of its own once something is selected.
      expect(visible.textContent).not.toContain(formatFileSize(3072))
      expect(screen.getByText(/1 selected/)).toHaveClass('text-foreground')
    })

    it('reads "k of n selected" while more pages are to come', async () => {
      await renderWithExplorer(<StatusBar />, { value: inNdas({ data: { hasNextPage: true }, ...select(A, B) }) })
      expect(screen.getByText(`2 of 15 selected · ${formatFileSize(3072)}`)).toHaveClass('text-foreground')
    })

    it('does not count a selected item that a move is hiding', async () => {
      await renderWithExplorer(<StatusBar />, { value: inNdas({ visibleItems: [A], ...select(A, B) }) })
      expect(liveRegions().visible).toHaveTextContent(`1 selected · ${formatFileSize(1024)}`)
    })

    // A folder has no size until BB-303, so a selection of folders stated a size of zero ("1 selected · 0 B",
    // SP3 visual check 3): it states none.
    it('states no size for a selection of folders alone', async () => {
      await renderWithExplorer(<StatusBar />, { value: inNdas({ data: { items: [FOLDER, A] }, ...select(FOLDER) }) })
      expect(screen.getByText(/1 selected/)).toHaveTextContent(/^1 selected$/)
      expect(liveRegions().visible.textContent).not.toContain(formatFileSize(0))
    })

    it('states none for several folders either, with "k of n" while more pages are to come', async () => {
      const two = toFolderItem(makeFolder({ id: 'f2', name: 'Signed' }))
      const { unmount } = await renderWithExplorer(<StatusBar />, { value: inNdas({ data: { items: [FOLDER, two, A] }, ...select(FOLDER, two) }) })
      expect(screen.getByText(/2 selected/)).toHaveTextContent(/^2 selected$/)
      unmount()
      await renderWithExplorer(<StatusBar />, { value: inNdas({ data: { items: [FOLDER, two, A], hasNextPage: true }, ...select(FOLDER, two) }) })
      expect(screen.getByText(/2 of 15 selected/)).toHaveTextContent(/^2 of 15 selected$/)
    })

    it('sums the files of a mixed selection: the size is there as soon as one file is selected', async () => {
      await renderWithExplorer(<StatusBar />, { value: inNdas({ data: { items: [FOLDER, A, B] }, ...select(FOLDER, B) }) })
      expect(screen.getByText(/2 selected/)).toHaveTextContent(`2 selected · ${formatFileSize(2048)}`)
    })

    it('states no size for a folder selection in Arabic either', async () => {
      await renderWithExplorer(<StatusBar />, { lang: 'ar', value: inNdas({ data: { items: [FOLDER, A] }, ...select(FOLDER) }) })
      expect(liveRegions().visible.textContent).toContain('عنصر واحد محدد')
      expect(liveRegions().visible.textContent).not.toContain('بايت')
    })
  })

  describe('the live regions', () => {
    it('announce the folder in one region and the items and selection in another, both polite and atomic', async () => {
      await renderWithExplorer(<StatusBar />, { value: inNdas({ ...select(A) }) })
      const { regions, spoken, visible } = liveRegions()
      expect(regions).toHaveLength(2)
      for (const r of regions) {
        expect(r).toHaveAttribute('aria-live', 'polite')
        expect(r).toHaveAttribute('aria-atomic', 'true')
      }
      expect(bare(spoken.textContent)).toBe('NDAs, 15 items')
      // Neither the selection nor the size is in the folder sentence, so a click does not repeat the folder.
      expect(spoken.textContent).not.toContain('selected')
      expect(spoken.textContent).not.toContain('KB')
      expect(visible.closest('[aria-hidden="true"]')).toBeNull()
      expect(visible.textContent).not.toContain('NDAs')
    })

    it('isolate the folder name inside the sentence', async () => {
      await renderWithExplorer(<StatusBar />, { value: inNdas({ data: { cwdName: 'عقود' } }) })
      expect(liveRegions().spoken.textContent).toBe('⁨عقود⁩, 15 items')
    })

    it('say nothing of the folder before its name is known', async () => {
      await renderWithExplorer(<StatusBar />, { value: inNdas({ data: { cwdName: '' } }) })
      expect(liveRegions().spoken.textContent).toBe('')
    })

    it('name the files in the root view, where the workspace has not loaded and no folder is open', async () => {
      await renderWithExplorer(<StatusBar />, {
        value: { search: {}, data: { workspace: undefined, folder: undefined, cwdName: '', totalCount: 15, items: [A, B] } },
      })
      const { spoken, visible } = liveRegions()
      expect(visible).toHaveTextContent('15 items')
      expect(bare(spoken.textContent)).toBe('Files, 15 items')
    })
  })

  describe('the sort', () => {
    it.each([
      ['name', 'Sorted by name'],
      ['modified', 'Sorted by date modified'],
      ['size', 'Sorted by size'],
      ['type', 'Sorted by type'],
    ] as const)('says %s', async (sort, text) => {
      await renderWithExplorer(<StatusBar />, { value: inNdas({ view: { sort } }) })
      expect(screen.getByText(text)).toBeInTheDocument()
    })

    it('is dropped on a phone', async () => {
      await renderWithExplorer(<StatusBar />, { value: inNdas({ view: { sort: 'modified' } }) })
      expect(screen.getByText('Sorted by date modified')).toHaveClass('max-[800px]:hidden')
    })
  })

  describe('the workspace', () => {
    it('counts its files from the wire\'s string, and has no size while the backend cannot give one', async () => {
      await renderWithExplorer(<StatusBar />, {
        value: inNdas({ data: { workspace: { ...WORKSPACE, document_count: '42' as unknown as number, total_size_bytes: '1048576' as unknown as number } } }),
      })
      const total = screen.getByText(/Workspace: 42 files/)
      expect(total.textContent).toBe('Workspace: 42 files')
    })

    it('adds the workspace size once the backend can give one', async () => {
      capability.workspaceSize = true
      await renderWithExplorer(<StatusBar />, {
        value: inNdas({ data: { workspace: { ...WORKSPACE, document_count: '42' as unknown as number, total_size_bytes: '1048576' as unknown as number } } }),
      })
      expect(screen.getByText(/Workspace: 42 files/).textContent).toBe(`Workspace: 42 files, ${formatBytes(1048576)}`)
      expect(formatBytes(1048576)).toContain('1.0')
    })

    it('adds no size when the capability is on but the workspace sends none', async () => {
      capability.workspaceSize = true
      await renderWithExplorer(<StatusBar />, { value: inNdas() })
      expect(screen.getByText(/Workspace: 42 files/).textContent).toBe('Workspace: 42 files')
    })

    it('reads one file as one', async () => {
      await renderWithExplorer(<StatusBar />, { value: inNdas({ data: { workspace: { ...WORKSPACE, document_count: 1 } } }) })
      expect(screen.getByText('Workspace: 1 file')).toBeInTheDocument()
    })

    it('shows nothing of it before the workspace has loaded', async () => {
      await renderWithExplorer(<StatusBar />, { value: { ...inNdas(), data: { ...inNdas().data, workspace: undefined } } })
      expect(screen.queryByText(/Workspace:/)).not.toBeInTheDocument()
    })
  })

  it('is a 32px band with the table-head background', async () => {
    const { container } = await renderWithExplorer(<StatusBar />, { value: inNdas() })
    expect(container.firstElementChild).toHaveClass(
      'flex', 'h-8', 'items-center', 'gap-2', 'overflow-hidden', 'whitespace-nowrap', 'border-t', 'bg-table-head', 'px-3', 'text-xs', 'text-muted-foreground',
    )
  })

  describe('in Arabic', () => {
    it('reads two items in the dual', async () => {
      await renderWithExplorer(<StatusBar />, { lang: 'ar', value: inNdas({ data: { totalCount: 2, items: [A, B] }, ...select(A, B) }) })
      const { visible, spoken } = liveRegions()
      expect(visible.textContent).toContain('عنصران')
      expect(visible.textContent).toContain('عنصران محددان')
      expect(bare(spoken.textContent)).toBe('NDAs، عنصران')
    })

    it('reads "k of n" and the workspace\'s files in the dual too', async () => {
      await renderWithExplorer(<StatusBar />, {
        lang: 'ar',
        value: inNdas({ data: { hasNextPage: true, workspace: { ...WORKSPACE, document_count: 2 } }, ...select(A, B) }),
      })
      expect(screen.getByText(/تم تحديد عنصرين من 15/)).toBeInTheDocument()
      expect(screen.getByText('مساحة العمل: ملفان')).toBeInTheDocument()
    })

    it('uses the few and many forms', async () => {
      const { unmount } = await renderWithExplorer(<StatusBar />, { lang: 'ar', value: inNdas({ data: { totalCount: 5 } }) })
      expect(liveRegions().visible.textContent).toContain('5 عناصر')
      unmount()
      await renderWithExplorer(<StatusBar />, { lang: 'ar', value: inNdas({ data: { totalCount: 15 } }) })
      expect(liveRegions().visible.textContent).toContain('15 عنصرًا')
    })

    it('says how it is sorted', async () => {
      await renderWithExplorer(<StatusBar />, { lang: 'ar', value: inNdas({ view: { sort: 'modified' } }) })
      expect(screen.getByText('مرتبة حسب تاريخ التعديل')).toBeInTheDocument()
    })
  })

  it('has no accessibility violations', async () => {
    capability.workspaceSize = true
    await axeInModes((mode) =>
      renderWithExplorer(<StatusBar />, {
        mode,
        value: inNdas({ data: { hasNextPage: true, workspace: { ...WORKSPACE, total_size_bytes: 2048 } }, ...select(A) }),
      }),
    )
    const { container } = await renderWithExplorer(<StatusBar />, { lang: 'ar', value: inNdas({ ...select(A) }) })
    await expectNoAxeViolations(container)
  })
})
