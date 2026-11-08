import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useInsertionEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { useNavigate, useRouter } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { DndRulesContext } from '@/components/explorer/dnd'
import {
  defaultDir,
  isExplorerSort,
  parseExplorerSearch,
  withoutKeys,
  type ExplorerItem,
  type ExplorerSearch,
  type ExplorerSort,
  type SortDir,
} from '@/components/explorer/explorerItem'
import type { ViewMode } from '@/components/ui/ViewModeToggle'
import { useExplorerActions, type ExplorerActions } from '@/hooks/explorer/useExplorerActions'
import { useExplorerData, type ExplorerData } from '@/hooks/explorer/useExplorerData'
import { useExplorerDnd, type ExplorerDnd } from '@/hooks/explorer/useExplorerDnd'
import { useExplorerHistory, type ExplorerHistory } from '@/hooks/explorer/useExplorerHistory'
import { useExplorerSelection, type ExplorerSelection } from '@/hooks/explorer/useExplorerSelection'
import { useUpload } from '@/hooks/useUpload'
import { can } from '@/lib/capabilities'
import { useAuthStore } from '@/store/authStore'
import { useUIStore } from '@/store/uiStore'

// The explorer's one context. The provider composes the five hooks (data, history, selection,
// actions, drag and drop) with the view state, Quick look, keyboard focus, the hidden file input
// and the dialogs the commands open; every band and pane of the page reads the result through
// `useExplorer()`. It owns no layout and no DndContext (the page's `Explorer` does).

export type ExplorerView = {
  /** Details (`list`) or Tiles (`grid`): the persisted preference. */
  mode: ViewMode
  setMode(mode: ViewMode): void
  /** The details pane beside the list: the persisted preference. */
  paneOpen: boolean
  setPaneOpen(open: boolean): void
  /** The effective sort and direction (the URL's, else the persisted preference). */
  sort: ExplorerSort
  dir: SortDir
  /** The same column again flips the direction; a new one starts in its natural direction. `type` is ignored while the server cannot sort by it. */
  setSort(key: ExplorerSort): void
  /** The search field: an empty query leaves the URL. */
  setQuery(q: string): void
  /** Items per row in Tiles (1 until Tiles reports its width); the keyboard moves by it. */
  columns: number
  setColumns(n: number): void
}

export type ExplorerContextValue = {
  workspaceId: string
  search: ExplorerSearch
  /** The user is an owner or admin of the workspace (the only role that may act on folders). */
  manage: boolean
  data: ExplorerData
  /**
   * `data.items` minus the items a move is hiding (`actions.movingKeys`): what Details and Tiles
   * draw, what the keyboard walks, what `focusItem` finds and what the status bar counts. The
   * selection and the drag-and-drop hold the FULL `data.items`, so a move that fails leaves both
   * as they were.
   */
  visibleItems: ExplorerItem[]
  history: ExplorerHistory
  selection: ExplorerSelection
  actions: ExplorerActions
  dnd: ExplorerDnd
  view: ExplorerView
  /**
   * New content can go to the open folder: neither the workspace nor the open folder has failed
   * (a folder that failed still has its `cwdId`, but nothing is created or uploaded into it).
   * The command bar disables New folder, Upload and New note without it.
   */
  writable: boolean
  /** Opens the system file picker (the hidden input); nothing while `!writable`. */
  openPicker(): void
  /** Uploads `files` into the open folder, through the provider's single uploader; nothing while `!writable`. */
  uploadFiles(files: File[]): void | Promise<void>
  /**
   * A folder opens in the explorer (`focusFirst`: and focus moves to its first item once it has
   * loaded, else to the list region when it is empty); a file opens the full viewer.
   */
  openItem(item: ExplorerItem, opts?: { focusFirst?: boolean }): void
  /**
   * Up one folder from the keyboard (Backspace, Alt+Up): `history.up()`, and once the parent's list
   * has loaded focus lands on the folder just left, else the parent's first item, else the list
   * region. Nothing while Up is not possible.
   */
  goUp(): void
  /** Opens the Quick look overlay on a document (`?doc=`). */
  quickLook(docId: string): void
  /** Closes it: Back, when this session opened it as a history entry of its own; otherwise it is replaced away, so Back never reopens it. */
  closeQuickLook(): void
  /**
   * Moves keyboard focus to the row or tile with `key`, scrolling it into view first if the list has
   * not painted it. `{ scroll: false }` never scrolls: an item that is painted (now, or by the next
   * frame) is focused, one that is not is left alone, for a caller that must not move the view.
   */
  focusItem(key: string, opts?: { scroll?: boolean }): void
  /**
   * After items have gone from the list (deleted, or moved away): focus the row or tile with `key`;
   * else (`null`, or it is not there) the list region if it can take focus; else the search field.
   */
  focusAfterRemoval(key: string | null): void
  /** The active view registers how to scroll an index into view when its row is not painted (a virtualised list); `null` on unmount. */
  registerScroller(fn: ((index: number) => void) | null): void
  /** The list region (it should take `tabIndex={-1}` so focus can land on it) and the details pane. */
  listRef: RefObject<HTMLDivElement>
  paneRef: RefObject<HTMLDivElement>
}

