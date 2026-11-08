import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { PageLayout } from '@/components/layout/page-layout'
import { PageHeader } from '@/components/shared/PageHeader'
import { usePrunedSelection } from '@/components/trash/pruneSelection'
import type { TrashRowHandlers } from '@/components/trash/TrashRowActions'
import { TrashTable } from '@/components/trash/TrashTable'
import { useTrashActions } from '@/components/trash/useTrashActions'
import { TRASH_SEARCH_ID, useTrashFocus } from '@/components/trash/useTrashFocus'
import { useTrashRowLocations } from '@/components/trash/useTrashRowLocations'
import { EmptyState } from '@/components/ui/EmptyState'
import { ErrorState } from '@/components/ui/ErrorState'
import { ResultSummary } from '@/components/ui/ResultSummary'
import { SearchInput } from '@/components/ui/SearchInput'
import { SelectionBar } from '@/components/ui/SelectionBar'
import { Button } from '@/components/ui/shadcn/button'
import { ConfirmDialog } from '@/components/ui/shadcn/confirm-dialog'
import { myTrashItems, useMyTrash } from '@/hooks/useTrash'
import { isolate, isolateCount } from '@/lib/bidi'
import { formatNumber } from '@/lib/formatters'
import { buildTrashRows, type TrashRow } from '@/lib/trashRows'
import { useAuthStore } from '@/store/authStore'

// What the table shows for the filter box: a trimmed, case-insensitive match on the name.
const matchesQuery = (row: TrashRow, needle: string) => row.name.toLowerCase().includes(needle)

interface MemberTrashProps {
  /** `?workspace=<id>`: only that workspace's deletions. */
  workspaceScope?: string
  /** The header line for a scoped view (names the workspace, links back); the lead otherwise. */
  scopeLine: ReactNode
}

/**
 * The member's Trash: the documents THEY deleted, as one selectable table. A member can
 * restore them, or remove them from their own trash, which hides the row and erases
 * nothing (an administrator can still recover it), so the copy never says "permanent".
 * There is no delete-for-good here and no admin route is ever called (BB-203).
 */
