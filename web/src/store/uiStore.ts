import { create } from 'zustand'
import { persist } from 'zustand/middleware'

import type { ExplorerSort, SortDir } from '@/components/explorer/explorerItem'
import type { WorkspaceSortKey } from '@/lib/workspaceSort'

/** The document viewer's preferences (SP4): the page zoom in percent, and whether the thumbnail
 *  rail and the inspector are open. Per user, not per document. */
export interface ViewerPrefs {
  zoom: number
  thumbs: boolean
  inspector: boolean
}

/** The fields of a patch that are set: `{ zoom: undefined }` must not wipe a saved zoom. */
function definedFields<T extends object>(patch: Partial<T>): Partial<T> {
  return Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) as Partial<T>
}

interface UIState {
  /** The rail collapsed or expanded: one stored choice, applied on every route. */
  sidebarCollapsed: boolean
  viewMode: 'grid' | 'table'
  // Per-surface grid/list preference: the workspaces index and the
  // in-workspace folder browser toggle independently of the documents
  // list's `viewMode` above.
  workspacesViewMode: 'grid' | 'list'
  /** The Workspaces page's sort order; persisted with the view mode. */
  workspacesSort: WorkspaceSortKey
  /** The Tasks page's layout: the grouped list or the three-lane board. Persisted. */
  tasksView: 'list' | 'board'
  /** The workspace files page's layout: Details (`list`) or Tiles (`grid`). Persisted. */
  browserViewMode: 'grid' | 'list'
  /** The workspace files page's details pane: open or closed. Persisted. */
  explorerPaneOpen: boolean
  /** The workspace files page's sort column and direction. Persisted. */
  explorerSort: { sort: ExplorerSort; dir: SortDir }
  /** The document viewer's zoom, thumbnail rail and inspector. Persisted. */
  viewer: ViewerPrefs
  activeWorkspaceId: string | null
  activeFolderId: string | null
  /** The header's notifications menu. Opened from outside the header too
   * (the dashboard's Unread card), so it lives here rather than in the
   * menu's local state. Never persisted — see `partialize` below. */
  notificationsOpen: boolean
  /** The centred command palette (ui/CommandPalette.tsx), mounted only in the bare shell
   * (the document viewer), where there is no header to type in; Ctrl/Cmd+K and `/` open
   * it there. The header's search field (search/SearchCombobox.tsx) keeps its own open
   * state. Never persisted - see `partialize` below. */
  commandPaletteOpen: boolean
  toggleSidebar: () => void
  setViewMode: (mode: 'grid' | 'table') => void
  setWorkspacesViewMode: (mode: 'grid' | 'list') => void
  setWorkspacesSort: (key: WorkspaceSortKey) => void
  setTasksView: (view: 'list' | 'board') => void
  setBrowserViewMode: (mode: 'grid' | 'list') => void
  setExplorerPaneOpen: (open: boolean) => void
  setExplorerSort: (v: { sort: ExplorerSort; dir: SortDir }) => void
  /** Shallow-merges the patch into the viewer preferences; a field left `undefined` keeps its value. */
  setViewerPrefs: (patch: Partial<ViewerPrefs>) => void
  setActiveWorkspace: (id: string | null) => void
  setActiveFolder: (id: string | null) => void
  openNotifications: () => void
  closeNotifications: () => void
  setCommandPaletteOpen: (open: boolean) => void
  toggleCommandPalette: () => void
}

// Theme state lives in <ThemeProvider> (localStorage-backed), not here.
// The legacy `theme`/`toggleTheme` fields were retired with the
// canonical layout migration.
export const useUIStore = create<UIState>()(
  persist(
    (set) => ({
      sidebarCollapsed: false,
      viewMode: 'grid',
      workspacesViewMode: 'grid',
      workspacesSort: 'newest',
      tasksView: 'list',
      browserViewMode: 'list',
      explorerPaneOpen: true,
      explorerSort: { sort: 'name', dir: 'asc' },
      viewer: { zoom: 100, thumbs: true, inspector: true },
      activeWorkspaceId: null,
      activeFolderId: null,
      notificationsOpen: false,
      commandPaletteOpen: false,
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      setViewMode: (mode) => set({ viewMode: mode }),
      setWorkspacesViewMode: (mode) => set({ workspacesViewMode: mode }),
      setWorkspacesSort: (key) => set({ workspacesSort: key }),
      setTasksView: (view) => set({ tasksView: view }),
      setBrowserViewMode: (mode) => set({ browserViewMode: mode }),
      setExplorerPaneOpen: (open) => set({ explorerPaneOpen: open }),
      setExplorerSort: (v) => set({ explorerSort: v }),
      setViewerPrefs: (patch) => set((s) => ({ viewer: { ...s.viewer, ...definedFields(patch) } })),
      setActiveWorkspace: (id) => set({ activeWorkspaceId: id, activeFolderId: null }),
      setActiveFolder: (id) => set({ activeFolderId: id }),
      openNotifications: () => set({ notificationsOpen: true }),
      closeNotifications: () => set({ notificationsOpen: false }),
      setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
      toggleCommandPalette: () => set((s) => ({ commandPaletteOpen: !s.commandPaletteOpen })),
    }),
    {
      name: 'vaultdms-ui',
      // Every preference persists except the notifications menu and command
      // palette flags: they are transient UI, and persisting them would
      // reopen the overlay on reload.
      partialize: ({
        notificationsOpen: _notificationsOpen,
        commandPaletteOpen: _commandPaletteOpen,
        ...persisted
      }) => persisted,
      // The default merge is shallow, so a saved `viewer` with a field missing (a store written
      // before that field existed) would lose the default of the missing one: spread it over the
      // defaults. Every other key merges as the default does.
      // `railOverrides` (per-route rail state) is retired: the rail is one preference on every
      // route (QA 2026-11-04 #19), so a store saved with it drops it here.
      merge: (persistedState, current) => {
        const { railOverrides: _retired, ...saved } = (persistedState ?? {}) as Partial<UIState> & { railOverrides?: unknown }
        return { ...current, ...saved, viewer: { ...current.viewer, ...saved.viewer } }
      },
    },
  ),
)
