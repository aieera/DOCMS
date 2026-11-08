import { act, screen, waitFor, within } from '@testing-library/react'
import { useLayoutEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { commandState, type ExplorerCommand } from '@/components/explorer/commandMatrix'
import { toFileItem, toFolderItem, type ExplorerItem } from '@/components/explorer/explorerItem'
import { useAuthStore } from '@/store/authStore'
import { useUIStore } from '@/store/uiStore'
import { expectNoAxeViolations } from '@/test/axe'
import type { Document, Folder } from '@/types/api'

import { CommandBar } from '../CommandBar'
import { useExplorer, type ExplorerContextValue } from '../ExplorerProvider'
import { axeInModes, makeDoc, makeFolder, renderExplorerPage, renderWithExplorer, type DeepPartial } from './harness'

// The command bar draws every state from `commandState` and runs every action through
// `actions.run`; under a fake context both are visible. The More menus are the real ones. The
// last block mounts the real provider, for the one thing a fake cannot show: a dialog opened from
// a menu item gives focus back to the menu's button (PF-9).

const documentsApi = vi.hoisted(() => ({ getDocuments: vi.fn(), updateDocument: vi.fn() }))
const workspacesApi = vi.hoisted(() => ({ getWorkspace: vi.fn(), getFolders: vi.fn(), getFolder: vi.fn() }))
const uploader = vi.hoisted(() => ({ uploadFiles: vi.fn(), useUpload: vi.fn() }))
const notify = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }))
const toast = vi.hoisted(() => ({ loading: vi.fn(), dismiss: vi.fn(), error: vi.fn(), success: vi.fn(), message: vi.fn() }))

