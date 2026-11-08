import { describe, it, expect, beforeEach, afterEach } from 'vitest'

import { useUIStore } from '../uiStore'

const persisted = () => JSON.parse(window.localStorage.getItem('vaultdms-ui') ?? '{}').state ?? {}

describe('uiStore notifications panel flag', () => {
  beforeEach(() => {
    window.localStorage.clear()
    useUIStore.setState({ notificationsOpen: false, sidebarCollapsed: false })
  })

  it('starts closed', () => {
    expect(useUIStore.getState().notificationsOpen).toBe(false)
  })

  it('opens and closes through the store', () => {
    useUIStore.getState().openNotifications()
    expect(useUIStore.getState().notificationsOpen).toBe(true)
    useUIStore.getState().closeNotifications()
    expect(useUIStore.getState().notificationsOpen).toBe(false)
  })

  it('never writes the panel flag to storage, so a reload does not reopen the panel', () => {
    useUIStore.getState().openNotifications()
    const state = persisted()
    expect(state).not.toHaveProperty('notificationsOpen')
  })

  it('still persists every other preference', () => {
    useUIStore.getState().toggleSidebar()
    useUIStore.getState().openNotifications()
    expect(Object.keys(persisted()).sort()).toEqual([
      'activeFolderId', 'activeWorkspaceId', 'browserViewMode', 'explorerPaneOpen', 'explorerSort',
      'sidebarCollapsed', 'tasksView', 'viewMode', 'viewer', 'workspacesSort', 'workspacesViewMode',
    ])
    expect(persisted().sidebarCollapsed).toBe(true)
  })
})

describe('uiStore workspaces sort', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it("defaults to 'newest'", () => {
    expect(useUIStore.getState().workspacesSort).toBe('newest')
  })

  it('setWorkspacesSort changes the order and persists it', () => {
    useUIStore.getState().setWorkspacesSort('docs')
    expect(useUIStore.getState().workspacesSort).toBe('docs')
    expect(persisted().workspacesSort).toBe('docs')
    useUIStore.getState().setWorkspacesSort('newest')
  })

  it('rehydrates a store saved before the sort existed with the default', async () => {
    window.localStorage.setItem(
      'vaultdms-ui',
      JSON.stringify({ state: { workspacesViewMode: 'list' }, version: 0 }),
    )
    await useUIStore.persist.rehydrate()
    expect(useUIStore.getState().workspacesSort).toBe('newest')
    expect(useUIStore.getState().workspacesViewMode).toBe('list')
    useUIStore.setState({ workspacesViewMode: 'grid' })
  })
})

describe('uiStore tasks layout', () => {
  beforeEach(() => {
    window.localStorage.clear()
    useUIStore.setState({ tasksView: 'list' })
  })

  it("defaults to 'list'", () => {
    expect(useUIStore.getState().tasksView).toBe('list')
  })

  it('setTasksView changes the layout and persists it beside the other preferences', () => {
    useUIStore.getState().setTasksView('board')
    expect(useUIStore.getState().tasksView).toBe('board')
    expect(persisted().tasksView).toBe('board')
    useUIStore.getState().setTasksView('list')
    expect(persisted().tasksView).toBe('list')
  })

  it('rehydrates a store saved before the layout existed with the default, keeping the rest', async () => {
    window.localStorage.setItem(
      'vaultdms-ui',
      JSON.stringify({ state: { workspacesSort: 'docs', viewMode: 'table' }, version: 0 }),
    )
    await useUIStore.persist.rehydrate()
    expect(useUIStore.getState().tasksView).toBe('list')
    expect(useUIStore.getState().workspacesSort).toBe('docs')
    expect(useUIStore.getState().viewMode).toBe('table')
    useUIStore.setState({ workspacesSort: 'newest', viewMode: 'grid' })
  })

  it('rehydrates a saved board', async () => {
    window.localStorage.setItem('vaultdms-ui', JSON.stringify({ state: { tasksView: 'board' }, version: 0 }))
    await useUIStore.persist.rehydrate()
    expect(useUIStore.getState().tasksView).toBe('board')
    useUIStore.setState({ tasksView: 'list' })
  })
})

