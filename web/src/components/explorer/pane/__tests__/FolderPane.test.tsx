import { act, screen, waitFor, within } from '@testing-library/react'
import i18n from 'i18next'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { toFolderItem } from '@/components/explorer/explorerItem'
import { formatFileSize as formatBytes } from '@/lib/formatters'
import type { Folder } from '@/types/api'

import { axeInModes, makeFolder, renderWithExplorer, type DeepPartial } from '../../__tests__/harness'
import type { ExplorerContextValue } from '../../ExplorerProvider'
import { FolderPane } from '../FolderPane'

// The folder pane reads the explorer context, the audit log through `getAuditLog` and the
// visibility switch through `setFolderVisibility` (both mocked here). The BB-303 capability is off
// in the catalogue; a test turns it on. `can` and `Capable` are replaced together: `Capable` calls
// the module's own `can`, which a spy on the export alone does not reach.

const admin = vi.hoisted(() => ({ getAuditLog: vi.fn() }))
vi.mock('@/api/admin', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/admin')>()), ...admin }))

const workspacesApi = vi.hoisted(() => ({ setFolderVisibility: vi.fn() }))
vi.mock('@/api/workspaces', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/workspaces')>()), ...workspacesApi }))

const notifyMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }))
vi.mock('@/lib/notify', () => ({ notify: notifyMock }))

// Every toast the real hook raises (its default error toast) is counted here.
const sonner = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() } }))
vi.mock('sonner', () => sonner)

const capability = vi.hoisted(() => ({ folderSize: false }))
vi.mock('@/lib/capabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/capabilities')>()
  const can = (cap: Parameters<typeof actual.can>[0]) => (cap === 'files.folderSize' ? capability.folderSize : actual.can(cap))
  return {
    ...actual,
    can,
    Capable: (p: { cap: Parameters<typeof actual.can>[0]; children: React.ReactNode; fallback?: React.ReactNode }) =>
      can(p.cap) ? p.children : (p.fallback ?? null),
  }
})

beforeEach(() => {
  admin.getAuditLog.mockResolvedValue({ events: [] })
  workspacesApi.setFolderVisibility.mockResolvedValue(undefined)
})

afterEach(() => {
  capability.folderSize = false
  vi.clearAllMocks()
})

/** A size as the DOM reads it for a matcher: the formatter glues its number to the unit with a no-break space. */
const formatFileSize = (bytes: number) => formatBytes(bytes).replace(/\u00A0/g, ' ')

/** A folder as the wire sends it: the counts are JSON strings. */
const wire = (over: Partial<Record<keyof Folder, unknown>> = {}) =>
  makeFolder({ id: 'f1', name: 'Contracts', document_count: '4' as unknown as number, child_folder_count: '2' as unknown as number, ...over } as Partial<Folder>)

const FOLDER = wire()

/** The request config the pane sends: the hook's toast is the one message for a failure. */
const SILENT = { suppressErrorToast: true }

async function renderPane(
  props: { folder: Folder | null; isCwd?: boolean } = { folder: FOLDER },
  value: DeepPartial<ExplorerContextValue> = {},
  opts: Parameters<typeof renderWithExplorer>[1] = {},
) {
  return renderWithExplorer(<FolderPane folder={props.folder} isCwd={props.isCwd ?? false} />, { value, ...opts })
}

const row = (label: string) => {
  const term = screen.getByText(label, { selector: 'dt' })
  return within(term.parentElement as HTMLElement)
}