// The context and its hook live beside the provider on purpose: every band and pane imports all
// three from here (deviation 9 keeps the explorer's one-file pieces together).
// eslint-disable-next-line react-refresh/only-export-components
export const ExplorerContext = createContext<ExplorerContextValue | null>(null)

// eslint-disable-next-line react-refresh/only-export-components
export function useExplorer(): ExplorerContextValue {
  const value = useContext(ExplorerContext)
  if (!value) throw new Error('useExplorer must be used inside an ExplorerProvider')
  return value
}

/**
 * What Upload and New note point to (`aria-describedby="new-note-hint"`) while the workspace's root
 * folder is not known, so a disabled button says why. The provider renders it once and always, so
 * the header and the command bar only name its id and never point at a missing one; its text is
 * there only while it is true: the root folder is unknown and nothing has failed (an empty
 * paragraph says nothing, whereas a standing "still loading", or one on a workspace that could not
 * be opened, would be read to anyone browsing the page).
 */
export function NewNoteHint() {
  const { t } = useTranslation('common')
  const { data, writable } = useExplorer()
  return (
    <p id="new-note-hint" className="sr-only">
      {writable && data.cwdId === null ? t('browse.loading_folders') : null}
    </p>
  )
}

// The search field's id (AddressBar's `EXPLORER_SEARCH_ID`): the last place focus can fall back to.
const SEARCH_FIELD_ID = 'explorer-search'

/** A `[data-explorer-key="…"]` selector for `key`. */
const bySelector = (key: string) => `[data-explorer-key="${key.replace(/["\\]/g, '\\$&')}"]`

/**
 * A folder change the keyboard asked for, and where focus goes once the folder's list has loaded:
 * `prefer` (an item key) if it is listed, else the first item, else the list region. The wish is
 * dropped as soon as the user goes somewhere else: the folder becomes one that is neither the target
 * nor the one it was asked from, or they move focus themselves (see `interactions`).
 */
type Pending = {
  /** The folder being waited for; `null` is the workspace root. */
  id: string | null
  /** The folder that was open when the wish was made (`null`: the root): still open means the move has not landed yet. */
  from: string | null
  arrived: boolean
  prefer: string | null
  /** `interactions.current` when the wish was made. */
  moves: number
}

