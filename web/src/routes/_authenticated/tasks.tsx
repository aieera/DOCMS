// ADR 0068 — /tasks page. Two surfaces under one route:
//   - tasks (lightweight tasks: human-created + workflow-generated), shown as
//     stat cards, a segmented scope, a quick-add field and one grouped list
//   - Approvals (workflow_tasks — the existing approval-step inbox), the last
//     segment, with approve / reject / delegate
//
// The segments separate the two so the user knows which surface they are on.
// The header badge counts only the lightweight tasks.
import { useMemo, useRef, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckSquare, Columns3, List, Plus, SearchX } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { readErrorMessage } from '@/api/client'
import {
  createTask,
  invalidateTasks,
  listTasks,
  taskKeys,
  type ListTasksParams,
  type TaskPriority,
  type TaskSort,
} from '@/api/tasks'
import { PageLayout } from '@/components/layout/page-layout'
import { PageHeader } from '@/components/shared/PageHeader'
import { ApprovalsPanel } from '@/components/tasks/ApprovalsPanel'
import { TaskBoard } from '@/components/tasks/TaskBoard'
import { TaskCreateDialog } from '@/components/tasks/TaskCreateDialog'
import { TaskDetailDrawer } from '@/components/tasks/TaskDetailDrawer'
import { TaskList } from '@/components/tasks/TaskList'
import { TaskQuickAdd } from '@/components/tasks/TaskQuickAdd'
import { TaskStats } from '@/components/tasks/TaskStats'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/EmptyState'
import { ErrorState } from '@/components/ui/ErrorState'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { Skeleton } from '@/components/ui/Skeleton'
import { Button } from '@/components/ui/shadcn/button'
import { LabeledSelect } from '@/components/ui/shadcn/select'
import { Switch } from '@/components/ui/shadcn/switch'
import { useTaskCounts, useTaskStats, type TaskScope } from '@/hooks/useTaskCounts'
import { usePeople } from '@/hooks/usePeople'
import { TaskFocusContext, useTaskFocusRestore } from '@/hooks/useTaskFocusRestore'
import { can } from '@/lib/capabilities'
import { cn } from '@/lib/cn'
import { formatNumber } from '@/lib/formatters'
import { notify } from '@/lib/notify'
import { useAuthStore } from '@/store/authStore'
import { useUIStore } from '@/store/uiStore'

type Tab = 'my' | 'created' | 'all' | 'approvals'
type TasksView = 'list' | 'board'

const PAGE = 50
const SKELETON_ROWS = 6
const SKELETON_LANES = 3

const SORT_KEYS: readonly TaskSort[] = ['due_at', 'priority', 'created_at']
const SORT_LABEL: Record<TaskSort, string> = {
  due_at: 'tasks.sort_due',
  priority: 'tasks.sort_priority',
  created_at: 'tasks.sort_newest',
}
const isSortKey = (v: string): v is TaskSort => (SORT_KEYS as readonly string[]).includes(v)

const PRIORITIES: readonly TaskPriority[] = ['urgent', 'high', 'normal', 'low']
const isPriority = (v: string): v is TaskPriority => (PRIORITIES as readonly string[]).includes(v)

const SCOPE_OF = { my: 'mine', created: 'created', all: 'all' } as const satisfies Record<
  Exclude<Tab, 'approvals'>,
  TaskScope
>

// ---- Pager --------------------------------------------------------------

/**
 * "{from}–{to} of {total}" with Previous / Next, 50 to a page; the footer of the
 * list's card, or bare under the board.
 *
 * A button that cannot act (first or last page, or a page still loading) is
 * `aria-disabled` and ignores activation, never natively `disabled`: a focused
 * Next that disabled itself on the last page would drop keyboard focus to <body>.
 */
