// Task numbers for the Tasks page: the four stat cards and the segment counts.
//
// Both read the same `/tasks` envelope through `taskKeys.list(params)`, so
// they sit in the `['tasks']` family and refresh with `invalidateTasks`.
// Gateway counts can arrive as JSON strings (proto int64), so every `total`
// goes through `Number()` before it is compared or returned.
import { useMemo } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'

import { listTasks, taskKeys, type ListTasksParams, type TaskFilter } from '@/api/tasks'
import { getMyTasks } from '@/api/workflows'
import { taskDayDiff } from '@/lib/taskDue'

export type TaskScope = TaskFilter

export interface TaskStatsValue {
  dueToday: number
  overdue: number
  inProgress: number
  done: number
}

/** The service clamps `limit` to 100, so past this the due counts are partial. */
const STATS_PAGE_LIMIT = 100

const toCount = (total: unknown): number | undefined => {
  const n = Number(total)
  return Number.isFinite(n) ? n : undefined
}

// A due date the server left empty can arrive as Go's zero time; it is not a
// date (same guard as `taskDue`).
const isRealDate = (iso: string) => {
  const d = new Date(iso)
  return Number.isFinite(d.getTime()) && d.getFullYear() > 1900
}

function useListQuery(params: ListTasksParams, enabled: boolean) {
  return useQuery({
    queryKey: taskKeys.list(params),
    queryFn: () => listTasks(params),
    enabled,
  })
}

/**
 * The four stat cards for one scope: three requests, all under
 * `taskKeys.list`. `stats` stays undefined until all three have resolved;
 * `total` is the open-and-in-progress count and is available as soon as the
 * first request resolves. Due today and Overdue are counted client-side over
 * the first 100 open and in-progress tasks, so `capped` flags when that page
 * did not hold them all.
 */
export function useTaskStats(
  filter: TaskScope,
  opts: { enabled?: boolean } = {},
): { stats?: TaskStatsValue; total?: number; capped: boolean; isError: boolean } {
  const enabled = opts.enabled ?? true
  const open = useListQuery({ filter, limit: STATS_PAGE_LIMIT }, enabled)
  const inProgress = useListQuery({ filter, status: 'in_progress', limit: 1 }, enabled)
  const done = useListQuery({ filter, status: 'done', limit: 1 }, enabled)

  const openData = open.data
  const inProgressTotal = toCount(inProgress.data?.total)
  const doneTotal = toCount(done.data?.total)
  const total = toCount(openData?.total)

  const due = useMemo(() => {
    if (!openData) return undefined
    const now = new Date()
    let dueToday = 0
    let overdue = 0
    for (const task of openData.items ?? []) {
      if (task.status === 'done' || task.status === 'cancelled') continue
      if (!task.due_at || !isRealDate(task.due_at)) continue
      const diff = taskDayDiff(task.due_at, now)
      if (diff === 0) dueToday += 1
      else if (diff < 0) overdue += 1
    }
    return { dueToday, overdue }
  }, [openData])

  const stats =
    due && inProgressTotal !== undefined && doneTotal !== undefined
      ? { ...due, inProgress: inProgressTotal, done: doneTotal }
      : undefined

  return {
    stats,
    total,
    capped: total !== undefined && total > STATS_PAGE_LIMIT,
    isError: open.isError || inProgress.isError || done.isError,
  }
}

type CountKey = TaskScope | 'approvals'

/**
 * Counts for the segment control. Each inactive scope costs one `limit: 1`
 * request (open tasks only, the list default); the active scope takes
 * `activeTotal`, which the page already has, so it costs none. Approvals is
 * always the pending workflow-task count, under the same
 * `['workflow-tasks', 'pending']` key the approvals panel reads, so the two
 * share a cache entry. A count still loading (or failed) is absent from the
 * result, never 0.
 */
export function useTaskCounts(p: {
  active: CountKey
  activeTotal?: number
  scopes: TaskScope[]
}): Partial<Record<CountKey, number>> {
  const requested = p.scopes.filter((scope) => scope !== p.active)

  const scopeQueries = useQueries({
    queries: requested.map((filter) => {
      const params: ListTasksParams = { filter, limit: 1 }
      return { queryKey: taskKeys.list(params), queryFn: () => listTasks(params) }
    }),
  })

  const approvals = useQuery({
    queryKey: ['workflow-tasks', 'pending'],
    queryFn: () => getMyTasks({ status: 'pending' }),
  })

  const counts: Partial<Record<CountKey, number>> = {}
  requested.forEach((filter, i) => {
    const n = toCount(scopeQueries[i]?.data?.total)
    if (scopeQueries[i]?.data && n !== undefined) counts[filter] = n
  })
  const activeTotal = toCount(p.activeTotal)
  if (p.active !== 'approvals' && p.activeTotal !== undefined && activeTotal !== undefined) {
    counts[p.active] = activeTotal
  }
  if (approvals.data) counts.approvals = approvals.data.length
  return counts
}
