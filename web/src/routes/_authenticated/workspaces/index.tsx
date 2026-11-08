import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { FolderOpen, Plus, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { readErrorMessage } from '@/api/client'
import { getWorkspaces } from '@/api/workspaces'
import { DashboardUploadDialog } from '@/components/documents/DashboardUploadDialog'
import { PageLayout } from '@/components/layout/page-layout'
import { BdiSentence } from '@/components/shared/BdiSentence'
import { PageHeader } from '@/components/shared/PageHeader'
import { CardGrid, CreateTile } from '@/components/ui/CardGrid'
import { Card } from '@/components/ui/card'
import { DataTable } from '@/components/ui/DataTable'
import { EmptyState } from '@/components/ui/EmptyState'
import { ErrorState } from '@/components/ui/ErrorState'
import { ResultSummary } from '@/components/ui/ResultSummary'
import { SearchInput } from '@/components/ui/SearchInput'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { Button } from '@/components/ui/shadcn/button'
import { LabeledSelect } from '@/components/ui/shadcn/select'
import { TypedConfirmDialog } from '@/components/ui/shadcn/typed-confirm-dialog'
import { Skeleton } from '@/components/ui/Skeleton'
import { ViewModeToggle } from '@/components/ui/ViewModeToggle'
import { CreateWorkspaceDialog } from '@/components/workspaces/CreateWorkspaceDialog'
import { EmptyFolderCleanup } from '@/components/workspaces/EmptyFolderCleanup'
import { RenameWorkspaceDialog } from '@/components/workspaces/RenameWorkspaceDialog'
import { WorkspaceCard } from '@/components/workspaces/WorkspaceCard'
import { useWorkspaceColumns } from '@/components/workspaces/workspaceColumns'
import { workspaceMenu } from '@/components/workspaces/workspaceMenu'
import {
  parseWorkspacesSearch,
  withWorkspacesSearch,
  type WorkspacesScope,
  type WorkspacesSearch,
} from '@/components/workspaces/workspacesSearch'
import { WorkspaceSettingsDialog } from '@/components/workspaces/WorkspaceSettingsDialog'
import { useCurrentUser } from '@/hooks/useAuth'
import { useDeleteWorkspace } from '@/hooks/useWorkspaces'
import { afterMenuClose } from '@/lib/afterMenuClose'
import { isolate } from '@/lib/bidi'
import { formatNumber } from '@/lib/formatters'
import { notify } from '@/lib/notify'
import { isSharedWorkspace, workspaceShares } from '@/lib/workspaceAccess'
import { sortWorkspaces, type WorkspaceSortKey } from '@/lib/workspaceSort'
import { useUIStore } from '@/store/uiStore'
import type { Workspace } from '@/types/api'

type Tab = WorkspacesScope

const SORT_KEYS: readonly WorkspaceSortKey[] = ['newest', 'oldest', 'name', 'docs']
const isSortKey = (v: string): v is WorkspaceSortKey => (SORT_KEYS as readonly string[]).includes(v)

const SKELETON_CARDS = 6

function WorkspacesPage() {
  const { t } = useTranslation('common')
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['workspaces'],
    queryFn: getWorkspaces,
    staleTime: 60_000,
  })
  // The segment, the filter text, the sort and the view are the URL's (QA #19): a filtered view can
  // be bookmarked, shared and reached with Back. A bare URL falls back to the stored sort and view.
  const urlSearch = Route.useSearch()
  const navigate = useNavigate({ from: '/workspaces/' })
  const setSearch = useCallback(
    (change: Parameters<typeof withWorkspacesSearch>[1]) =>
      void navigate({ to: '/workspaces', search: (prev: WorkspacesSearch) => withWorkspacesSearch(prev, change), replace: true }),
    [navigate],
  )
  const tab: Tab = urlSearch.scope ?? 'all'
  const query = urlSearch.q ?? ''
  const setTab = (scope: Tab) => setSearch({ scope })
  const setQuery = (q: string) => setSearch({ q })
  const [createOpen, setCreateOpen] = useState(false)
  const [uploadFor, setUploadFor] = useState<string | null>(null)
  // Share… and Settings open the same dialog; only Share… asks for Members.
  const [settingsFor, setSettingsFor] = useState<{ id: string; section?: 'members' } | null>(null)
  const [renameFor, setRenameFor] = useState<Workspace | null>(null)
  // The delete target outlives the dialog's close, so the confirm does not empty
  // (title, name, hint) while it fades out.
  const [deleteFor, setDeleteFor] = useState<Workspace | null>(null)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const user = useCurrentUser()
  const deleteMut = useDeleteWorkspace({
    onError: (e) => notify.error(readErrorMessage(e) ?? t('workspaces.delete_error')),
  })
  // Set once a delete has gone through; see the effect below.
  const focusAfterDelete = useRef<string | null>(null)

  const storedView = useUIStore((s) => s.workspacesViewMode)
  const storeView = useUIStore((s) => s.setWorkspacesViewMode)
  const storedSort = useUIStore((s) => s.workspacesSort)
  const storeSort = useUIStore((s) => s.setWorkspacesSort)
  // The URL first, then the stored choice. A stored value from an older build must not crash the sort.
  const viewMode = urlSearch.view ?? storedView
  const sort: WorkspaceSortKey = urlSearch.sort ?? (isSortKey(storedSort) ? storedSort : 'newest')
  // Each choice goes to the URL and is stored, for the next visit to a bare /workspaces.
  const setViewMode = (view: typeof viewMode) => {
    storeView(view)
    setSearch({ view })
  }
  const setSort = (key: WorkspaceSortKey) => {
    storeSort(key)
    setSearch({ sort: key })
  }

  const all = useMemo(() => (data ?? []) as Workspace[], [data])
  const total = all.length
  // Each workspace's share of the library is over every workspace the user can
  // see, so a filter never changes the bars.
  const shares = useMemo(() => workspaceShares(all), [all])
  const sharedTotal = useMemo(() => all.filter(isSharedWorkspace).length, [all])
  // Proto int64 counts arrive as strings; sum numbers, never concatenate.
  const documentTotal = useMemo(() => all.reduce((n, w) => n + (Number(w.document_count) || 0), 0), [all])

  // The confirm's opener is the deleted card's kebab, which leaves with the card, so
  // focus would fall to <body>. Once the dialog has closed and the refreshed list
  // no longer holds the workspace, move it to the search field (or, when that was
  // the last workspace and the toolbar is gone, to the header button). If the list
  // still holds it, the dialog's own focus return keeps the kebab.
  useEffect(() => {
    const id = focusAfterDelete.current
    if (id === null || deleteOpen || all.some((w) => w.id === id)) return
    focusAfterDelete.current = null
    const target =
      document.getElementById('workspaces-search') ??
      document.querySelector<HTMLElement>('[data-testid="new-workspace"]')
    target?.focus()
  }, [all, deleteOpen])

  const trimmedQuery = query.trim()
  const filtered = tab !== 'all' || trimmedQuery !== ''
  const visible = useMemo(() => {
    const q = trimmedQuery.toLowerCase()
    const matching = all.filter((w) => {
      if (tab === 'shared' && !isSharedWorkspace(w)) return false
      if (tab === 'private' && isSharedWorkspace(w)) return false
      if (!q) return true
      return w.name.toLowerCase().includes(q) || (w.description ?? '').toLowerCase().includes(q)
    })
    return sortWorkspaces(matching, sort)
  }, [all, tab, trimmedQuery, sort])

  // One menu builder feeds the cards and the list rows. It stays a stable
  // callback (the columns memo depends on it); the handlers only set state.
  const menuFor = useCallback(
    (ws: Workspace) =>
      workspaceMenu({
        ws,
        user,
        t,
        handlers: {
          onShare: (w) => afterMenuClose(() => setSettingsFor({ id: w.id, section: 'members' })),
          onRename: (w) => afterMenuClose(() => setRenameFor(w)),
          onSettings: (w) => afterMenuClose(() => setSettingsFor({ id: w.id })),
          onDelete: (w) => {
            // The server refuses a workspace that still holds documents, so say
            // so up front instead of asking for the name first. int64 arrives as
            // a string: number-ise before the compare and the plural.
            const documents = Number(w.document_count) || 0
            if (documents > 0) {
              notify.error(
                t('workspaces.delete_blocked', {
                  name: isolate(w.name),
                  documents: t('workspaces.doc_count', { count: documents }),
                }),
              )
              return
            }
            // The server also refuses more than one folder (the auto-created Root is the one
            // it allows; services/document workspaceIsUserEmpty). Absent, the server decides.
            if (Number(w.folder_count) > 1) {
              notify.error(t('workspaces.delete_blocked_folders', { name: isolate(w.name) }))
              return
            }
            afterMenuClose(() => {
              setDeleteFor(w)
              setDeleteOpen(true)
            })
          },
        },
      }),
    [t, user],
  )
  const columns = useWorkspaceColumns({ pct: shares, menuFor })

  const clearFilters = () => {
    setSearch({ scope: 'all', q: '' })
    document.getElementById('workspaces-search')?.focus()
  }

  const showToolbar = !isLoading && !isError && total > 0
  const sortOptions = SORT_KEYS.map((k) => ({ value: k, label: t(`workspaces.sort_${k}`) }))

  const toolbar = showToolbar ? (
    <>
      <SegmentedControl<Tab>
        aria-label={t('workspaces.tabs_label')}
        value={tab}
        onValueChange={setTab}
        data-testid="workspaces-tabs"
        options={[
          { value: 'all', label: t('workspaces.tab_all'), count: total, testId: 'workspaces-tab-all' },
          { value: 'shared', label: t('workspaces.tab_shared'), count: sharedTotal, testId: 'workspaces-tab-shared' },
          {
            value: 'private',
            label: t('workspaces.tab_private'),
            count: total - sharedTotal,
            testId: 'workspaces-tab-private',
          },
        ]}
      />
      <SearchInput
        id="workspaces-search"
        label={t('workspaces.filter_placeholder')}
        placeholder={t('workspaces.filter_placeholder')}
        value={query}
        onChange={setQuery}
        className="flex-[1_1_220px] max-w-none shell:max-w-[320px]"
      />
      {/* Pushes sort and view to the end of the row. Below the shell breakpoint
          the toolbar wraps and the search must take the whole row, so there is no
          spacer to share it. */}
      <div className="hidden flex-1 shell:block" aria-hidden="true" data-testid="workspaces-toolbar-spacer" />
      <div className="flex items-center gap-2">
        {/* The visible words go below the shell breakpoint; the name stays. */}
        <label
          htmlFor="workspaces-sort"
          className="sr-only whitespace-nowrap text-sm text-muted-foreground shell:not-sr-only"
        >
          {t('workspaces.sort_label')}
        </label>
        <LabeledSelect
          id="workspaces-sort"
          value={sort}
          onValueChange={(v) => {
            if (isSortKey(v)) setSort(v)
          }}
          options={sortOptions}
          triggerClassName="w-[172px]"
        />
      </div>
      <ViewModeToggle value={viewMode} onChange={setViewMode} className="shrink-0" />
    </>
  ) : null

  const summary = showToolbar ? (
    <ResultSummary placement="below" filtered={filtered} onClearFilters={clearFilters}>
      {filtered
        ? t('filters.showing', {
            shown: formatNumber(visible.length),
            total: t('workspaces.n_workspaces', { count: total }),
          })
        : t('workspaces.result_all', {
            workspaces: t('workspaces.n_workspaces', { count: total }),
            documents: t('workspaces.doc_count', { count: documentTotal }),
          })}
    </ResultSummary>
  ) : null

  let content
  if (isLoading) {
    content =
      viewMode === 'grid' ? (
        <div aria-busy="true">
          <CardGrid min={300} gap={16}>
            {Array.from({ length: SKELETON_CARDS }, (_, i) => (
              <Card key={i} data-testid="workspace-skeleton" className="space-y-4 p-5">
                <Skeleton className="h-10 w-10 rounded-[10px]" />
                <Skeleton className="h-5 w-2/3" />
                <Skeleton className="h-4 w-full" />
                <div className="flex gap-3 border-t border-border pt-3.5">
                  <Skeleton className="h-3 w-12" />
                  <Skeleton className="h-3 w-16" />
                </div>
              </Card>
            ))}
          </CardGrid>
        </div>
      ) : (
        <DataTable
          columns={columns}
          data={[]}
          isLoading
          density="comfortable"
          minWidth={840}
          aria-label={t('workspaces.title')}
          data-testid="workspaces-table"
        />
      )
  } else if (isError) {
    content = <ErrorState message={t('errors.workspaces_load')} onRetry={() => void refetch()} />
  } else if (total === 0) {
    content = (
      <EmptyState
        size="lg"
        headingLevel={2}
        icon={<FolderOpen />}
        title={t('workspaces.empty_title')}
        description={t('workspaces.empty_desc')}
        actionLabel={t('workspaces.empty_action')}
        onAction={() => setCreateOpen(true)}
        data-testid="workspaces-empty"
      />
    )
  } else if (visible.length === 0) {
    content = (
      <EmptyState
        size="md"
        headingLevel={2}
        icon={<Search />}
        title={
          trimmedQuery ? (
            <BdiSentence i18nKey="workspaces.no_matches_query" name="q" value={trimmedQuery} />
          ) : (
            t('workspaces.no_matches_view')
          )
        }
        description={t('workspaces.no_matches_desc')}
        action={
          <Button variant="outline" onClick={clearFilters}>
            {t('filters.clear')}
          </Button>
        }
        data-testid="workspaces-no-match"
      />
    )
  } else if (viewMode === 'grid') {
    content = (
      <CardGrid min={300} gap={16}>
        {visible.map((ws) => (
          <WorkspaceCard
            key={ws.id}
            ws={ws}
            pct={shares.get(ws.id) ?? 0}
            menu={menuFor(ws)}
            onUpload={() => setUploadFor(ws.id)}
          />
        ))}
        {!filtered && (
          <CreateTile
            icon={Plus}
            title={t('workspaces.new')}
            description={t('workspaces.tile_desc')}
            minHeight={214}
            onClick={() => setCreateOpen(true)}
            data-testid="workspaces-create-tile"
          />
        )}
      </CardGrid>
    )
  } else {
    content = (
      <DataTable
        columns={columns}
        data={visible}
        density="comfortable"
        minWidth={840}
        aria-label={t('workspaces.title')}
        getRowId={(w) => w.id}
        getRowTestId={(w) => `workspace-row-${w.id}`}
        data-testid="workspaces-table"
      />
    )
  }

  return (
    <>
      <PageLayout
        header={
          <PageHeader
            title={t('workspaces.title')}
            description={t('workspaces.description')}
            actions={
              <Button onClick={() => setCreateOpen(true)} data-testid="new-workspace">
                <Plus aria-hidden="true" />
                {t('workspaces.new')}
              </Button>
            }
          />
        }
        toolbar={toolbar}
        summary={summary}
      >
        {/* Administrators only; renders nothing otherwise (QA 2026-11-04 #20: it moved here from Trash). */}
        <EmptyFolderCleanup />
        {content}
      </PageLayout>

      <CreateWorkspaceDialog open={createOpen} onOpenChange={setCreateOpen} />
      <DashboardUploadDialog
        open={uploadFor !== null}
        onOpenChange={(o) => {
          if (!o) setUploadFor(null)
        }}
        initialWorkspaceId={uploadFor ?? undefined}
      />
      <WorkspaceSettingsDialog
        open={settingsFor !== null}
        onOpenChange={(o) => {
          if (!o) setSettingsFor(null)
        }}
        workspaceId={settingsFor?.id ?? ''}
        focusSection={settingsFor?.section}
      />
      <RenameWorkspaceDialog
        workspace={renameFor}
        onOpenChange={(o) => {
          if (!o) setRenameFor(null)
        }}
      />
      <TypedConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={t('workspaces.delete_title')}
        description={deleteFor ? t('workspaces.delete_desc', { name: isolate(deleteFor.name) }) : ''}
        expectedValue={deleteFor?.name ?? ''}
        confirmLabel={t('workspaces.menu_delete')}
        destructive
        loading={deleteMut.isPending}
        confirmTestId="workspace-delete-confirm"
        onConfirm={() => {
          if (!deleteFor) return
          // The hook refreshes the list; a refusal is toasted by its onError (above).
          deleteMut.mutate(deleteFor.id, {
            onSuccess: () => {
              notify.success(t('workspaces.deleted'))
              focusAfterDelete.current = deleteFor.id
              setDeleteOpen(false)
            },
          })
        }}
      />
    </>
  )
}

export const Route = createFileRoute('/_authenticated/workspaces/')({
  component: WorkspacesPage,
  validateSearch: parseWorkspacesSearch,
})