describe('uiStore command palette flag', () => {
  beforeEach(() => {
    window.localStorage.clear()
    useUIStore.setState({ commandPaletteOpen: false, sidebarCollapsed: false })
  })

  it('starts closed', () => {
    expect(useUIStore.getState().commandPaletteOpen).toBe(false)
  })

  it('opens, closes and toggles through the store', () => {
    const { setCommandPaletteOpen, toggleCommandPalette } = useUIStore.getState()
    setCommandPaletteOpen(true)
    expect(useUIStore.getState().commandPaletteOpen).toBe(true)
    setCommandPaletteOpen(false)
    expect(useUIStore.getState().commandPaletteOpen).toBe(false)
    toggleCommandPalette()
    expect(useUIStore.getState().commandPaletteOpen).toBe(true)
    toggleCommandPalette()
    expect(useUIStore.getState().commandPaletteOpen).toBe(false)
  })

  it('never writes the flag to storage, so a reload does not reopen the palette', () => {
    useUIStore.getState().setCommandPaletteOpen(true)
    useUIStore.getState().toggleSidebar()
    expect(persisted()).not.toHaveProperty('commandPaletteOpen')
    expect(persisted().sidebarCollapsed).toBe(true)
  })
})

// QA 2026-11-04 #19: the rail is one stored preference on every route. The per-route overrides
// (the workspace page's own collapsed default) are retired, and a store saved with them sheds them.
describe('uiStore rail preference', () => {
  beforeEach(() => {
    window.localStorage.clear()
    useUIStore.setState({ sidebarCollapsed: false })
  })

  it('has no per-route overrides', () => {
    expect(useUIStore.getState()).not.toHaveProperty('railOverrides')
    expect(useUIStore.getState()).not.toHaveProperty('setRailOverride')
  })

  it('rehydrates a store saved with overrides: the preference kept, the overrides dropped', async () => {
    window.localStorage.setItem(
      'vaultdms-ui',
      JSON.stringify({ state: { sidebarCollapsed: true, railOverrides: { '/_authenticated/workspaces/$workspaceId/': false } }, version: 0 }),
    )
    await useUIStore.persist.rehydrate()
    expect(useUIStore.getState().sidebarCollapsed).toBe(true)
    expect(useUIStore.getState()).not.toHaveProperty('railOverrides')
    useUIStore.getState().toggleSidebar()
    expect(persisted()).not.toHaveProperty('railOverrides')
    expect(persisted().sidebarCollapsed).toBe(false)
  })
})

describe('uiStore workspace explorer preferences', () => {
  beforeEach(() => {
    window.localStorage.clear()
    useUIStore.setState({ explorerPaneOpen: true, explorerSort: { sort: 'name', dir: 'asc' }, browserViewMode: 'list' })
  })

  it('starts with the details pane open, sorted by name ascending, in the list view', () => {
    const s = useUIStore.getInitialState()
    expect(s.explorerPaneOpen).toBe(true)
    expect(s.explorerSort).toEqual({ sort: 'name', dir: 'asc' })
    expect(s.browserViewMode).toBe('list')
  })

  it('persists the three explorer keys', () => {
    const persistedKeys = useUIStore.persist.getOptions().partialize!(useUIStore.getState())
    expect(persistedKeys).toHaveProperty('explorerPaneOpen', true)
    expect(persistedKeys).toHaveProperty('explorerSort', { sort: 'name', dir: 'asc' })
    expect(persistedKeys).toHaveProperty('browserViewMode', 'list')
  })

  it('setExplorerPaneOpen changes the pane and persists it', () => {
    useUIStore.getState().setExplorerPaneOpen(false)
    expect(useUIStore.getState().explorerPaneOpen).toBe(false)
    expect(persisted().explorerPaneOpen).toBe(false)
  })

  it('setExplorerSort changes the sort and persists it', () => {
    useUIStore.getState().setExplorerSort({ sort: 'size', dir: 'desc' })
    expect(useUIStore.getState().explorerSort).toEqual({ sort: 'size', dir: 'desc' })
    expect(persisted().explorerSort).toEqual({ sort: 'size', dir: 'desc' })
  })

  it('rehydrates a store saved before the explorer existed with the defaults, keeping the rest', async () => {
    window.localStorage.setItem(
      'vaultdms-ui',
      JSON.stringify({ state: { viewMode: 'table', workspacesSort: 'docs' }, version: 0 }),
    )
    await useUIStore.persist.rehydrate()
    const s = useUIStore.getState()
    expect(s.explorerPaneOpen).toBe(true)
    expect(s.explorerSort).toEqual({ sort: 'name', dir: 'asc' })
    expect(s.browserViewMode).toBe('list')
    expect(s.viewMode).toBe('table')
    useUIStore.setState({ viewMode: 'grid', workspacesSort: 'newest' })
  })

  it('a stored browser view mode wins over the new default', async () => {
    window.localStorage.setItem('vaultdms-ui', JSON.stringify({ state: { browserViewMode: 'grid' }, version: 0 }))
    await useUIStore.persist.rehydrate()
    expect(useUIStore.getState().browserViewMode).toBe('grid')
    useUIStore.setState({ browserViewMode: 'list' })
  })
})