describe('FolderPane', () => {
  describe('a folder', () => {
    it('names the folder and counts its documents and subfolders from the wire strings', async () => {
      await renderPane()
      expect(screen.getByRole('heading', { level: 2, name: 'Contracts' })).toBeInTheDocument()
      expect(screen.getByText('6 items')).toBeInTheDocument()
      expect(row('Contains').getByText('4 files, 2 folders')).toBeInTheDocument()
    })

    it('reads the subfolder count from the legacy key when the new one is absent', async () => {
      await renderPane({ folder: wire({ child_folder_count: undefined, children_count: '3' }) })
      expect(screen.getByText('7 items')).toBeInTheDocument()
      expect(row('Contains').getByText('4 files, 3 folders')).toBeInTheDocument()
    })

    it('says "1 file, 1 folder" in the singular', async () => {
      await renderPane({ folder: wire({ document_count: '1', child_folder_count: '1' }) })
      expect(row('Contains').getByText('1 file, 1 folder')).toBeInTheDocument()
    })

    it('shows the folder\'s modified date', async () => {
      await renderPane({ folder: wire({ updated_at: '2026-03-04T10:00:00Z' }) })
      expect(row('Modified').getByText('Mar 4, 2026')).toBeInTheDocument()
    })

    it('opens the folder from "Open folder"', async () => {
      const { value, user } = await renderPane()
      await user.click(screen.getByRole('button', { name: 'Open folder' }))
      expect(value.openItem).toHaveBeenCalledTimes(1)
      expect(value.openItem).toHaveBeenCalledWith(toFolderItem(FOLDER))
    })

    it('draws "Open folder" 32px high with the canvas\'s padding', async () => {
      await renderPane()
      expect(screen.getByRole('button', { name: 'Open folder' })).toHaveClass('h-8', 'px-3')
    })

    it('has no hint box when the folder is not the open one', async () => {
      await renderPane()
      expect(screen.queryByText(/Select a file to see its preview/)).not.toBeInTheDocument()
    })
  })

  describe('the open folder', () => {
    it('has no "Open folder" button and says what to do next in a hint box', async () => {
      await renderPane({ folder: FOLDER, isCwd: true })
      expect(screen.queryByRole('button', { name: 'Open folder' })).not.toBeInTheDocument()
      const hint = screen.getByText('Select a file to see its preview, description, tags and version history.')
      expect(hint).toHaveClass('border-dashed')
    })
  })

  describe('the workspace root', () => {
    const root = (over: DeepPartial<ExplorerContextValue> = {}) =>
      renderPane({ folder: null, isCwd: true }, { ...over, data: { totalCount: 9, folders: [makeFolder({ id: 'a' }), makeFolder({ id: 'b' })], ...over.data } })

    it('is titled by the workspace, counts everything the view lists and sits in "Workspaces"', async () => {
      await root()
      expect(screen.getByRole('heading', { level: 2, name: 'Workspace' })).toBeInTheDocument()
      expect(screen.getByText('9 items')).toBeInTheDocument()
      expect(row('Location').getByText('Workspaces')).toBeInTheDocument()
    })

    it('counts the root folder\'s files and the folders the view shows', async () => {
      await root({ data: { rootFolder: makeFolder({ id: 'root', document_count: '7' as unknown as number }) } })
      expect(row('Contains').getByText('7 files, 2 folders')).toBeInTheDocument()
    })

    it('has no "Open folder" button, no visibility switch and no activity, and asks the audit log nothing', async () => {
      await root()
      expect(screen.queryByRole('button', { name: 'Open folder' })).not.toBeInTheDocument()
      expect(screen.queryByRole('switch')).not.toBeInTheDocument()
      expect(screen.queryByText('Recent activity')).not.toBeInTheDocument()
      expect(admin.getAuditLog).not.toHaveBeenCalled()
      expect(screen.getByText(/Select a file to see its preview/)).toBeInTheDocument()
    })
  })

  describe('location', () => {
    it('is the workspace for a folder at the top, each name in its own <bdi>', async () => {
      await renderPane()
      const value = screen.getByText('Workspace').closest('dd') as HTMLElement
      expect(value).toHaveTextContent('Workspace')
      expect(value.querySelectorAll('bdi')).toHaveLength(1)
    })

    it('is the workspace, the open folder\'s ancestors and the open folder, for a folder selected inside it', async () => {
      await renderPane(
        { folder: FOLDER },
        {
          data: {
            ancestors: [makeFolder({ id: 'a1', name: 'Legal' })],
            folder: makeFolder({ id: 'f-open', name: 'Vendors' }),
          },
        },
      )
      const value = screen.getByText('Legal').closest('dd') as HTMLElement
      expect(value).toHaveTextContent('Workspace › Legal › Vendors')
      expect([...value.querySelectorAll('bdi')].map((b) => b.textContent)).toEqual(['Workspace', 'Legal', 'Vendors'])
    })

    it('is the open folder\'s parents alone for the open folder itself', async () => {
      await renderPane(
        { folder: makeFolder({ id: 'f-open', name: 'Vendors' }), isCwd: true },
        { data: { ancestors: [makeFolder({ id: 'a1', name: 'Legal' })], folder: makeFolder({ id: 'f-open', name: 'Vendors' }) } },
      )
      expect((screen.getByText('Legal').closest('dd') as HTMLElement)).toHaveTextContent('Workspace › Legal')
      expect((screen.getByText('Legal').closest('dd') as HTMLElement)).not.toHaveTextContent('Vendors')
    })

    it('is a dash while the open folder\'s ancestors are still being found, not a path that is too short', async () => {
      await renderPane({ folder: FOLDER }, { data: { isAncestorsLoading: true, ancestors: [] } })
      const value = row('Location').getByText('—').closest('dd') as HTMLElement
      expect(value).toHaveTextContent(/^—$/)
      expect(value.querySelectorAll('bdi')).toHaveLength(0)
    })

    it('is the path once they are found', async () => {
      await renderPane({ folder: FOLDER }, { data: { isAncestorsLoading: false, ancestors: [makeFolder({ id: 'a1', name: 'Legal' })] } })
      expect(row('Location').getByText('Legal')).toBeInTheDocument()
    })

    it('isolates a name in the other script so it cannot reorder the path', async () => {
      await renderPane({ folder: FOLDER }, { data: { ancestors: [makeFolder({ id: 'a1', name: 'العقود' })] } })
      const value = screen.getByText('العقود').closest('dd') as HTMLElement
      expect(screen.getByText('العقود').tagName).toBe('BDI')
      expect(value).toHaveTextContent('Workspace › العقود')
    })
  })

  describe('"Shared with workspace"', () => {
    it('is a switch named for managers, on for a shared folder, and turns it private', async () => {
      const { user } = await renderPane({ folder: wire({ visibility: 'shared' }) }, { manage: true })
      const toggle = screen.getByRole('switch', { name: 'Shared with workspace' })
      expect(toggle).toBeChecked()
      await user.click(toggle)
      expect(workspacesApi.setFolderVisibility).toHaveBeenCalledWith('f1', 'private', SILENT)
      await waitFor(() => expect(notifyMock.success).toHaveBeenCalledWith('Folder is now private'))
    })

    it('is on for a folder that does not say (the client reads a missing visibility as shared)', async () => {
      await renderPane({ folder: wire() }, { manage: true })
      expect(screen.getByRole('switch', { name: 'Shared with workspace' })).toBeChecked()
    })

    it('is off for a private folder and turns it shared', async () => {
      const { user } = await renderPane({ folder: wire({ visibility: 'private' }) }, { manage: true })
      const toggle = screen.getByRole('switch', { name: 'Shared with workspace' })
      expect(toggle).not.toBeChecked()
      await user.click(toggle)
      expect(workspacesApi.setFolderVisibility).toHaveBeenCalledWith('f1', 'shared', SILENT)
      await waitFor(() => expect(notifyMock.success).toHaveBeenCalledWith('Folder is now shared'))
    })

    it('is not there for a member', async () => {
      await renderPane({ folder: wire({ visibility: 'shared' }) }, { manage: false })
      expect(screen.queryByRole('switch')).not.toBeInTheDocument()
      expect(screen.queryByText('Shared with workspace')).not.toBeInTheDocument()
    })

    it('raises exactly one toast, the server\'s reason, when the change fails, and confirms nothing', async () => {
      workspacesApi.setFolderVisibility.mockRejectedValue({ response: { status: 403, data: { message: 'Folder is locked' } } })
      const { user } = await renderPane({ folder: wire({ visibility: 'shared' }) }, { manage: true })
      await user.click(screen.getByRole('switch', { name: 'Shared with workspace' }))
      await waitFor(() => expect(sonner.toast.error).toHaveBeenCalled())
      await new Promise((r) => setTimeout(r, 50))
      expect(sonner.toast.error).toHaveBeenCalledTimes(1)
      expect(sonner.toast.error).toHaveBeenCalledWith('Folder is locked')
      expect(notifyMock.success).not.toHaveBeenCalled()
      // ...and the switch is still where the server holds the folder.
      expect(screen.getByRole('switch', { name: 'Shared with workspace' })).toBeChecked()
    })

    describe('while a change is on its way', () => {
      /** A server that answers when the test says so. */
      const slow = () => {
        let answer!: () => void
        workspacesApi.setFolderVisibility.mockImplementation(() => new Promise<void>((resolve) => (answer = () => resolve())))
        return () => act(async () => answer())
      }

      it('ignores a second toggle, and keeps focus on the switch (aria-disabled, not disabled)', async () => {
        const answer = slow()
        const { user } = await renderPane({ folder: wire({ visibility: 'shared' }) }, { manage: true })
        const toggle = screen.getByRole('switch', { name: 'Shared with workspace' })
        await user.click(toggle)
        await waitFor(() => expect(toggle).toHaveAttribute('aria-disabled', 'true'))
        expect(toggle).not.toBeDisabled()
        expect(toggle).toHaveFocus()

        await user.click(toggle)
        await user.keyboard(' ')
        expect(workspacesApi.setFolderVisibility).toHaveBeenCalledTimes(1)

        await answer()
        await waitFor(() => expect(toggle).toHaveAttribute('aria-disabled', 'false'))
        expect(toggle).toHaveFocus()
      })

      it('still confirms when the pane has been replaced by the time the server answers', async () => {
        const answer = slow()
        const { user, unmount } = await renderPane({ folder: wire({ visibility: 'shared' }) }, { manage: true })
        await user.click(screen.getByRole('switch', { name: 'Shared with workspace' }))
        await waitFor(() => expect(workspacesApi.setFolderVisibility).toHaveBeenCalledTimes(1))
        unmount()
        await answer()
        await waitFor(() => expect(notifyMock.success).toHaveBeenCalledWith('Folder is now private'))
      })
    })

    it('follows the folder it is given, and a toggle then changes that folder', async () => {
      let pick!: (f: Folder) => void
      function Swap() {
        const [folder, setFolder] = useState<Folder>(wire({ id: 'f1', visibility: 'shared' }))
        pick = setFolder
        return <FolderPane folder={folder} isCwd={false} />
      }
      const { user } = await renderWithExplorer(<Swap />, { value: { manage: true } })
      expect(screen.getByRole('switch', { name: 'Shared with workspace' })).toBeChecked()

      act(() => pick(wire({ id: 'f2', name: 'Drafts', visibility: 'private' })))
      expect(screen.getByRole('heading', { level: 2, name: 'Drafts' })).toBeInTheDocument()
      const toggle = screen.getByRole('switch', { name: 'Shared with workspace' })
      expect(toggle).not.toBeChecked()
      await user.click(toggle)
      expect(workspacesApi.setFolderVisibility).toHaveBeenCalledWith('f2', 'shared', SILENT)
    })
  })

  describe('recent activity', () => {
    it('shows the folder\'s events from the audit log for an owner, in words, and asks with the client\'s toast off', async () => {
      admin.getAuditLog.mockResolvedValue({
        events: [{ id: 'e1', action: 'dms.folder.visibility_changed.v1', actor_name: 'Ada', created_at: '2026-01-02T00:00:00Z' }],
      })
      await renderPane({ folder: FOLDER }, { manage: true })
      expect(await screen.findByText('Folder visibility changed')).toBeInTheDocument()
      expect(screen.getByRole('heading', { level: 3, name: 'Recent activity' })).toBeInTheDocument()
      expect(screen.getByText('Ada').tagName).toBe('BDI')
      expect(admin.getAuditLog).toHaveBeenCalledTimes(1)
      // The pane drops a failed read itself, so the request opts out of the client's own toast.
      expect(admin.getAuditLog).toHaveBeenCalledWith({ resource_type: 'folder', resource_id: 'f1', page_size: '5' }, { suppressErrorToast: true })
    })

    it('says an event type from the catalogue in its sentence, never as the topic', async () => {
      admin.getAuditLog.mockResolvedValue({
        events: [
          { id: 'e1', action: 'dms.folder.created.v1', created_at: '2026-01-02T00:00:00Z' },
          { id: 'e2', action: 'dms.workflow.step_completed.v1', created_at: '2026-01-02T00:00:00Z' },
        ],
      })
      await renderPane({ folder: FOLDER }, { manage: true })
      expect(await screen.findByText('Folder created')).toBeInTheDocument()
      // A topic the catalogue has no sentence for is still words.
      expect(screen.getByText('Workflow step completed')).toBeInTheDocument()
      expect(screen.queryByText(/dms\./)).not.toBeInTheDocument()
    })

    it('reads a bare "folder.visibility_changed" (an older emitter) as the same event', async () => {
      admin.getAuditLog.mockResolvedValue({
        events: [{ id: 'e1', action: 'folder.visibility_changed', created_at: '2026-01-02T00:00:00Z' }],
      })
      await renderPane({ folder: FOLDER }, { manage: true })
      expect(await screen.findByText('Folder visibility changed')).toBeInTheDocument()
    })

    it.each([
      ['folder_created', 'Folder created'],
      ['dms.folder_created.v1', 'Folder created'],
      ['dms.folder.created', 'Folder created'],
      ['folder.created.v2', 'Folder created'],
      ['dms.folder.visibility_changed', 'Folder visibility changed'],
    ])('reads the event type %j, however much of its topic form it keeps, as «%s»', async (action, label) => {
      admin.getAuditLog.mockResolvedValue({ events: [{ id: 'e1', action, created_at: '2026-01-02T00:00:00Z' }] })
      await renderPane({ folder: FOLDER }, { manage: true })
      expect(await screen.findByText(label)).toBeInTheDocument()
    })

    it('leaves an action that is already a sentence as it is', async () => {
      admin.getAuditLog.mockResolvedValue({ events: [{ id: 'e1', action: 'Moved to Trash', created_at: '2026-01-02T00:00:00Z' }] })
      await renderPane({ folder: FOLDER }, { manage: true })
      expect(await screen.findByText('Moved to Trash')).toBeInTheDocument()
    })

    it('says the event in Arabic in the app\'s language', async () => {
      admin.getAuditLog.mockResolvedValue({ events: [{ id: 'e1', action: 'dms.folder.created.v1', created_at: '2026-01-02T00:00:00Z' }] })
      await renderPane({ folder: FOLDER }, { manage: true }, { lang: 'ar' })
      expect(await screen.findByText('تم إنشاء المجلد')).toBeInTheDocument()
    })

    it('shows the first five events and no more', async () => {
      admin.getAuditLog.mockResolvedValue({
        events: Array.from({ length: 7 }, (_, i) => ({ id: `e${i}`, action: `dms.folder.event_${i}.v1`, created_at: '2026-01-02T00:00:00Z' })),
      })
      await renderPane({ folder: FOLDER }, { manage: true })
      expect(await screen.findByText('Folder event 4')).toBeInTheDocument()
      expect(screen.queryByText('Folder event 5')).not.toBeInTheDocument()
    })

    it('says there is none when the log is empty', async () => {
      await renderPane({ folder: FOLDER }, { manage: true })
      expect(await screen.findByText('No recent activity')).toBeInTheDocument()
    })

    it('shows nothing, not an error, when the log cannot be read', async () => {
      admin.getAuditLog.mockRejectedValue(new Error('forbidden'))
      await renderPane({ folder: FOLDER }, { manage: true })
      await waitFor(() => expect(admin.getAuditLog).toHaveBeenCalled())
      await waitFor(() => expect(screen.queryByText('Recent activity')).not.toBeInTheDocument())
    })

    it('is hidden entirely for a member, who makes no request', async () => {
      await renderPane({ folder: FOLDER }, { manage: false })
      expect(screen.queryByText('Recent activity')).not.toBeInTheDocument()
      expect(admin.getAuditLog).not.toHaveBeenCalled()
    })
  })

  describe('size (BB-303)', () => {
    const SIZED = () => wire({ total_size_bytes: '3072', descendant_document_count: '40', descendant_folder_count: '9' })

    it('is not shown while the capability is off, though the folder carries one', async () => {
      await renderPane({ folder: SIZED() })
      expect(screen.getByText('6 items')).toBeInTheDocument()
      expect(screen.queryByText(/3\.0/)).not.toBeInTheDocument()
      expect(screen.queryByText('Size', { selector: 'dt' })).not.toBeInTheDocument()
      // ...and Contains counts the folder's children, not everything below it.
      expect(row('Contains').getByText('4 files, 2 folders')).toBeInTheDocument()
    })

    it('adds the size to the meta line and a Size row once the capability is on', async () => {
      capability.folderSize = true
      await renderPane({ folder: SIZED() })
      expect(screen.getByText(`6 items · ${formatFileSize(3072)}`)).toBeInTheDocument()
      expect(row('Size').getByText(formatFileSize(3072))).toBeInTheDocument()
    })

    it('counts everything below the folder in Contains once the capability is on', async () => {
      capability.folderSize = true
      await renderPane({ folder: SIZED() })
      expect(row('Contains').getByText('40 files, 9 folders')).toBeInTheDocument()
    })

    it('falls back to the children when the server has not sent descendants', async () => {
      capability.folderSize = true
      await renderPane({ folder: wire({ total_size_bytes: '0' }) })
      expect(row('Contains').getByText('4 files, 2 folders')).toBeInTheDocument()
    })

    // A zero is not a size to state (SP3 visual check 3, the same misleading "0 B" as the status bar's): it
    // is either a folder with nothing in it or a total the server did not work out, and a folder of four
    // files that read "6 items · 0 B" contradicted itself. Only a size above zero is shown, in the meta
    // line and in the Size row; the count stays. Behind BB-303 nothing is shown at all (the test above).
    describe('a zero size', () => {
      const FOLDERS_ONLY = () =>
        wire({ document_count: '0', child_folder_count: '3', descendant_document_count: '0', descendant_folder_count: '3', total_size_bytes: '0' })

      it('is not stated for a folder that holds folders only: the item count alone', async () => {
        capability.folderSize = true
        await renderPane({ folder: FOLDERS_ONLY() })
        expect(screen.getByText('3 items')).toBeInTheDocument()
        expect(screen.queryByText(/ B\b/)).not.toBeInTheDocument()
        expect(screen.queryByText('Size', { selector: 'dt' })).not.toBeInTheDocument()
      })

      it('is not stated for an empty folder either', async () => {
        capability.folderSize = true
        await renderPane({ folder: wire({ document_count: '0', child_folder_count: '0', total_size_bytes: '0' }) })
        expect(screen.getByText('0 items')).toBeInTheDocument()
        expect(screen.queryByText('Size', { selector: 'dt' })).not.toBeInTheDocument()
      })

      it('is not stated beside files the server has not sized: four files do not weigh nothing', async () => {
        capability.folderSize = true
        await renderPane({ folder: wire({ total_size_bytes: '0' }) })
        expect(screen.getByText('6 items')).toBeInTheDocument()
        expect(screen.queryByText('Size', { selector: 'dt' })).not.toBeInTheDocument()
      })

      it('is not stated for the workspace root either', async () => {
        capability.folderSize = true
        await renderPane(
          { folder: null, isCwd: true },
          { data: { totalCount: 3, workspace: { id: 'ws-1', name: 'Workspace', document_count: 0, member_count: 1, created_at: '2026-01-01T09:00:00Z', total_size_bytes: '0' } } },
        )
        expect(screen.getByText('3 items')).toBeInTheDocument()
        expect(screen.queryByText('Size', { selector: 'dt' })).not.toBeInTheDocument()
      })
    })

    describe('a size above zero', () => {
      it('still shows for a folder with files, in the meta line and the Size row', async () => {
        capability.folderSize = true
        await renderPane({ folder: wire({ total_size_bytes: '3072' }) })
        expect(screen.getByText(`6 items · ${formatFileSize(3072)}`)).toBeInTheDocument()
        expect(row('Size').getByText(formatFileSize(3072))).toBeInTheDocument()
      })

      it('still shows for a folder with no files of its own, whose size is its subfolders\'', async () => {
        capability.folderSize = true
        await renderPane({
          folder: wire({ document_count: '0', child_folder_count: '3', descendant_document_count: '12', descendant_folder_count: '5', total_size_bytes: '5120' }),
        })
        expect(screen.getByText(`3 items · ${formatFileSize(5120)}`)).toBeInTheDocument()
        expect(row('Size').getByText(formatFileSize(5120))).toBeInTheDocument()
        expect(row('Contains').getByText('12 files, 5 folders')).toBeInTheDocument()
      })
    })

    it('has no size to show when the capability is on but the server sent none', async () => {
      capability.folderSize = true
      await renderPane({ folder: wire() })
      expect(screen.getByText('6 items')).toBeInTheDocument()
      expect(screen.queryByText('Size', { selector: 'dt' })).not.toBeInTheDocument()
    })

    it('sizes the workspace root from the workspace\'s total', async () => {
      capability.folderSize = true
      await renderPane(
        { folder: null, isCwd: true },
        { data: { totalCount: 3, workspace: { id: 'ws-1', name: 'Workspace', document_count: 0, member_count: 1, created_at: '2026-01-01T09:00:00Z', total_size_bytes: '2048' } } },
      )
      expect(screen.getByText(`3 items · ${formatFileSize(2048)}`)).toBeInTheDocument()
    })
  })

  describe('in Arabic', () => {
    it('speaks the labels, the plural counts and the hint', async () => {
      await renderPane({ folder: wire({ document_count: '2', child_folder_count: '1' }), isCwd: true }, { manage: true }, { lang: 'ar' })
      expect(screen.getByText('3 عناصر')).toBeInTheDocument()
      const contains = screen.getByText('المحتويات', { selector: 'dt' }).parentElement as HTMLElement
      expect(within(contains).getByText('ملفان، مجلد واحد')).toBeInTheDocument()
      expect(screen.getByRole('switch', { name: 'مشترَك مع مساحة العمل' })).toBeInTheDocument()
      expect(screen.getByText('اختر ملفًا لعرض معاينته ووصفه ووسومه وسجل إصداراته.')).toBeInTheDocument()
    })

    it('calls the workspace root «مساحات العمل»', async () => {
      await renderPane({ folder: null, isCwd: true }, {}, { lang: 'ar' })
      expect(screen.getByText('مساحات العمل')).toBeInTheDocument()
    })

    it.each([
      [0, '0 ملف'],
      [1, 'ملف واحد'],
      [2, 'ملفان'],
      [3, '3 ملفات'],
      [11, '11 ملفًا'],
      [100, '100 ملف'],
    ])('names %i files «%s»', (count, expected) => {
      expect(i18n.t('explorer.pane.contains_files', { count, lng: 'ar' })).toBe(expected)
    })

    it.each([
      [0, '0 مجلد'],
      [1, 'مجلد واحد'],
      [2, 'مجلدان'],
      [3, '3 مجلدات'],
      [11, '11 مجلدًا'],
      [100, '100 مجلد'],
    ])('names %i folders «%s»', (count, expected) => {
      expect(i18n.t('explorer.pane.contains_folders', { count, lng: 'ar' })).toBe(expected)
    })
  })

  describe('accessibility', () => {
    it('has no axe violations for a manager\'s folder, in light, dark and RTL', async () => {
      admin.getAuditLog.mockResolvedValue({
        events: [{ id: 'e1', action: 'dms.folder.visibility_changed.v1', actor_name: 'Ada', created_at: '2026-01-02T00:00:00Z' }],
      })
      await axeInModes(async (mode) => {
        const view = await renderPane({ folder: FOLDER }, { manage: true }, { mode })
        await screen.findByText('Folder visibility changed')
        return view
      })
    })

    it('has no axe violations for the open folder at the root', async () => {
      await axeInModes(async (mode) => renderPane({ folder: null, isCwd: true }, {}, { mode }))
    })
  })
})