function TasksPager({
  offset,
  total,
  busy,
  bare,
  onPage,
}: {
  offset: number
  total: number
  /** The next page is loading: wait for it, so a double click cannot skip one. */
  busy: boolean
  bare?: boolean
  onPage: (offset: number) => void
}) {
  const { t } = useTranslation('common')
  if (total <= PAGE) return null
  const from = offset + 1
  const to = Math.min(offset + PAGE, total)
  const noPrevious = offset === 0 || busy
  const noNext = offset + PAGE >= total || busy
  // No shadow reset here: it would override the focus halo, and these buttons
  // keep focus while aria-disabled (SegmentedControl's precedent).
  const dim = 'aria-disabled:cursor-not-allowed aria-disabled:opacity-50'
  return (
    <nav
      aria-label={t('tasks.pages')}
      className={cn(
        'flex items-center justify-between gap-3 text-xs',
        bare ? 'px-1' : 'border-t border-border px-4 py-3',
      )}
    >
      <span className="text-muted-foreground">
        {t('tasks.pages_range', { from: formatNumber(from), to: formatNumber(to), total: formatNumber(total) })}
      </span>
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="outline"
          aria-disabled={noPrevious || undefined}
          className={dim}
          onClick={() => {
            if (!noPrevious) onPage(Math.max(0, offset - PAGE))
          }}
        >
          {t('tasks.previous')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          aria-disabled={noNext || undefined}
          className={dim}
          onClick={() => {
            if (!noNext) onPage(offset + PAGE)
          }}
        >
          {t('tasks.next')}
        </Button>
      </div>
    </nav>
  )
}

// ---- Page ---------------------------------------------------------------

function TasksPage() {
  const { t } = useTranslation('common')
  const qc = useQueryClient()
  const meId = useAuthStore((s) => s.user?.id)

  // `?tab=` only seeds the segment (the dashboard's Awaiting approval card links
  // to ?tab=approvals); switching afterwards stays local state. An `all` seed
  // is ignored while that segment is hidden.
  const { tab: seed } = Route.useSearch()
  const allowAll = can('tasks.allFilter')
  const [tab, setTab] = useState<Tab>(seed === 'all' && !allowAll ? 'my' : (seed ?? 'my'))
  const [sort, setSort] = useState<TaskSort>('due_at')
  const [priority, setPriority] = useState<TaskPriority | ''>('')
  const [showCompleted, setShowCompleted] = useState(false)
  const [offset, setOffset] = useState(0)
  const [creating, setCreating] = useState(false)
  const [openTaskId, setOpenTaskId] = useState<string | null>(null)
  const view = useUIStore((s) => s.tasksView)
  const setView = useUIStore((s) => s.setTasksView)
  const newTaskRef = useRef<HTMLButtonElement>(null)

  const onApprovals = tab === 'approvals'
  const scope: TaskScope = onApprovals ? 'mine' : SCOPE_OF[tab]

  // Changing a segment, filter, sort or the completed switch must reset
  // paging, or page 3 of an old filter shows an empty list.
  const selectTab = (next: Tab) => {
    setTab(next)
    setOffset(0)
  }
  const changeSort = (next: TaskSort) => {
    setSort(next)
    setOffset(0)
  }
  const changePriority = (next: TaskPriority | '') => {
    setPriority(next)
    setOffset(0)
  }
  const changeShowCompleted = (next: boolean) => {
    setShowCompleted(next)
    setOffset(0)
  }
  const clearFilters = () => {
    setPriority('')
    setShowCompleted(false)
    setOffset(0)
  }

  // Filtering, sorting and paging all happen server-side.
  const params: ListTasksParams = {
    filter: scope,
    priority: priority || undefined,
    include_completed: showCompleted,
    sort,
    limit: PAGE,
    offset,
  }
  const list = useQuery({
    queryKey: taskKeys.list(params),
    queryFn: () => listTasks(params),
    // Nothing of the list shows on Approvals.
    enabled: !onApprovals,
    // Keep the card (and the pager's focus) while the next page loads.
    placeholderData: keepPreviousData,
  })
  const items = useMemo(() => list.data?.items ?? [], [list.data])
  const total = Number(list.data?.total ?? 0) || 0
  const stale = list.isPlaceholderData

  // Stats are the list's; nothing of them shows on Approvals.
  const st = useTaskStats(scope, { enabled: !onApprovals })
  // Under a priority filter the hidden Done lane/group counts the finished tasks of that priority
  // (review M6), not the Done stat card's all-priorities number: one `limit: 1` request.
  const doneParams: ListTasksParams = { filter: scope, status: 'done', priority: priority || undefined, limit: 1 }
  const doneFiltered = useQuery({
    queryKey: taskKeys.list(doneParams),
    queryFn: () => listTasks(doneParams),
    enabled: !onApprovals && priority !== '' && !showCompleted,
  })
  // The hidden Done count: a number once known, `null` while it loads (the lane shows nothing yet,
  // re-review N5), `undefined` if it failed (the lane only says completed tasks are hidden).
  const hiddenDone = priority
    ? doneFiltered.isError ? undefined : doneFiltered.data ? Number(doneFiltered.data.total ?? 0) || 0 : null
    : st.isError ? undefined : (st.stats?.done ?? null)
  const counts = useTaskCounts({
    active: onApprovals ? 'approvals' : scope,
    activeTotal: st.total,
    scopes: allowAll ? ['mine', 'created', 'all'] : ['mine', 'created'],
  })

  // Creators and assignees arrive as ids; the directory names them.
  const people = usePeople(
    useMemo(() => items.flatMap((task) => [task.created_by, ...(task.assignees ?? []).map((a) => a.user_id)]), [items]),
  )

  // A row that moves group or goes (check, Delete, ...) takes the keyboard's
  // focus with it; this puts it back (see useTaskFocusRestore). With no row
  // left, New task is where it lands.
  const focusApi = useTaskFocusRestore(items, newTaskRef)

  // Deleting or completing the last tasks of the final page, or a delete between
  // the service's count and its page fetch, leaves the page we are on past the
  // end; step back toward the last page that has any. The step is always below
  // the current offset, so it makes progress even when the count and the page
  // disagree (a render-phase setState does not bail out on an equal value, so a
  // step to the same offset would loop). Adjusted while rendering, the way React
  // asks derived state to be, not in an effect.
  if (list.data && !stale && items.length === 0 && offset > 0 && total > 0) {
    setOffset(Math.max(0, Math.min((Math.ceil(total / PAGE) - 1) * PAGE, offset - PAGE)))
  }

  const addTask = async (title: string) => {
    try {
      await createTask({ title, assignee_ids: meId ? [meId] : undefined })
    } catch (e) {
      notify.error(readErrorMessage(e) ?? t('tasks.task_error'))
      // The field keeps the text for another try.
      throw e
    }
    void invalidateTasks(qc)
    notify.success(t('tasks.added'))
  }

  const sortOptions = SORT_KEYS.map((k) => ({ value: k, label: t(SORT_LABEL[k]) }))
  const priorityOptions = [
    { value: 'all', label: t('tasks.prio_any') },
    ...PRIORITIES.map((p) => ({ value: p, label: t(`tasks.prio_${p}`) })),
  ]

  const toolbar = (
    <>
      {/* 4px of padding so the focus halo is not clipped when the track scrolls. */}
      <div className="-m-1 max-w-full overflow-x-auto p-1">
        <SegmentedControl<Tab>
          aria-label={t('tasks.views')}
          value={tab}
          onValueChange={selectTab}
          data-testid="tasks-tabs"
          options={[
            { value: 'my', label: t('tasks.tab_my'), count: counts.mine, testId: 'tab-my-tasks' },
            { value: 'created', label: t('tasks.tab_created'), count: counts.created, testId: 'tab-created-tasks' },
            ...(allowAll
              ? [{ value: 'all' as const, label: t('tasks.tab_all'), count: counts.all, testId: 'tab-all-tasks' }]
              : []),
            { value: 'approvals', label: t('tasks.tab_approvals'), count: counts.approvals, testId: 'tab-approvals' },
          ]}
        />
      </div>
      {/* Approvals has none of the task controls: its own panel carries the filter. */}
      {!onApprovals && (
        <>
          <div className="max-w-[460px] flex-[1_1_280px]">
            <TaskQuickAdd onAdd={addTask} />
          </div>
          {/* Pushes the filters to the end of the row; below the shell breakpoint the
              toolbar wraps and has no spacer to share it. */}
          <div className="hidden flex-1 shell:block" aria-hidden="true" />
          {/* One control per row on a phone (spec 6.2). */}
          <div className="flex items-center gap-2 max-[640px]:w-full">
            {/* The visible words go below the shell breakpoint; the name stays. */}
            <label
              htmlFor="tasks-sort"
              className="sr-only whitespace-nowrap text-sm text-muted-foreground shell:not-sr-only"
            >
              {t('tasks.sort_by')}
            </label>
            <LabeledSelect
              id="tasks-sort"
              value={sort}
              onValueChange={(v) => {
                if (isSortKey(v)) changeSort(v)
              }}
              options={sortOptions}
              className="max-[640px]:flex-1"
              triggerClassName="w-[150px] max-[640px]:w-full"
            />
          </div>
          <div className="flex items-center gap-2 max-[640px]:w-full">
            <label
              htmlFor="tasks-priority"
              className="sr-only whitespace-nowrap text-sm text-muted-foreground shell:not-sr-only"
            >
              {t('tasks.priority')}
            </label>
            <LabeledSelect
              id="tasks-priority"
              value={priority || 'all'}
              onValueChange={(v) => changePriority(isPriority(v) ? v : '')}
              options={priorityOptions}
              className="max-[640px]:flex-1"
              triggerClassName="w-[150px] max-[640px]:w-full"
            />
          </div>
          <div className="flex items-center gap-2">
            <Switch id="tasks-show-completed" checked={showCompleted} onCheckedChange={changeShowCompleted} />
            <label htmlFor="tasks-show-completed" className="whitespace-nowrap text-sm">
              {t('tasks.show_completed')}
            </label>
          </div>
        </>
      )}
    </>
  )

  const created = tab === 'created'
  // Whether anything has been finished decides which empty state a list with
  // nothing open gets; until the done count is known, show the loading card
  // rather than a "No open tasks" that flips to "caught up".
  const doneKnown = st.stats !== undefined || st.isError
  const finishedCount = st.stats?.done ?? 0

  const listSkeleton = (
    <Card aria-busy="true" className="overflow-hidden" data-testid="task-loading">
      {Array.from({ length: SKELETON_ROWS }, (_, i) => (
        <div
          key={i}
          data-testid="task-skeleton-row"
          className="flex items-center gap-3.5 border-b border-border px-4 py-3 last:border-b-0"
        >
          <Skeleton className="h-[18px] w-[18px] rounded-[4px]" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="h-3 w-1/4" />
          </div>
          <Skeleton className="hidden h-5 w-20 min-[641px]:block" />
        </div>
      ))}
    </Card>
  )
  // Three lanes with a couple of cards each, in the board's own grid.
  const boardSkeleton = (
    <div
      aria-busy="true"
      className="grid grid-cols-1 items-start gap-4 min-[1100px]:grid-cols-3"
      data-testid="task-loading"
    >
      {Array.from({ length: SKELETON_LANES }, (_, i) => (
        <div
          key={i}
          data-testid="task-skeleton-lane"
          className="flex flex-col gap-2.5 rounded-[14px] bg-muted/60 p-3"
        >
          <Skeleton className="h-4 w-24" />
          {Array.from({ length: i === 0 ? 2 : 1 }, (_, j) => (
            <Card key={j} className="space-y-2 rounded-[10px] p-3.5 shadow-xs">
              <Skeleton className="h-4 w-4/5" />
              <Skeleton className="h-3 w-1/3" />
              <Skeleton className="h-5 w-20" />
            </Card>
          ))}
        </div>
      ))}
    </div>
  )
  const skeleton = view === 'board' ? boardSkeleton : listSkeleton

  let content
  if (onApprovals) {
    content = <ApprovalsPanel />
  } else if (list.isError) {
    // Never beside the rows an earlier fetch left in the cache.
    // The one Retry refreshes the whole ['tasks'] family, so a failed stat card
    // (which has no button of its own) recovers with the list.
    content = <ErrorState message={t('errors.tasks_load')} onRetry={() => void invalidateTasks(qc)} />
  } else if (list.isPending || (stale && items.length === 0)) {
    content = skeleton
  } else if (items.length === 0 && offset > 0 && total > 0) {
    // The step back above is under way; do not flash an empty state meanwhile.
    content = skeleton
  } else if (items.length === 0 && priority !== '') {
    // Both layouts (review M6): a board of "Nothing to do." lanes under a filter that matched
    // nothing hid the filter as the reason and offered no way back.
    content = (
      <EmptyState
        size="md"
        headingLevel={2}
        icon={<SearchX />}
        title={t('tasks.no_match')}
        action={
          <Button variant="outline" onClick={clearFilters}>
            {t('filters.clear')}
          </Button>
        }
        data-testid="tasks-no-match"
      />
    )
  } else if (items.length === 0 && !showCompleted && !doneKnown) {
    content = skeleton
  } else if (items.length === 0 && view === 'list') {
    // Only the list gives way to an empty state: the board always draws its three lanes, each
    // with its own empty line (QA #12), so it falls through to the last branch.
    const caughtUp = !showCompleted && finishedCount > 0
    content = caughtUp ? (
      <EmptyState
        size="lg"
        headingLevel={2}
        icon={<CheckSquare />}
        title={created ? t('tasks.empty_created') : t('tasks.empty_mine_all')}
        description={created ? t('tasks.empty_created_open') : undefined}
        action={
          <Button variant="ghost" onClick={() => changeShowCompleted(true)}>
            {t('tasks.show_completed')}
          </Button>
        }
        data-testid="tasks-empty"
      />
    ) : (
      <EmptyState
        size="lg"
        headingLevel={2}
        icon={<CheckSquare />}
        title={created ? t('tasks.empty_created') : t('tasks.empty_title')}
        description={created ? t('tasks.empty_created_all') : t('tasks.empty_text')}
        action={
          <Button onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" />
            {t('tasks.create_first')}
          </Button>
        }
        data-testid="tasks-empty"
      />
    )
  } else {
    const pager = <TasksPager offset={offset} total={total} busy={stale} bare={view === 'board'} onPage={setOffset} />
    const shared = {
      tasks: items,
      showCompleted,
      onToggleCompleted: () => changeShowCompleted(!showCompleted),
      // The Done stat card's number, so the hidden Done lane agrees with it; under a priority
      // filter, the finished tasks of that priority.
      hiddenCompleted: showCompleted ? undefined : hiddenDone,
      onOpen: setOpenTaskId,
      nameOf: people.nameOf,
      footer: pager,
    }
    content = (
      <div aria-busy={stale || undefined} className={stale ? 'opacity-60 transition-opacity' : undefined}>
        {view === 'board' ? <TaskBoard {...shared} /> : <TaskList {...shared} />}
      </div>
    )
  }

  return (
    <>
      <PageLayout
        header={
          <div className="flex flex-col gap-5">
            <PageHeader
              title={t('tasks.title')}
              description={t('tasks.description')}
              actions={
                <>
                  {/* The layout is the task lists'; Approvals has only its own panel. */}
                  {!onApprovals && (
                    <SegmentedControl<TasksView>
                      aria-label={t('tasks.layout_label')}
                      value={view}
                      onValueChange={setView}
                      data-testid="tasks-layout"
                      options={[
                        { value: 'list', label: t('tasks.view_list'), icon: List, testId: 'view-table' },
                        { value: 'board', label: t('tasks.view_board'), icon: Columns3, testId: 'view-kanban' },
                      ]}
                    />
                  )}
                  <Button ref={newTaskRef} onClick={() => setCreating(true)} data-testid="new-task">
                    <Plus aria-hidden="true" />
                    {t('tasks.new_task')}
                  </Button>
                </>
              }
            />
            {!onApprovals && <TaskStats stats={st.stats} capped={st.capped} isError={st.isError} />}
          </div>
        }
        toolbar={toolbar}
      >
        <TaskFocusContext.Provider value={focusApi}>{content}</TaskFocusContext.Provider>
      </PageLayout>

      <TaskCreateDialog open={creating} onOpenChange={setCreating} />
      <TaskDetailDrawer taskId={openTaskId} onClose={() => setOpenTaskId(null)} />
    </>
  )
}

export const Route = createFileRoute('/_authenticated/tasks')({
  validateSearch: (s: Record<string, unknown>): { tab?: Tab } => {
    const tab = s.tab
    if (tab === 'my' || tab === 'created' || tab === 'approvals') return { tab }
    // `all` lists every task in the tenant, so it is only a valid seed while that segment is offered.
    if (tab === 'all' && can('tasks.allFilter')) return { tab }
    return { tab: undefined }
  },
  component: TasksPage,
})