describe('uiStore viewer preferences', () => {
  beforeEach(() => {
    window.localStorage.clear()
    useUIStore.setState({ viewer: { zoom: 100, thumbs: true, inspector: true } })
  })

  // In afterEach, not at the end of a test: a failed assertion must not leak state into the next one.
  afterEach(() => {
    useUIStore.setState({ viewer: { zoom: 100, thumbs: true, inspector: true }, viewMode: 'grid' })
    window.localStorage.clear()
  })

  it('defaults to 100% with the thumbnails and the inspector open', () => {
    expect(useUIStore.getState().viewer).toEqual({ zoom: 100, thumbs: true, inspector: true })
  })

  it('setViewerPrefs merges the patch into the preferences and persists them', () => {
    useUIStore.getState().setViewerPrefs({ zoom: 150 })
    expect(useUIStore.getState().viewer).toEqual({ zoom: 150, thumbs: true, inspector: true })
    expect(persisted().viewer.zoom).toBe(150)
    useUIStore.getState().setViewerPrefs({ thumbs: false })
    expect(useUIStore.getState().viewer).toEqual({ zoom: 150, thumbs: false, inspector: true })
    expect(persisted().viewer).toEqual({ zoom: 150, thumbs: false, inspector: true })
  })

  it('rehydrates a store saved before the viewer preferences existed with the defaults, keeping the rest', async () => {
    window.localStorage.setItem('vaultdms-ui', JSON.stringify({ state: { viewMode: 'table' }, version: 0 }))
    await useUIStore.persist.rehydrate()
    expect(useUIStore.getState().viewer).toEqual({ zoom: 100, thumbs: true, inspector: true })
    expect(useUIStore.getState().viewMode).toBe('table')
  })

  it('rehydrates a saved viewer with a field missing over the defaults for the missing ones', async () => {
    window.localStorage.setItem('vaultdms-ui', JSON.stringify({ state: { viewer: { zoom: 125 } }, version: 0 }))
    await useUIStore.persist.rehydrate()
    expect(useUIStore.getState().viewer).toEqual({ zoom: 125, thumbs: true, inspector: true })
  })

  it('setViewerPrefs ignores a field set to undefined', () => {
    useUIStore.getState().setViewerPrefs({ zoom: 150, thumbs: false })
    useUIStore.getState().setViewerPrefs({ zoom: undefined })
    expect(useUIStore.getState().viewer).toEqual({ zoom: 150, thumbs: false, inspector: true })
    useUIStore.getState().setViewerPrefs({ zoom: undefined, inspector: false })
    expect(useUIStore.getState().viewer).toEqual({ zoom: 150, thumbs: false, inspector: false })
  })

  it('rehydrates saved preferences', async () => {
    window.localStorage.setItem(
      'vaultdms-ui',
      JSON.stringify({ state: { viewer: { zoom: 125, thumbs: false, inspector: false } }, version: 0 }),
    )
    await useUIStore.persist.rehydrate()
    expect(useUIStore.getState().viewer).toEqual({ zoom: 125, thumbs: false, inspector: false })
  })
})