vi.mock('@/api/documents', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/documents')>()), ...documentsApi }))
vi.mock('@/api/workspaces', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/workspaces')>()), ...workspacesApi }))
vi.mock('@/hooks/useUpload', () => ({ useUpload: uploader.useUpload }))
vi.mock('@/lib/notify', () => ({ notify }))
vi.mock('sonner', () => ({ toast }))

const A = toFileItem(makeDoc({ id: 'a', title: 'a.pdf' }))
const B = toFileItem(makeDoc({ id: 'b', title: 'b.pdf' }))
const HELD = toFileItem(makeDoc({ id: 'h', title: 'held.pdf', lifecycle_state: 'LIFECYCLE_STATE_LEGAL_HOLD' }))
const F1 = toFolderItem(makeFolder({ id: 'f1', name: 'Drafts' }))
const F2 = toFolderItem(makeFolder({ id: 'f2', name: 'Archive' }))
const ALL = [A, B, HELD, F1, F2]

/** A context with `selected` chosen among the listed items; `over` is laid over it. */
const selecting = (selected: ExplorerItem[], over: DeepPartial<ExplorerContextValue> = {}): DeepPartial<ExplorerContextValue> => ({
  ...over,
  data: { items: ALL, ...over.data },
  selection: { selected: new Set(selected.map((i) => i.key)) },
})

const renderBar = (selected: ExplorerItem[] = [], over: DeepPartial<ExplorerContextValue> = {}, opts: Parameters<typeof renderWithExplorer>[1] = {}) =>
  renderWithExplorer(<CommandBar />, { ...opts, value: selecting(selected, over) })

const button = (name: string) => screen.getByRole('button', { name })

/** The labels of the bar's buttons, in the order the keyboard meets them. */
const names = () => screen.getAllByRole('button').map((b) => b.textContent || b.getAttribute('aria-label'))

const SELECTION_COMMANDS = ['Download', 'Share', 'Rename', 'Move', 'Delete'] as const

afterEach(() => {
  vi.restoreAllMocks()
})

describe('CommandBar', () => {
  describe('the buttons', () => {
    it('are New folder, Upload and New note, then the selection commands, then the view and the pane', async () => {
      await renderBar()
      expect(names()).toEqual([
        'New folder', 'Upload', 'New note', 'Download', 'Share', 'Rename', 'Move', 'Delete', 'Details', 'Tiles', 'Details pane',
      ])
    })

    // QA #17.2: the header's Upload is gone; the bar's is the page's one, and keeps the journeys' id.
    it('keep the id of New note, and Upload is the page\'s `open-upload`', async () => {
      await renderBar()
      expect(button('New note')).toHaveAttribute('data-testid', 'new-note')
      expect(button('Upload')).toHaveAttribute('data-testid', 'open-upload')
      expect(document.querySelectorAll('[data-testid="open-upload"]')).toHaveLength(1)
    })

    it('with nothing selected: the create commands are on, the selection commands are off, and there is no More', async () => {
      await renderBar()
      for (const name of ['New folder', 'Upload', 'New note']) expect(button(name)).toBeEnabled()
      for (const name of SELECTION_COMMANDS) expect(button(name)).toBeDisabled()
      expect(screen.queryByRole('button', { name: /actions/i })).not.toBeInTheDocument()
    })

    it('with one file: Download, Share, Rename, Move and Delete are on', async () => {
      await renderBar([A])
      for (const name of SELECTION_COMMANDS) expect(button(name)).toBeEnabled()
    })

    it('with several files: Share and Rename are off (one item at a time), the others are on', async () => {
      await renderBar([A, B])
      expect(button('Share')).toBeDisabled()
      expect(button('Rename')).toBeDisabled()
      for (const name of ['Download', 'Move', 'Delete']) expect(button(name)).toBeEnabled()
    })

    it.each([
      ['New folder', 'newFolder'],
      ['Upload', 'upload'],
      ['New note', 'newNote'],
      ['Download', 'download'],
      ['Share', 'share'],
      ['Rename', 'rename'],
      ['Move', 'move'],
      ['Delete', 'delete'],
    ] as const)('%s runs %s through the actions, and nothing else', async (name, cmd) => {
      const { value, user } = await renderBar([A])
      await user.click(button(name))
      expect(value.actions.run).toHaveBeenCalledTimes(1)
      expect(value.actions.run).toHaveBeenCalledWith(cmd)
    })

    it('a disabled button runs nothing', async () => {
      const { value, user } = await renderBar()
      await user.click(button('Delete'))
      expect(value.actions.run).not.toHaveBeenCalled()
    })

    it('a folder and Download: the button is on, and the hook answers the rule (it says why with a message)', async () => {
      const { value, user } = await renderBar([F1])
      expect(button('Download')).toBeEnabled()
      await user.click(button('Download'))
      expect(value.actions.run).toHaveBeenCalledWith('download')
    })

    it('a rule block keeps the button on: a folder without the manage role, a file under legal hold', async () => {
      const folder = await renderBar([F1], { manage: false })
      expect(button('Share')).toBeEnabled()
      expect(button('Rename')).toBeEnabled()
      expect(button('Delete')).toBeEnabled()
      await folder.user.click(button('Rename'))
      expect(folder.value.actions.run).toHaveBeenCalledWith('rename')
      folder.unmount()

      const held = await renderBar([HELD])
      expect(button('Move')).toBeEnabled()
      expect(button('Delete')).toBeEnabled()
      await held.user.click(button('Move'))
      expect(held.value.actions.run).toHaveBeenCalledWith('move')
    })

    // The component has no rule of its own: whatever the matrix says is what the buttons show.
    it.each([
      ['nothing', []],
      ['a file', [A]],
      ['a folder', [F1]],
      ['two files', [A, B]],
      ['a file and a folder', [A, F1]],
      ['two folders', [F1, F2]],
      ['a file under legal hold', [HELD]],
      ['a held file and a folder', [HELD, F1]],
    ] as [string, ExplorerItem[]][])('with %s selected, each button is the matrix\'s answer (manager and not)', async (_label, selected) => {
      const commands: [string, ExplorerCommand][] = [
        ['New folder', 'newFolder'], ['Upload', 'upload'], ['New note', 'newNote'], ['Download', 'download'],
        ['Share', 'share'], ['Rename', 'rename'], ['Move', 'move'], ['Delete', 'delete'],
      ]
      for (const manage of [true, false]) {
        const { unmount } = await renderBar(selected, { manage })
        for (const [name, cmd] of commands) {
          const state = commandState(cmd, selected, { manage, hasRoot: true })
          if (state.enabled) expect(button(name)).toBeEnabled()
          else expect(button(name)).toBeDisabled()
        }
        unmount()
      }
    })
  })

  describe('before the workspace has loaded', () => {
    it('disables every command, selected or not, and leaves the view and the pane toggles alone', async () => {
      await renderBar([A], { data: { workspace: undefined } })
      for (const name of ['New folder', 'Upload', 'New note', ...SELECTION_COMMANDS]) expect(button(name)).toBeDisabled()
      expect(button('Tiles')).toBeEnabled()
      expect(button('Details pane')).toBeEnabled()
    })
  })

  describe('without a root folder', () => {
    it('disables Upload and New note, each pointing at the hint that says why; New folder stays on', async () => {
      await renderBar([], { data: { cwdId: null, rootFolder: undefined } })
      for (const name of ['Upload', 'New note']) {
        expect(button(name)).toBeDisabled()
        expect(button(name)).toHaveAttribute('aria-describedby', 'new-note-hint')
      }
      expect(document.getElementById('new-note-hint')).toHaveTextContent('Still loading this workspace’s folders.')
      expect(button('Upload')).toHaveAccessibleDescription('Still loading this workspace’s folders.')
      expect(button('New folder')).toBeEnabled()
      expect(button('New folder')).not.toHaveAttribute('aria-describedby')
    })

    it('points at nothing once there is a root folder', async () => {
      await renderBar()
      for (const name of ['Upload', 'New note']) expect(button(name)).not.toHaveAttribute('aria-describedby')
    })
  })

  describe('where nothing can be created: a workspace or folder that failed', () => {
    it('disables New folder, Upload and New note (a failure, not a capability), without a hint that would be untrue', async () => {
      await renderBar([], { writable: false, data: { folderFailure: 'not-found' } })
      for (const name of ['New folder', 'Upload', 'New note']) {
        expect(button(name)).toBeDisabled()
        expect(button(name)).not.toHaveAttribute('aria-describedby')
      }
    })

    it('and with no root folder either', async () => {
      await renderBar([], { writable: false, data: { workspaceFailure: 'forbidden', cwdId: null, rootFolder: undefined } })
      for (const name of ['Upload', 'New note']) expect(button(name)).not.toHaveAttribute('aria-describedby')
      // The hint is still there for the bands to name, but a failed workspace is not "still loading".
      expect(document.getElementById('new-note-hint')).toBeEmptyDOMElement()
    })

    it('leaves the selection commands to the matrix', async () => {
      await renderBar([A], { writable: false })
      expect(button('Download')).toBeEnabled()
    })
  })

  describe('the labels', () => {
    it('go to screen readers alone at 800px and below', async () => {
      await renderBar([A])
      for (const name of ['New folder', 'Upload', 'New note', ...SELECTION_COMMANDS]) {
        const label = within(button(name)).getByText(name)
        expect(label).toHaveClass('max-[800px]:sr-only')
      }
    })

    it('each button carries its label in a tooltip', async () => {
      await renderBar([A])
      for (const name of ['Upload', 'Delete']) {
        act(() => button(name).focus())
        expect(await screen.findByRole('tooltip')).toHaveTextContent(name)
        act(() => button(name).blur())
        await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument())
      }
    })

    it('the icons are drawn at 16px and hidden from screen readers', async () => {
      await renderBar([A])
      for (const name of ['New folder', 'Upload', 'New note', ...SELECTION_COMMANDS]) {
        const icon = button(name).querySelector('svg')
        expect(icon).toHaveAttribute('aria-hidden', 'true')
      }
    })
  })

  describe('the look', () => {
    it('is a 44px band that scrolls sideways rather than wrapping', async () => {
      const { container } = await renderBar()
      expect(container.firstElementChild).toHaveClass('flex', 'h-11', 'items-center', 'gap-0.5', 'overflow-x-auto', 'border-b', 'px-2')
    })

    // A flex item that scrolls instead of wrapping is squeezed by an overflowing row: an icon-only
    // trigger (32px, no text to hold it open) would shrink to its 16px icon.
    it('no button shrinks when the row overflows: the More triggers and the pane toggle are buttons of the bar itself', async () => {
      for (const [selected, trigger] of [
        [[A], 'Document actions'],
        [[F1], 'Folder actions'],
        [[A, B], 'More actions for the selection'],
      ] as [ExplorerItem[], string][]) {
        const { container, unmount } = await renderBar(selected)
        const bar = container.firstElementChild as HTMLElement
        expect(bar).toHaveClass('[&>button]:shrink-0')
        for (const name of [trigger, 'Details pane', 'Delete']) expect(button(name).parentElement).toBe(bar)
        unmount()
      }
    })

    it('buttons are ghost, 32px, with a 10px inset and a 6px gap', async () => {
      await renderBar([A])
      for (const name of ['New folder', 'Upload', 'New note', 'Download', 'Share', 'Rename', 'Move', 'Delete']) {
        expect(button(name)).toHaveClass('h-8', 'gap-1.5', 'rounded-lg', 'px-2.5', 'text-sm', 'font-medium')
      }
    })

    it('Delete is the destructive one', async () => {
      await renderBar([A])
      expect(button('Delete')).toHaveClass('text-destructive', 'hover:bg-destructive/10')
      expect(button('Download')).not.toHaveClass('text-destructive')
    })

    it('a separator sets the create commands apart, and the rest of the bar is pushed to the end', async () => {
      const { container } = await renderBar()
      const bar = container.firstElementChild as HTMLElement
      const separator = bar.querySelector('.w-px')
      // shrink-0: in a row that scrolls, an empty flex item would be squeezed away.
      expect(separator).toHaveClass('mx-1.5', 'h-5', 'w-px', 'shrink-0', 'bg-border')
      expect(separator).toHaveAttribute('aria-hidden', 'true')
      // New folder, Upload, New note, the separator, then Download.
      const order = [...bar.children].map((el) => el.textContent)
      expect(order.indexOf('')).toBe(3)
      expect(screen.getByRole('group', { name: 'View' }).previousElementSibling).toHaveClass('flex-1')
    })
  })

  // QA #10: at 390px the bar ran off the card (it scrolled sideways, the view toggle cut off). On a
  // phone (≤640px) New folder and Upload stay as icons and the rest of the commands fold into "⋯".
  describe('on a phone', () => {
    const realMatchMedia = window.matchMedia
    beforeEach(() => {
      window.matchMedia = ((query: string) =>
        ({
          matches: query === '(max-width: 640px)',
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
          addListener: () => {},
          removeListener: () => {},
        }) as unknown as MediaQueryList) as typeof window.matchMedia
    })
    afterEach(() => {
      window.matchMedia = realMatchMedia
    })

    it('keeps New folder and Upload, folds the other commands into More commands, and keeps the view and the pane', async () => {
      await renderBar([A])
      expect(names()).toEqual(['New folder', 'Upload', 'More commands', 'Document actions', 'Details', 'Tiles', 'Details pane'])
    })

    it('lists the folded commands in the bar\'s order, each on or off as the bar would draw it', async () => {
      const { user } = await renderBar([A, B])
      await user.click(button('More commands'))
      const menu = await screen.findByRole('menu')
      const items = within(menu).getAllByRole('menuitem')
      expect(items.map((i) => i.textContent)).toEqual(['New note', 'Download', 'Share', 'Rename', 'Move', 'Delete'])
      // Several files: Share and Rename are off, as in the bar.
      expect(within(menu).getByRole('menuitem', { name: 'Share' })).toHaveAttribute('aria-disabled', 'true')
      expect(within(menu).getByRole('menuitem', { name: 'Rename' })).toHaveAttribute('aria-disabled', 'true')
      expect(within(menu).getByRole('menuitem', { name: 'Move' })).not.toHaveAttribute('aria-disabled')
    })

    it('runs a folded command through the actions, once the menu has closed', async () => {
      const { value, user } = await renderBar([A])
      await user.click(button('More commands'))
      await user.click(await screen.findByRole('menuitem', { name: 'Rename' }))
      await waitFor(() => expect(value.actions.run).toHaveBeenCalledWith('rename'))
      expect(value.actions.run).toHaveBeenCalledTimes(1)
    })

    it('the pane toggle follows the pane it is given (the explorer\'s sheet), not the stored preference', async () => {
      const toggle = vi.fn()
      const { value, user } = await renderWithExplorer(<CommandBar pane={{ open: false, toggle }} />, {
        value: selecting([], { view: { paneOpen: true } }),
      })
      expect(button('Details pane')).toHaveAttribute('aria-pressed', 'false')
      await user.click(button('Details pane'))
      expect(toggle).toHaveBeenCalledTimes(1)
      expect(value.view.setPaneOpen).not.toHaveBeenCalled()
    })
  })

  describe('the More menu', () => {
    it('is not there when nothing is selected', async () => {
      await renderBar()
      expect(screen.queryByRole('button', { name: 'Document actions' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Folder actions' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'More actions for the selection' })).not.toBeInTheDocument()
    })

    it('comes after Delete', async () => {
      await renderBar([A])
      const all = names()
      expect(all.indexOf('Document actions')).toBe(all.indexOf('Delete') + 1)
    })

    describe('for one file', () => {
      it('is the document menu, without what the bar already has, and with Quick look', async () => {
        const { user } = await renderBar([A])
        await user.click(button('Document actions'))
        const menu = await screen.findByRole('menu')
        for (const name of ['Quick look', 'Copy to folder…', 'Protect & share…', 'Add to task…', 'Manage access…']) {
          expect(within(menu).getByRole('menuitem', { name })).toBeInTheDocument()
        }
        for (const name of ['Rename', 'Move to folder…', 'Download', 'Share…', 'Delete', 'Open']) {
          expect(within(menu).queryByRole('menuitem', { name })).not.toBeInTheDocument()
        }
      })

      it('Quick look runs the command, once the menu has handed focus back', async () => {
        const { value, user } = await renderBar([A])
        await user.click(button('Document actions'))
        await user.click(await screen.findByRole('menuitem', { name: 'Quick look' }))
        await waitFor(() => expect(value.actions.run).toHaveBeenCalledWith('quickLook'))
        expect(value.actions.run).toHaveBeenCalledTimes(1)
        expect(button('Document actions')).toHaveFocus()
      })

      it('is for the selected file: the menu is the one of its document', async () => {
        await renderBar([B])
        expect(button('Document actions')).toHaveAttribute('data-testid', 'document-actions-trigger-b')
      })
    })

    describe('for one folder', () => {
      it('is the folder menu for a manager: Manage access and the visibility switch, no Open, Rename or Delete', async () => {
        const { user } = await renderBar([F1])
        await user.click(button('Folder actions'))
        const menu = await screen.findByRole('menu')
        expect(within(menu).getByRole('menuitem', { name: 'Manage access…' })).toBeInTheDocument()
        expect(within(menu).getByRole('menuitem', { name: 'Make private' })).toBeInTheDocument()
        for (const name of ['Open', 'Rename', 'Delete']) expect(within(menu).queryByRole('menuitem', { name })).not.toBeInTheDocument()
      })

      it('is not there for anyone else: there is nothing in it for them', async () => {
        await renderBar([F1], { manage: false })
        expect(screen.queryByRole('button', { name: 'Folder actions' })).not.toBeInTheDocument()
      })
    })

    describe('for several items', () => {
      it('is named for the selection and lists Add tags… and Export metadata', async () => {
        const { user } = await renderBar([A, B])
        await user.click(button('More actions for the selection'))
        const menu = await screen.findByRole('menu')
        expect(within(menu).getByRole('menuitem', { name: 'Add tags…' })).toBeEnabled()
        expect(within(menu).getByRole('menuitem', { name: 'Export metadata' })).toBeEnabled()
        expect(within(menu).getAllByRole('menuitem')).toHaveLength(2)
      })

      it('is the only More menu then: the document and folder menus are for one item', async () => {
        await renderBar([A, B])
        expect(screen.queryByRole('button', { name: 'Document actions' })).not.toBeInTheDocument()
        expect(screen.queryByRole('button', { name: 'Folder actions' })).not.toBeInTheDocument()
      })

      it('is also the menu of a file and a folder together', async () => {
        const { user } = await renderBar([A, F1])
        await user.click(button('More actions for the selection'))
        expect(await screen.findByRole('menuitem', { name: 'Add tags…' })).toBeEnabled()
      })

      it('Add tags… runs the command only once the menu has handed focus back to its button (the dialog opens from there)', async () => {
        const { value, user } = await renderBar([A, B])
        const more = button('More actions for the selection')
        // Where focus is when the command runs: a dialog opened from the vanishing menu item would give it back there.
        let focusAtRun: Element | null = null
        vi.mocked(value.actions.run).mockImplementation(() => {
          focusAtRun = document.activeElement
        })
        await user.click(more)
        await user.click(await screen.findByRole('menuitem', { name: 'Add tags…' }))
        await waitFor(() => expect(value.actions.run).toHaveBeenCalledWith('tag'))
        expect(value.actions.run).toHaveBeenCalledTimes(1)
        expect(focusAtRun).toBe(more)
      })

      it('Export metadata runs the command from the menu itself: it opens no dialog, so nothing waits', async () => {
        const { value, user } = await renderBar([A, B])
        const more = button('More actions for the selection')
        let focusAtRun: Element | null = null
        vi.mocked(value.actions.run).mockImplementation(() => {
          focusAtRun = document.activeElement
        })
        // From the keyboard, focus is on the item when it is chosen.
        act(() => more.focus())
        await user.keyboard('{Enter}')
        const item = await screen.findByRole('menuitem', { name: 'Add tags…' })
        await waitFor(() => expect(item.closest('[role="menu"]')).toContainElement(document.activeElement as HTMLElement))
        await user.keyboard('{ArrowDown}{ArrowDown}')
        expect(screen.getByRole('menuitem', { name: 'Export metadata' })).toHaveFocus()
        await user.keyboard('{Enter}')
        expect(value.actions.run).toHaveBeenCalledTimes(1)
        expect(value.actions.run).toHaveBeenCalledWith('export')
        expect(focusAtRun).not.toBe(more)
      })

      it('with folders only: both items stay in the menu, off, each saying why (a disabled item cannot be focused)', async () => {
        const { user } = await renderBar([F1, F2])
        await user.click(button('More actions for the selection'))
        const menu = await screen.findByRole('menu')
        for (const name of ['Add tags…', 'Export metadata']) {
          const item = within(menu).getByRole('menuitem', { name })
          expect(item).toHaveAttribute('aria-disabled', 'true')
          expect(item).toHaveAccessibleDescription('Files only')
        }
        // The reason is on the page, not only in a tooltip.
        expect(within(menu).getAllByText('Files only')).toHaveLength(2)
      })

      it('a disabled item runs nothing', async () => {
        const { value, user } = await renderBar([F1, F2])
        await user.click(button('More actions for the selection'))
        await user.click(await screen.findByRole('menuitem', { name: 'Add tags…' }))
        expect(value.actions.run).not.toHaveBeenCalled()
      })

      it('its items follow the matrix', async () => {
        for (const selected of [[A, B], [A, F1], [F1, F2]]) {
          const { user, unmount } = await renderBar(selected)
          await user.click(button('More actions for the selection'))
          const menu = await screen.findByRole('menu')
          for (const [name, cmd] of [['Add tags…', 'tag'], ['Export metadata', 'export']] as const) {
            const on = commandState(cmd, selected, { manage: true, hasRoot: true }).enabled
            expect(within(menu).getByRole('menuitem', { name }).hasAttribute('data-disabled')).toBe(!on)
          }
          unmount()
        }
      })
    })
  })

  describe('the view toggle', () => {
    it('offers Details and Tiles, Details first, and presses the current one', async () => {
      await renderBar([], { view: { mode: 'list' } })
      const group = screen.getByRole('group', { name: 'View' })
      expect(within(group).getAllByRole('button').map((b) => b.textContent)).toEqual(['Details', 'Tiles'])
      expect(button('Details')).toHaveAttribute('aria-pressed', 'true')
      expect(button('Tiles')).toHaveAttribute('aria-pressed', 'false')
    })

    it('Tiles sets the grid mode', async () => {
      const { value, user } = await renderBar([], { view: { mode: 'list' } })
      await user.click(button('Tiles'))
      expect(value.view.setMode).toHaveBeenCalledWith('grid')
    })

    it('Details sets the list mode, from Tiles', async () => {
      const { value, user } = await renderBar([], { view: { mode: 'grid' } })
      expect(button('Tiles')).toHaveAttribute('aria-pressed', 'true')
      await user.click(button('Details'))
      expect(value.view.setMode).toHaveBeenCalledWith('list')
    })

    it('is the small one, pushed to the end by the space before it', async () => {
      await renderBar()
      expect(screen.getByRole('group', { name: 'View' })).toHaveClass('h-8')
    })
  })

  describe('the pane toggle', () => {
    it('is pressed while the pane is open, and closes it', async () => {
      const { value, user } = await renderBar([], { view: { paneOpen: true } })
      const toggle = button('Details pane')
      expect(toggle).toHaveAttribute('aria-pressed', 'true')
      expect(toggle).toHaveClass('bg-accent')
      await user.click(toggle)
      expect(value.view.setPaneOpen).toHaveBeenCalledWith(false)
    })

    it('is not pressed while it is closed, and opens it', async () => {
      const { value, user } = await renderBar([], { view: { paneOpen: false } })
      const toggle = button('Details pane')
      expect(toggle).toHaveAttribute('aria-pressed', 'false')
      expect(toggle).not.toHaveClass('bg-accent')
      await user.click(toggle)
      expect(value.view.setPaneOpen).toHaveBeenCalledWith(true)
    })

    it('is a 32px ghost icon button set off from the view toggle, whose icon mirrors', async () => {
      await renderBar()
      const toggle = button('Details pane')
      expect(toggle).toHaveClass('h-8', 'w-8', 'ms-1')
      expect(toggle.querySelector('svg')).toHaveClass('rtl:-scale-x-100')
      expect(toggle.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    })

    it('stays on whatever is selected or loading', async () => {
      await renderBar([], { data: { workspace: undefined } })
      expect(button('Details pane')).toBeEnabled()
    })
  })

  describe('in Arabic', () => {
    it('names every button in Arabic, in the same order', async () => {
      await renderBar([A], {}, { lang: 'ar' })
      expect(names()).toEqual([
        'مجلد جديد', 'رفع', 'ملاحظة جديدة', 'تنزيل', 'مشاركة', 'إعادة تسمية', 'نقل', 'حذف', 'إجراءات المستند', 'التفاصيل', 'بلاطات', 'لوحة التفاصيل',
      ])
    })

    it('names the menus of a selection in Arabic', async () => {
      const { user } = await renderBar([A, B], {}, { lang: 'ar' })
      await user.click(screen.getByRole('button', { name: 'المزيد من الإجراءات للتحديد' }))
      expect(await screen.findByRole('menuitem', { name: 'إضافة وسوم…' })).toBeInTheDocument()
      expect(screen.getByRole('menuitem', { name: 'تصدير البيانات الوصفية' })).toBeInTheDocument()
    })

    it('says why a menu item is off, in Arabic', async () => {
      const { user } = await renderBar([F1, F2], {}, { lang: 'ar' })
      await user.click(screen.getByRole('button', { name: 'المزيد من الإجراءات للتحديد' }))
      expect(await screen.findAllByText('للملفات فقط')).toHaveLength(2)
    })
  })

  it('has no accessibility violations', async () => {
    // Nothing selected, one file (the document menu), several items (the selection menu), no root folder (the hint).
    const cases: [ExplorerItem[], DeepPartial<ExplorerContextValue>][] = [
      [[], {}],
      [[A], {}],
      [[A, F1], {}],
      [[], { data: { cwdId: null, rootFolder: undefined } }],
      [[], { view: { paneOpen: false, mode: 'grid' } }],
    ]
    for (const [selected, over] of cases) {
      await axeInModes((mode) => renderBar(selected, over, { mode }))
    }
    const { container } = await renderBar([A, B], {}, { lang: 'ar' })
    await expectNoAxeViolations(container)
  })
})

// ── with the real provider ──

const D1: Document = makeDoc({ id: 'd1', title: 'plan.pdf' })
const D2: Document = makeDoc({ id: 'd2', title: 'notes.pdf' })
const ROOT: Folder = makeFolder({ id: 'root', name: 'Root', parent_folder_id: undefined, path: '/', document_count: 2 })

let ex: ExplorerContextValue
/** The bar under the real provider; keeps the last context value for the test to drive the selection with. */
function Probe() {
  const value = useExplorer()
  useLayoutEffect(() => {
    ex = value
  })
  return <CommandBar />
}

describe('CommandBar under the real provider', () => {
  beforeEach(() => {
    ex = undefined as never
    for (const fn of [...Object.values(documentsApi), ...Object.values(workspacesApi), uploader.uploadFiles, uploader.useUpload]) fn.mockReset()
    for (const fn of [...Object.values(notify), ...Object.values(toast)]) fn.mockReset()
    documentsApi.getDocuments.mockResolvedValue({ documents: [D1, D2], pagination: { next_page_token: '' } })
    workspacesApi.getWorkspace.mockResolvedValue({ id: 'ws-1', name: 'Acme', document_count: 2, member_count: 1, created_at: '2026-01-01T00:00:00Z' })
    workspacesApi.getFolders.mockImplementation(async (_ws: string, parentId?: string) => (parentId ? [] : [ROOT]))
    workspacesApi.getFolder.mockImplementation(async () => ROOT)
    uploader.useUpload.mockReturnValue({ uploadFiles: uploader.uploadFiles })
    useAuthStore.setState({ user: { id: 'u-1', role: 'owner' } as never })
    useUIStore.setState({ browserViewMode: 'list', explorerPaneOpen: true, explorerSort: { sort: 'name', dir: 'asc' } })
  })

  afterEach(() => {
    useAuthStore.setState({ user: null })
  })

  async function mount() {
    const view = await renderExplorerPage(<Probe />)
    await waitFor(() => expect(ex?.data.isLoading).toBe(false))
    return view
  }

  it('Add tags… opens its dialog from the menu, and Escape gives focus back to the menu\'s button (PF-9)', async () => {
    const { user } = await mount()
    act(() => ex.selection.selectAll())
    const more = await screen.findByRole('button', { name: 'More actions for the selection' })
    await user.click(more)
    await user.click(await screen.findByRole('menuitem', { name: 'Add tags…' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(more).toHaveFocus())
  })

  it('Add tags… with a file under legal hold answers with the rule, and opens no dialog (the hold refuses the write)', async () => {
    documentsApi.getDocuments.mockResolvedValue({
      documents: [D1, { ...D2, lifecycle_state: 'LIFECYCLE_STATE_LEGAL_HOLD' }],
      pagination: { next_page_token: '' },
    })
    const { user } = await mount()
    act(() => ex.selection.selectAll())
    await user.click(await screen.findByRole('button', { name: 'More actions for the selection' }))
    // Still on (a rule block keeps the item enabled, as it does for Move and Delete)...
    const item = await screen.findByRole('menuitem', { name: 'Add tags…' })
    expect(item).not.toHaveAttribute('aria-disabled', 'true')
    await user.click(item)

    // ...and pressing it says why instead of opening the tag dialog.
    await waitFor(() => expect(notify.info).toHaveBeenCalledWith('1 selected item is under legal hold'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('the buttons act on the selection: Delete opens its confirmation for the selected files', async () => {
    const { user } = await mount()
    expect(button('Delete')).toBeDisabled()
    act(() => ex.selection.selectOnly(ex.data.items[0].key))
    await user.click(button('Delete'))
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
  })

  it('Upload opens the file picker', async () => {
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {})
    const { user } = await mount()
    await user.click(button('Upload'))
    expect(click).toHaveBeenCalledTimes(1)
  })

  it('the hint that Upload points at is the provider\'s, and says why while there is no root folder', async () => {
    workspacesApi.getFolders.mockResolvedValue([])
    await renderExplorerPage(<Probe />)
    await waitFor(() => expect(ex?.data.isFoldersLoading).toBe(false))
    expect(button('Upload')).toBeDisabled()
    expect(button('Upload')).toHaveAccessibleDescription('Still loading this workspace’s folders.')
    expect(document.querySelectorAll('#new-note-hint')).toHaveLength(1)
  })
})