export function ExplorerProvider({
  workspaceId,
  search: routeSearch,
  children,
}: {
  workspaceId: string
  search: ExplorerSearch
  children: ReactNode
}) {
  // The router merges the parent's raw search under whatever `validateSearch` returns, so a value
  // the validator dropped can still arrive here (`?sort=bogus`). Everything below reads it validated.
  const parsedSearch = useMemo(() => parseExplorerSearch(routeSearch), [routeSearch])
  const navigate = useNavigate()
  const router = useRouter()
  const role = useAuthStore((s) => s.user?.role)
  const manage = role === 'owner' || role === 'admin'

  const mode = useUIStore((s) => s.browserViewMode)
  const setMode = useUIStore((s) => s.setBrowserViewMode)
  const paneOpen = useUIStore((s) => s.explorerPaneOpen)
  const setPaneOpen = useUIStore((s) => s.setExplorerPaneOpen)
  const [columns, setColumnsState] = useState(1)
  const setColumns = useCallback((n: number) => setColumnsState(Math.max(1, Math.floor(n) || 1)), [])

  const listRef = useRef<HTMLDivElement>(null)
  const paneRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const scrollerRef = useRef<((index: number) => void) | null>(null)
  const registerScroller = useCallback((fn: ((index: number) => void) | null) => {
    scrollerRef.current = fn
  }, [])
  // How many times the user has put focus somewhere (a focus change, or a press of the pointer)
  // since the provider mounted: a pending focus wish that sees the count move is theirs no more.
  const interactions = useRef(0)
  useEffect(() => {
    const count = () => {
      interactions.current += 1
    }
    document.addEventListener('focusin', count, true)
    document.addEventListener('pointerdown', count, true)
    return () => {
      document.removeEventListener('focusin', count, true)
      document.removeEventListener('pointerdown', count, true)
    }
  }, [])
  // The animation frames that wait to focus an unpainted item: gone with the provider.
  const frames = useRef(new Set<number>())
  useEffect(() => {
    const pending = frames.current
    return () => {
      pending.forEach((id) => cancelAnimationFrame(id))
      pending.clear()
    }
  }, [])

  // ── the five hooks, in dependency order ──

  const data = useExplorerData(workspaceId, parsedSearch)
  // A link to the root folder is a link to the top level (`useExplorerData`), and every reader of
  // the location reads it so: the crumbs, the tree, Up, New folder. The URL is left as it came.
  const rootId = data.rootFolder?.id
  const search = useMemo(
    () => (parsedSearch.folder !== undefined && parsedSearch.folder === rootId ? { ...parsedSearch, folder: undefined } : parsedSearch),
    [parsedSearch, rootId],
  )
  const history = useExplorerHistory(workspaceId, search.folder ?? null, data.parentId, data)
  // The FULL item list (memoised by the data hook): a failed move keeps the selection (spec §5).
  const selection = useExplorerSelection(data.items, data.cwdId)

  // A workspace or folder that cannot be opened takes no new content, though a failed folder keeps
  // its `cwdId`. The actions are told there is nowhere to put it (their `hasRoot` is `cwdId !== null`).
  const writable = data.workspaceFailure === null && data.folderFailure === null
  const actionData = useMemo(() => (writable ? data : { ...data, cwdId: null }), [writable, data])

  // The one uploader: the picker, the command bar and a desktop drop all go through it.
  const { uploadFiles: startUpload } = useUpload(workspaceId, data.cwdId ?? undefined)
  const uploadFiles = useCallback((files: File[]) => (writable ? startUpload(files) : undefined), [writable, startUpload])

  const live = useRef({ search, data, writable, navigate, router, visibleItems: data.items, history, workspaceId })
  const openPicker = useCallback(() => {
    if (live.current.writable) inputRef.current?.click()
  }, [])

  // Quick look: the first opening is a history entry of its own (Back closes it); paging on to
  // another document inside it replaces that entry, so one Back always closes it. Whether a
  // document is open is kept in a ref that these calls set at once (the URL only follows with the
  // next render): a double press of Space opens one entry, and a double Escape closes once.
  const docOpen = useRef(search.doc !== undefined)
  const pushedDoc = useRef(false)
  const quickLook = useCallback((docId: string) => {
    const { navigate } = live.current
    const open = docOpen.current
    docOpen.current = true
    if (!open) pushedDoc.current = true
    void navigate({ to: '.', search: (s: Record<string, unknown>) => ({ ...s, doc: docId }), replace: open })
  }, [])
  const closeQuickLook = useCallback(() => {
    const { navigate, router } = live.current
    if (!docOpen.current) return
    docOpen.current = false
    const pushed = pushedDoc.current
    pushedDoc.current = false
    // The router's own location, which follows a popstate at once (the refs follow the render that
    // comes after it): a document the browser has already closed leaves no entry of ours to pop, and
    // a second Back would leave the workspace.
    if ((router.latestLocation.search as { doc?: unknown }).doc === undefined) return
    if (pushed) {
      router.history.back()
      return
    }
    // Replaced, not pushed: Back must not reopen what was just closed.
    void navigate({ to: '.', search: (s: Record<string, unknown>) => ({ ...s, doc: undefined }), replace: true })
  }, [])
  // The URL has the last word: however the document came or went (Back, a link, a folder change),
  // the ref follows it, and an entry that is gone is no longer ours to pop. Written in the commit
  // (an insertion effect, as `live` is), not after paint: nothing that runs in between reads it stale.
  const openDoc = search.doc
  useInsertionEffect(() => {
    docOpen.current = openDoc !== undefined
    if (openDoc === undefined) pushedDoc.current = false
  }, [openDoc])

  // ── keyboard focus ──

  /** Where focus goes when there is nothing better: the list region if it takes focus, else the search field, else nowhere. */
  const focusFallback = useCallback(() => {
    const region = listRef.current
    if (region) {
      region.focus()
      if (document.activeElement === region) return
    }
    document.getElementById(SEARCH_FIELD_ID)?.focus()
  }, [])

  /**
   * Focuses the row or tile of `key`. True when it has focus, or the item is listed and the list is
   * being asked to paint it (then `fallback` runs if, a frame later, it still has not taken focus).
   * False when the item is not listed, or its element refused focus. With `scroll` false the list is
   * not asked to paint the item: only one that is painted by the next frame is focused.
   */
  const focusKey = useCallback((key: string, fallback?: () => void, scroll = true): boolean => {
    const find = () => listRef.current?.querySelector<HTMLElement>(bySelector(key)) ?? null
    const el = find()
    if (el) {
      el.focus()
      return document.activeElement === el
    }
    // Not painted (a virtualised list): scroll its index into view, then focus once it has been.
    const index = live.current.visibleItems.findIndex((item) => item.key === key)
    if (index === -1) return false
    if (scroll) scrollerRef.current?.(index)
    // Focus the user moves in the meantime is theirs: the frame leaves it alone.
    const origin = document.activeElement
    const id = requestAnimationFrame(() => {
      frames.current.delete(id)
      const now = document.activeElement
      if (now && now !== document.body && now !== origin) return
      const painted = find()
      painted?.focus()
      if (painted === null || document.activeElement !== painted) fallback?.()
    })
    frames.current.add(id)
    return true
  }, [])
  const focusItem = useCallback(
    (key: string, opts: { scroll?: boolean } = {}) => {
      focusKey(key, undefined, opts.scroll ?? true)
    },
    [focusKey],
  )
  // Focus never ends on the page: the item, else the region, else the search field.
  const focusAfterRemoval = useCallback(
    (key: string | null) => {
      if (key !== null && focusKey(key, focusFallback)) return
      focusFallback()
    },
    [focusKey, focusFallback],
  )

  const actionsCore = useExplorerActions({
    workspaceId,
    search,
    data: actionData,
    selection,
    manage,
    openPicker,
    quickLook,
    focusAfterRemoval,
  })
  // The same actions, except that "New folder" is not offered where nothing can be created (its
  // matrix entry is always on; the others follow `hasRoot`).
  const { run: runCore } = actionsCore
  const run = useCallback<ExplorerActions['run']>(
    (cmd, items) => {
      if (!live.current.writable && cmd === 'newFolder') return
      runCore(cmd, items)
    },
    [runCore],
  )
  const actions = useMemo<ExplorerActions>(() => ({ ...actionsCore, run }), [actionsCore, run])

  const { movingKeys } = actionsCore
  const visibleItems = useMemo(() => withoutKeys(data.items, movingKeys), [data.items, movingKeys])

  const dnd = useExplorerDnd({
    items: data.items,
    selection,
    move: actions.move,
    rootFolderId: data.rootFolder?.id ?? null,
    cwdId: data.cwdId,
    manage,
  })

  // What the stable callbacks read, at the moment they are called. Written in an insertion effect,
  // which runs before any layout effect of the same commit.
  useInsertionEffect(() => {
    live.current = { search, data, writable, navigate, router, visibleItems, history, workspaceId }
  })

  // ── opening items ──

  // A folder opened or left from the keyboard hands focus on once its items have loaded (`Pending`).
  const focusFirst = useRef<Pending | null>(null)
  const openItem = useCallback((item: ExplorerItem, opts?: { focusFirst?: boolean }) => {
    const { history, navigate, workspaceId, search } = live.current
    if (item.kind === 'folder') {
      // Opening the folder that is already open moves nothing, so there is nothing to wait for.
      focusFirst.current =
        opts?.focusFirst && item.id !== search.folder
          ? { id: item.id, from: search.folder ?? null, arrived: false, prefer: null, moves: interactions.current }
          : null
      history.go(item.id)
      return
    }
    focusFirst.current = null
    void navigate({ to: '/workspaces/$workspaceId/documents/$documentId', params: { workspaceId, documentId: item.id } })
  }, [])
  const goUp = useCallback(() => {
    const { history, data, search } = live.current
    if (!history.canUp || search.folder === undefined) return
    // The row that held focus goes with the folder, so focus follows the folder just left into its parent.
    focusFirst.current = { id: data.parentId, from: search.folder, arrived: false, prefer: `folder:${search.folder}`, moves: interactions.current }
    history.up()
  }, [])
  const openFolderId = search.folder ?? null
  const { isLoading, folderSettled } = data
  useEffect(() => {
    const pending = focusFirst.current
    if (!pending) return
    // The user put focus somewhere themselves since the wish was made (a click, a key in another
    // field): however late the folder loads, it does not take it back.
    if (interactions.current !== pending.moves) {
      focusFirst.current = null
      return
    }
    if (openFolderId !== pending.id) {
      // Not there yet is fine while the folder asked from is still open (the move has not landed). Reached
      // and left again, or sent to a third folder: nobody is waiting for focus any more.
      if (pending.arrived || openFolderId !== pending.from) focusFirst.current = null
      return
    }
    pending.arrived = true
    if (isLoading || !folderSettled) return
    focusFirst.current = null
    // Focus never ends on the page: the item asked for, else the first, else the region (an empty folder).
    const target = visibleItems.find((item) => item.key === pending.prefer) ?? visibleItems[0]
    if (target) focusKey(target.key, focusFallback)
    else focusFallback()
  }, [openFolderId, isLoading, folderSettled, visibleItems, focusKey, focusFallback])

  // ── the view ──

  const setSort = useCallback((key: ExplorerSort) => {
    if (!isExplorerSort(key)) return
    // The Type column is not sortable until the server can (`files.sortByType`).
    if (key === 'type' && !can('files.sortByType')) return
    const { data, navigate } = live.current
    const dir: SortDir = key === data.sort ? (data.dir === 'asc' ? 'desc' : 'asc') : defaultDir(key)
    useUIStore.getState().setExplorerSort({ sort: key, dir })
    void navigate({ to: '.', search: (s: Record<string, unknown>) => ({ ...s, sort: key, dir }), replace: true })
  }, [])
  const setQuery = useCallback((q: string) => {
    void live.current.navigate({ to: '.', search: (s: Record<string, unknown>) => ({ ...s, q: q === '' ? undefined : q }), replace: true })
  }, [])

  const view = useMemo<ExplorerView>(
    () => ({ mode, setMode, paneOpen, setPaneOpen, sort: data.sort, dir: data.dir, setSort, setQuery, columns, setColumns }),
    [mode, setMode, paneOpen, setPaneOpen, data.sort, data.dir, setSort, setQuery, columns, setColumns],
  )

  const value = useMemo<ExplorerContextValue>(
    () => ({
      workspaceId,
      search,
      manage,
      data,
      visibleItems,
      history,
      selection,
      actions,
      dnd,
      view,
      writable,
      openPicker,
      uploadFiles,
      openItem,
      goUp,
      quickLook,
      closeQuickLook,
      focusItem,
      focusAfterRemoval,
      registerScroller,
      listRef,
      paneRef,
    }),
    [
      workspaceId, search, manage, data, visibleItems, history, selection, actions, dnd, view, writable, openPicker, uploadFiles,
      openItem, goUp, quickLook, closeQuickLook, focusItem, focusAfterRemoval, registerScroller,
    ],
  )

  // What the drop targets judge a drag with: the drop's own rules, so a ring says what the drop will do.
  const rootFolderId = data.rootFolder?.id ?? null
  const rules = useMemo(
    () => ({ activeDrag: dnd.activeDrag, cwdId: data.cwdId, rootFolderId, manage }),
    [dnd.activeDrag, data.cwdId, rootFolderId, manage],
  )

  const onPicked = (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (!files || files.length === 0) return
    void uploadFiles(Array.from(files))
    // The same file can be picked again.
    e.target.value = ''
  }

  return (
    <ExplorerContext.Provider value={value}>
      <DndRulesContext.Provider value={rules}>
        {children}
        <input ref={inputRef} type="file" multiple hidden tabIndex={-1} aria-hidden="true" data-testid="explorer-file-input" onChange={onPicked} />
        <NewNoteHint />
        {actions.dialogs}
      </DndRulesContext.Provider>
    </ExplorerContext.Provider>
  )
}