export function MemberTrash({ workspaceScope, scopeLine }: MemberTrashProps) {
  const { t } = useTranslation('common')
  const meId = useAuthStore((s) => s.user?.id) ?? ''
  const myTrash = useMyTrash()

  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()

  const myDocs = useMemo(() => myTrashItems(myTrash.data?.pages), [myTrash.data])
  const baseRows = useMemo(
    () =>
      buildTrashRows({
        view: 'me',
        canManage: false,
        meId,
        adminDocs: [],
        myDocs,
        folders: [], // member folders are hidden (BB-202)
        workspaceScope,
      }),
    [meId, myDocs, workspaceScope],
  )
  const rows = useMemo(() => (needle ? baseRows.filter((r) => matchesQuery(r, needle)) : baseRows), [baseRows, needle])
  const keys = useMemo(() => rows.map((r) => r.key), [rows])

  // Pruned to the rows shown, so a filter, a scope change or a refetch can never leave a
  // hidden row selected for a bulk action.
  const [selected, setSelected] = usePrunedSelection(keys)
  const selectedRows = useMemo(() => rows.filter((r) => selected.has(r.key)), [rows, selected])

  const locationOf = useTrashRowLocations(rows)
  const actions = useTrashActions(locationOf)

  const focus = useTrashFocus({ selectedCount: selected.size, rowCount: rows.length })
  const { focusSelectAll } = focus

  // Remove from my trash: one plain confirm for a row or for the selection. The rows are
  // kept after it closes so the text does not change while it fades out.
  const [removeRows, setRemoveRows] = useState<TrashRow[]>([])
  const [removeOpen, setRemoveOpen] = useState(false)
  const { rememberOpener, rowActionStarted, rowActionFinished } = focus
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
      // A member has no delete-for-good (BB-203); the row never offers it.
      requestDelete: () => {},
      requestRemove: (row) => requestRemove([row]),
    }),
    [restore, requestRemove, rowActionStarted, rowActionFinished],
  )

  // A bulk action does not end the selection itself: the rows it handled leave with the
  // refetch (and are pruned from it), while a row that failed stays selected to be retried.
  const restoreSelected = () => actions.restore(selectedRows)
  const confirmRemove = async () => {
    // The dialog was opened on a snapshot; a row that has left the list since is not
    // acted on (a bulk action never reaches a row the reader cannot see).
    const shown = new Set(keys)
    const target = removeRows.filter((r) => shown.has(r.key))
    focus.confirmed()
    if (target.length > 0) await actions.clear(target)
    setRemoveOpen(false)
  }

  const clearFilters = () => {
    setQuery('')
    document.getElementById(TRASH_SEARCH_ID)?.focus()
  }

  const loading = myTrash.isLoading
  const failed = myTrash.isError && !myTrash.data
  // A `?workspace=` view with nothing in it is a filtered view, not an empty trash: other
  // workspaces may well have items, so it says nothing matches and offers the way back.
  const scoped = !!workspaceScope
  const trueEmpty = !loading && !failed && baseRows.length === 0 && !myTrash.hasNextPage && !scoped
  const filtering = needle !== ''

  const noMatch = (
    <div className="flex flex-col items-center gap-3">
      <p>{t('trash.no_match')}</p>
      <div className="flex flex-wrap justify-center gap-2">
        {filtering && (
          <Button variant="outline" size="sm" onClick={clearFilters}>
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

  let toolbar = null
  if (!failed && !trueEmpty) {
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
          <Button type="button" variant="outline" size="sm" disabled={actions.busy} onClick={() => void restoreSelected()}>
            {t('trash.restore')}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={actions.busy}
            onClick={() => requestRemove(selectedRows)}
          >
            {t('my_trash.clear')}
          </Button>
        </SelectionBar>
      ) : (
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
            <ResultSummary placement="inline" filtered={filtering} onClearFilters={clearFilters}>
              {myTrash.hasNextPage
                ? t('trash.summary_more', { figure: isolateCount(formatNumber(rows.length), true) })
                : t('filters.n_items', { count: rows.length })}
            </ResultSummary>
          )}
        </>
      )
  }

  let content
  if (failed) {
    content = <ErrorState message={t('errors.trash_load')} onRetry={() => void myTrash.refetch()} />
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
      <div ref={focus.tableRef}>
        <TrashTable
          rows={rows}
          canManage={false}
          selected={selected}
          onSelectedChange={setSelected}
          handlers={handlers}
          hasNextPage={!!myTrash.hasNextPage}
          loadingMore={myTrash.isFetchingNextPage}
          onLoadMore={() => void myTrash.fetchNextPage()}
          emptyState={noMatch}
          isLoading={loading}
          locationOf={locationOf}
          busyKeys={actions.inFlight}
        />
      </div>
    )
  }

  const single = removeRows.length === 1 ? removeRows[0] : null
  return (
    <>
      <PageLayout
        header={<PageHeader title={t('trash.title')} description={scopeLine ?? t('trash.desc_member')} />}
        toolbar={toolbar}
      >
        {content}
      </PageLayout>

      {/* A plain confirm, not a typed one: nothing is destroyed here, so the ceremony of a
          typed word would misrepresent the risk. The copy says what is true: the item is
          hidden from this list, not erased, and an administrator can still recover it. */}
      <ConfirmDialog
        open={removeOpen}
        onOpenChange={setRemoveOpen}
        title={single ? t('my_trash.clear_title') : t('trash.bulk_remove_title')}
        description={single ? t('my_trash.clear_desc', { title: isolate(single.name) }) : t('trash.bulk_remove_desc')}
        confirmLabel={t('my_trash.clear_confirm')}
        destructive
        loading={actions.busy}
        onConfirm={() => void confirmRemove()}
        onCloseAutoFocus={focus.onCloseAutoFocus}
      />
    </>
  )
}
