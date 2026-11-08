import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { AlertTriangle, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { listTrash, listTrashedFolders } from '@/api/trash'
import { usePrunedSelection } from '@/components/trash/pruneSelection'
import type { TrashRowHandlers } from '@/components/trash/TrashRowActions'
import { TrashTable } from '@/components/trash/TrashTable'
import { useTrashActions } from '@/components/trash/useTrashActions'
import { TRASH_SEARCH_ID, useTrashFocus } from '@/components/trash/useTrashFocus'
import { useTrashRowLocations } from '@/components/trash/useTrashRowLocations'
import { PageLayout } from '@/components/layout/page-layout'
import { PageHeader } from '@/components/shared/PageHeader'
import { EmptyState } from '@/components/ui/EmptyState'
import { ErrorState } from '@/components/ui/ErrorState'
import { ResultSummary } from '@/components/ui/ResultSummary'
import { SearchInput } from '@/components/ui/SearchInput'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { SelectionBar } from '@/components/ui/SelectionBar'
import { Button } from '@/components/ui/shadcn/button'
import { ConfirmDialog } from '@/components/ui/shadcn/confirm-dialog'
import { TypedConfirmDialog } from '@/components/ui/shadcn/typed-confirm-dialog'
import { myTrashItems, nextTokenUnlessRepeated, useMyTrash } from '@/hooks/useTrash'
import { isolate, isolateCount } from '@/lib/bidi'
import { formatNumber } from '@/lib/formatters'
import { buildTrashRows, type TrashRow, type TrashView } from '@/lib/trashRows'
import { useAuthStore } from '@/store/authStore'

// The id the journeys and the focus rules find the header button by.
const EMPTY_TRASH_ID = 'trash-empty-button'

// What the table shows for the filter box: a trimmed, case-insensitive match on the name.
const matchesQuery = (row: TrashRow, needle: string) => row.name.toLowerCase().includes(needle)

interface AdminTrashProps {
  /** `?workspace=<id>`: only that workspace's deletions. */
  workspaceScope?: string
  /** The header line for a scoped view (names the workspace, links back); the lead otherwise. */
  scopeLine: ReactNode
}

// A delete-for-good the page is asking about: from one row (the typed confirm names the
// document or folder) or from the selection bar (the typed confirm asks for DELETE).
type PurgeRequest = { rows: TrashRow[]; mode: 'row' | 'bulk' }

/**
 * The Trash of an owner or administrator: everything the viewer can restore, as one
 * selectable table. "Deleted by anyone" (default) is the tenant-wide documents plus the
 * folder cohorts; "Deleted by me" is the viewer's own. Only an administrator deletes for
 * good here; "Remove from my trash" hides a row from the viewer's own list and erases
 * nothing. Nothing in this view is gated on the role: it mounts for owners and admins only.
 */
export function AdminTrash({ workspaceScope, scopeLine }: AdminTrashProps) {
  const { t } = useTranslation('common')
  const meId = useAuthStore((s) => s.user?.id) ?? ''

  const [view, setView] = useState<TrashView>('anyone')
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  const filtering = needle !== ''

  // ---- Data ---------------------------------------------------------------------------
  // Infinite, so "Load more" APPENDS pages (a keyed useQuery replaced page 1 with page 2
  // and silently dropped the earlier rows). The cursor guard stops a server that echoes
  // its token from becoming an unbounded fetch loop.
  const adminList = useInfiniteQuery({
    queryKey: ['admin-trash'],
    queryFn: ({ pageParam }) => listTrash(pageParam || undefined),
    initialPageParam: '',
    getNextPageParam: nextTokenUnlessRepeated,
  })
  // Soft-deleted folders (each row is a cohort root: restoring it brings every descendant
  // folder and document back together).
  const folderList = useQuery({ queryKey: ['admin-trash-folders'], queryFn: listTrashedFolders })
  // The viewer's own list: the "Deleted by me" segment, and how the tenant-wide rows learn
  // which of them are the viewer's own (a row its deleter has cleared is in the first only).
  const myTrash = useMyTrash()

  const adminDocs = useMemo(() => adminList.data?.pages.flatMap((p) => p.items) ?? [], [adminList.data])
  const myDocs = useMemo(() => myTrashItems(myTrash.data?.pages), [myTrash.data])
  const allFolders = useMemo(() => folderList.data ?? [], [folderList.data])

  const baseRows = useMemo(
    () =>
      buildTrashRows({
        view,
        canManage: true,
        meId,
        adminDocs,
        myDocs,
        folders: allFolders,
        workspaceScope,
      }),
    [view, meId, adminDocs, myDocs, allFolders, workspaceScope],
  )
  const rows = useMemo(() => (needle ? baseRows.filter((r) => matchesQuery(r, needle)) : baseRows), [baseRows, needle])
  const keys = useMemo(() => rows.map((r) => r.key), [rows])

  // The list the active segment pages over: Load more and the "50+" summary follow it.
  const active = view === 'anyone' ? adminList : myTrash

  // Pruned to the rows shown, so a segment change, a filter, a scope change or a refetch can
  // never leave a hidden row selected for a bulk action.
  const [selected, setSelected] = usePrunedSelection(keys)
  const selectedRows = useMemo(() => rows.filter((r) => selected.has(r.key)), [rows, selected])

  const locationOf = useTrashRowLocations(rows)
  const actions = useTrashActions(locationOf)
  const focus = useTrashFocus({ selectedCount: selected.size, rowCount: rows.length, emptyTrashId: EMPTY_TRASH_ID })
  const { focusSelectAll, rememberOpener, rowActionStarted, rowActionFinished } = focus

  // ---- States -------------------------------------------------------------------------
  const loading = active.isLoading || folderList.isLoading
  // Only the viewer's primary list failing is a page error. The folder list failing leaves
  // the document rows up with an alert above them; the personal list failing leaves
  // "Deleted by anyone" intact (no row is the viewer's, so no kebab) and fails only its own segment.
  const failed = active.isError && !active.data
  const foldersFailed = folderList.isError
  const scoped = !!workspaceScope
  const trueEmpty =
    !loading &&
    !failed &&
    !foldersFailed &&
    view === 'anyone' &&
    !scoped &&
    !filtering &&
    baseRows.length === 0 &&
    !adminList.hasNextPage

  // ---- Dialog state -------------------------------------------------------------------
  // Each dialog keeps its rows after it closes so its text does not change while it fades out.
  const [purgeRequest, setPurgeRequest] = useState<PurgeRequest | null>(null)
  const [purgeOpen, setPurgeOpen] = useState(false)
  // The count the bulk dialog states once its confirm is pressed. Until then it follows the
  // rows still shown; from then on it is fixed, or the rows leaving the list as they are
  // purged would turn "Selected items: 2" into "0" while the dialog is still on screen.
  const [purgeCount, setPurgeCount] = useState<number | null>(null)
  const [removeRows, setRemoveRows] = useState<TrashRow[]>([])
  const [removeOpen, setRemoveOpen] = useState(false)
  const [emptyOpen, setEmptyOpen] = useState(false)
  const [emptying, setEmptying] = useState(false)
  // The figures the Empty trash dialog states, taken when it opens. The lists
  // behind them refetch as soon as the action runs (and when anybody else changes the trash),
  // so reading them live would turn "folders: 2" into "folders: 0" under the reader's eyes.
  const [emptyCounts, setEmptyCounts] = useState({ folders: 0, documents: '0' })

  const requestPurge = useCallback(
    (request: PurgeRequest) => {
      rememberOpener()
      setPurgeRequest(request)
      setPurgeCount(null)
      setPurgeOpen(true)
    },
    [rememberOpener],
  )
  const requestRemove = useCallback(
    (target: TrashRow[]) => {
      rememberOpener()
      setRemoveRows(target)
      setRemoveOpen(true)
    },
    [rememberOpener],
  )

  const { restore } = actions
  const handlers = useMemo<TrashRowHandlers>(
    () => ({
      restore: (row) => {
        // The row leaves with the refetch: note where focus is, so it can go on to a neighbour.
        rowActionStarted()
        void restore([row]).finally(rowActionFinished)
      },
      requestDelete: (row) => requestPurge({ rows: [row], mode: 'row' }),
      requestRemove: (row) => requestRemove([row]),
    }),
    [restore, requestPurge, requestRemove, rowActionStarted, rowActionFinished],
  )

  // A confirm acts on the rows it was opened for that are STILL shown: one that left the
  // list meanwhile (somebody restored it) is not touched, so a bulk action never reaches a
  // row the reader cannot see.
  const stillShown = useCallback(
    (target: TrashRow[]) => {
      const shown = new Set(keys)
      return target.filter((r) => shown.has(r.key))
    },
    [keys],
  )

  // A bulk action does not end the selection itself: the rows it handled leave with the
  // refetch (and are pruned from it), while a row that failed stays selected to be retried.
  const confirmPurge = async () => {
    if (!purgeRequest) return
    const target = stillShown(purgeRequest.rows)
    setPurgeCount(target.length)
    focus.confirmed()
    if (target.length > 0) await actions.purge(target)
    setPurgeOpen(false)
  }
  const confirmRemove = async () => {
    const target = stillShown(removeRows)
    focus.confirmed()
    if (target.length > 0) await actions.clear(target)
    setRemoveOpen(false)
  }
  const confirmEmpty = async () => {
    focus.confirmed()
    setEmptying(true)
    try {
      await actions.emptyAll()
    } finally {
      setEmptying(false)
    }
    setEmptyOpen(false)
  }

  const clearFilters = () => {
    setQuery('')
    setView('anyone')
    document.getElementById(TRASH_SEARCH_ID)?.focus()
  }

  // While Empty trash runs the whole table waits; otherwise only the rows an action holds.
  const busyKeys = useMemo(() => (emptying ? new Set(keys) : actions.inFlight), [emptying, keys, actions.inFlight])

  // ---- Pieces -------------------------------------------------------------------------
  // "Empty trash" purges the WHOLE tenant's trash: it is not offered on a workspace-scoped
  // view (that would destroy far more than the list shows), and it waits for something to purge.
  const nothingToPurge = allFolders.length === 0 && adminDocs.length === 0 && !adminList.hasNextPage
  const documentsToEmpty = isolateCount(formatNumber(adminDocs.length), !!adminList.hasNextPage)
  // A list that failed to load is not an empty one: the dialog would state "folders: 0" (or
  // "documents: 0") for a trash it has not seen.
  const countsUnknown = adminList.isError || folderList.isError
  const emptyTrashButton = scoped ? undefined : (
    <Button
      id={EMPTY_TRASH_ID}
      type="button"
      variant="outline"
      size="sm"
      className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive focus-visible:shadow-focus-halo-destructive focus-visible:ring-destructive"
      disabled={adminList.isLoading || folderList.isLoading || countsUnknown || nothingToPurge || actions.busy}
      onClick={() => {
        rememberOpener()
        setEmptyCounts({ folders: allFolders.length, documents: documentsToEmpty })
        setEmptyOpen(true)
      }}
      data-testid="empty-trash"
    >
      <Trash2 aria-hidden="true" />
      {emptying ? t('trash.emptying') : t('trash.empty_trash')}
    </Button>
  )

  const folderAlert = foldersFailed ? (
    <div
      role="alert"
      data-testid="trash-folders-error"
      className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-[10px] border border-border bg-card px-4 py-3.5 text-sm"
    >
      <span className="flex items-center gap-2">
        <AlertTriangle aria-hidden="true" className="h-4 w-4 shrink-0 text-destructive" />
        {t('trash.folders_load_failed')}
      </span>
      <Button type="button" variant="ghost" size="sm" onClick={() => void folderList.refetch()}>
        {t('actions.retry')}
      </Button>
    </div>
  ) : null

  const segments = (
    <SegmentedControl<TrashView>
      aria-label={t('trash.seg_label')}
      value={view}
      onValueChange={setView}
      options={[
        { value: 'anyone', label: t('trash.seg_anyone'), testId: 'trash-seg-anyone' },
        { value: 'me', label: t('trash.seg_me'), testId: 'trash-seg-me' },
      ]}
      data-testid="trash-segments"
    />
  )

  const restorable = selectedRows.some((r) => r.restorable)
  let toolbar: ReactNode = null
  if (!trueEmpty) {
    toolbar =
      selected.size > 0 ? (
        <SelectionBar
          count={selected.size}
          className="w-full"
          onClear={() => {
            setSelected(new Set())
            focusSelectAll()
          }}
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={actions.busy || !restorable}
            onClick={() => void actions.restore(selectedRows)}
          >
            {t('trash.restore')}
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={actions.busy}
            onClick={() => requestPurge({ rows: selectedRows, mode: 'bulk' })}
          >
            {t('trash.delete_permanently')}
          </Button>
        </SelectionBar>
      ) : (
        <>
          {segments}
          {!failed && (
            <>
              <SearchInput
                id={TRASH_SEARCH_ID}
                label={t('trash.search_label')}
                placeholder={t('trash.search_placeholder')}
                value={query}
                onChange={setQuery}
                className="flex-[1_1_240px] max-w-none shell:max-w-[320px]"
              />
              <div className="hidden flex-1 shell:block" aria-hidden="true" />
              {!loading && (
                <ResultSummary
                  placement="inline"
                  filtered={filtering || view !== 'anyone'}
                  onClearFilters={clearFilters}
                >
                  {active.hasNextPage
                    ? t('trash.summary_more', { figure: isolateCount(formatNumber(rows.length), true) })
                    : t('filters.n_items', { count: rows.length })}
                </ResultSummary>
              )}
            </>
          )}
        </>
      )
  }

  // The table's own empty line. "Deleted by me" with nothing in it is not a failed filter: it
  // says what that segment is for. A workspace-scoped view with nothing in it offers the way back.
  const emptyLine = (
    <div className="flex flex-col items-center gap-3">
      <p>{view === 'me' && !filtering ? t('my_trash.empty') : t('trash.no_match')}</p>
      <div className="flex flex-wrap justify-center gap-2">
        {(filtering || view !== 'anyone') && (
          <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
            {t('filters.clear')}
          </Button>
        )}
        {scoped && baseRows.length === 0 && (
          <Button asChild variant="outline" size="sm">
            <Link to="/trash">{t('trash.show_all')}</Link>
          </Button>
        )}
      </div>
    </div>
  )

  let content: ReactNode
  if (failed) {
    content = <ErrorState message={t('errors.trash_load')} onRetry={() => void active.refetch()} />
  } else if (trueEmpty) {
    content = (
      <EmptyState
        size="lg"
        headingLevel={2}
        icon={<Trash2 />}
        title={t('trash.empty_title')}
        description={t('trash.empty_text')}
        data-testid="trash-empty"
      />
    )
  } else {
    content = (
      <>
        {folderAlert}
        <div ref={focus.tableRef}>
          <TrashTable
            rows={rows}
            canManage
            selected={selected}
            onSelectedChange={setSelected}
            handlers={handlers}
            hasNextPage={!!active.hasNextPage}
            loadingMore={active.isFetchingNextPage}
            onLoadMore={() => void active.fetchNextPage()}
            emptyState={emptyLine}
            isLoading={loading}
            locationOf={locationOf}
            busyKeys={busyKeys}
          />
        </div>
      </>
    )
  }

  // ---- Dialogs ------------------------------------------------------------------------
  const purgeRows = purgeRequest ? stillShown(purgeRequest.rows) : []
  const purgeOne = purgeRequest?.mode === 'row' ? purgeRequest.rows[0] : undefined
  const purgeShared = {
    open: purgeOpen,
    onOpenChange: setPurgeOpen,
    confirmLabel: t('trash.delete_permanently'),
    destructive: true,
    // Waits for its own rows only: an action running on another row must not hold this confirm.
    loading: !!purgeRequest?.rows.some((r) => actions.inFlight.has(r.key)),
    onConfirm: () => void confirmPurge(),
    onCloseAutoFocus: focus.onCloseAutoFocus,
  }
  let purgeDialog: ReactNode = null
  if (purgeOne && purgeOne.kind === 'document') {
    purgeDialog = (
      <TypedConfirmDialog
        {...purgeShared}
        title={t('trash.purge_doc_title')}
        description={t('trash.purge_doc_desc', { title: isolate(purgeOne.name) })}
        expectedValue={purgeOne.name}
        inputLabel={t('trash.purge_doc_input')}
        confirmTestId="trash-purge-confirm"
      />
    )
  } else if (purgeOne) {
    purgeDialog = (
      <TypedConfirmDialog
        {...purgeShared}
        title={t('trash.purge_folder_title')}
        description={t('trash.purge_folder_desc', {
          name: isolate(purgeOne.name),
          documents: formatNumber(purgeOne.cohortDocs ?? 0),
        })}
        expectedValue={purgeOne.name}
        inputLabel={t('trash.purge_folder_input')}
        confirmTestId="trash-folder-purge-confirm"
      />
    )
  } else if (purgeRequest) {
    purgeDialog = (
      <TypedConfirmDialog
        {...purgeShared}
        title={t('trash.bulk_purge_title')}
        description={t('trash.bulk_purge_desc', { count: purgeCount ?? purgeRows.length })}
        expectedValue="DELETE"
        inputLabel={t('trash.bulk_purge_input')}
        inputDir="ltr"
        confirmTestId="trash-bulk-purge-confirm"
      />
    )
  }

  const removeOne = removeRows.length === 1 ? removeRows[0] : null

  return (
    <>
      <PageLayout
        header={
          <PageHeader
            title={t('trash.title')}
            description={scopeLine ?? t('trash.desc_admin')}
            actions={emptyTrashButton}
          />
        }
        toolbar={toolbar}
      >
        {content}
      </PageLayout>

      {purgeDialog}

      {/* A plain confirm, not a typed one: nothing is destroyed here (the item leaves the
          viewer's own list only), so a typed word would misrepresent the risk. */}
      <ConfirmDialog
        open={removeOpen}
        onOpenChange={setRemoveOpen}
        title={t('my_trash.clear_title')}
        description={t('my_trash.clear_desc', { title: isolate(removeOne?.name ?? '') })}
        confirmLabel={t('my_trash.clear_confirm')}
        destructive
        loading={actions.busy}
        onConfirm={() => void confirmRemove()}
        onCloseAutoFocus={focus.onCloseAutoFocus}
      />

      <TypedConfirmDialog
        open={emptyOpen}
        onOpenChange={setEmptyOpen}
        title={t('trash.empty_trash_title')}
        // Empty trash purges the WHOLE tenant trash, so the counts are the tenant-wide
        // lists, not what the current segment or filter shows (as they were when it opened).
        description={t('trash.empty_trash_desc', {
          folders: formatNumber(emptyCounts.folders),
          documents: emptyCounts.documents,
        })}
        expectedValue="EMPTY"
        inputLabel={t('trash.empty_trash_input')}
        inputDir="ltr"
        confirmLabel={t('trash.empty_trash')}
        destructive
        loading={emptying}
        onConfirm={() => void confirmEmpty()}
        confirmTestId="empty-trash-confirm"
        onCloseAutoFocus={focus.onCloseAutoFocus}
      />
    </>
  )
}
