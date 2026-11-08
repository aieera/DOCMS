// The Approvals segment of /tasks (ADR 0068): the workflow approval-step inbox.
// These are workflow_tasks, not lightweight tasks, so they have their own
// list, status vocabulary and actions (approve, reject, delegate). The query
// key stays ['workflow-tasks', filter]: the segment count (useTaskCounts) and
// the dashboard's Awaiting approval card read the same cache entries.
import { useId, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Check, CheckSquare, UserPlus, X } from 'lucide-react'

import { readErrorMessage } from '@/api/client'
import { getMyTasks, signalStep, type WorkflowTask } from '@/api/workflows'
import { BdiSentence } from '@/components/shared/BdiSentence'
import { Card } from '@/components/ui/card'
import { Dialog } from '@/components/ui/Dialog'
import { EmptyState } from '@/components/ui/EmptyState'
import { ErrorState } from '@/components/ui/ErrorState'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { Skeleton } from '@/components/ui/Skeleton'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { Button } from '@/components/ui/shadcn/button'
import { Input } from '@/components/ui/shadcn/input'
import { useAppMutation } from '@/hooks/useAppMutation'
import { isolate } from '@/lib/bidi'
import { formatRelativeTime } from '@/lib/formatters'
import { notify } from '@/lib/notify'
import type { DotTone } from '@/lib/tones'

type Filter = 'pending' | 'completed' | 'all'
const FILTERS: readonly Filter[] = ['pending', 'completed', 'all']

// What the workflow service returns for a task's status
// (services/workflow/internal/handler/handler.go): an approve outcome is stored
// as `completed`, so a finished approval reads "Completed". `approved` is not
// in that list; it stays mapped in case an older row carries it. A Map, not an
// object, so a status named `constructor` is unknown rather than inherited.
const STATUS: ReadonlyMap<string, { tone: DotTone; labelKey: string }> = new Map([
  ['pending', { tone: 'chart-5', labelKey: 'tasks.status_pending' }],
  ['in_progress', { tone: 'chart-5', labelKey: 'tasks.status_in_progress' }],
  ['completed', { tone: 'chart-2', labelKey: 'tasks.status_completed' }],
  ['approved', { tone: 'chart-2', labelKey: 'tasks.status_approved' }],
  ['rejected', { tone: 'destructive', labelKey: 'tasks.status_rejected' }],
  ['delegated', { tone: 'chart-3', labelKey: 'tasks.status_delegated' }],
  ['escalated', { tone: 'chart-4', labelKey: 'tasks.status_escalated' }],
  ['skipped', { tone: 'muted', labelKey: 'tasks.status_skipped' }],
])

// A status the client does not know yet: neutral, and readable ("on_hold"
// becomes "On hold"), never the raw key.
function humanize(status: string): string {
  const words = status.replace(/_/g, ' ').trim()
  return words === '' ? '—' : words.charAt(0).toUpperCase() + words.slice(1)
}

export function ApprovalsPanel() {
  const { t } = useTranslation('common')
  const qc = useQueryClient()
  const [filter, setFilter] = useState<Filter>('pending')
  const [delegateTask, setDelegateTask] = useState<WorkflowTask | null>(null)
  const [delegateTo, setDelegateTo] = useState('')
  const [delegateNote, setDelegateNote] = useState('')
  const [delegating, setDelegating] = useState(false)

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['workflow-tasks', filter],
    queryFn: () => getMyTasks({ status: filter === 'all' ? undefined : filter }),
  })
  const tasks = data ?? []

  // The invalidation is returned so a row's buttons stay disabled until the
  // list has refetched; they cannot fire again against the stale pending row.
  // Passing onError replaces useAppMutation's default sonner toast, so this
  // handler's toast is the only one from the mutation, with the server's reason
  // when it sends one (e.g. the step is already completed). The axios response
  // interceptor (api/client.ts) still raises its own app-wide toast for some
  // statuses (400 with a detail, 402, 403, 423, 429, 5xx); that is pre-existing.
  const decide = useAppMutation({
    mutationFn: ({ task, outcome }: { task: WorkflowTask; outcome: 'approve' | 'reject' }) =>
      signalStep(task.instance_id, 0, outcome),
    onSuccess: (_d, vars) => {
      notify.success(vars.outcome === 'approve' ? t('tasks.approved_toast') : t('tasks.rejected_toast'))
      return qc.invalidateQueries({ queryKey: ['workflow-tasks'] })
    },
    onError: (e: unknown) => {
      notify.error(readErrorMessage(e) ?? t('tasks.decision_error'))
    },
  })

  const openDelegate = (task: WorkflowTask) => {
    setDelegateTask(task)
    setDelegateTo('')
    setDelegateNote('')
  }

  const submitDelegate = async () => {
    if (!delegateTask) return
    const to = delegateTo.trim()
    if (!to) {
      notify.error(t('tasks.delegate_required'))
      return
    }
    setDelegating(true)
    try {
      await signalStep(delegateTask.instance_id, 0, 'delegate', {
        delegate_to: to,
        notes: delegateNote.trim(),
      })
      void qc.invalidateQueries({ queryKey: ['workflow-tasks'] })
      notify.success(t('tasks.delegated'))
      setDelegateTask(null)
      setDelegateTo('')
      setDelegateNote('')
    } catch (e: unknown) {
      // An AxiosError is an Error whose message is a transport string, so the
      // server's reason (when it sends one) or the catalogue sentence is shown.
      notify.error(readErrorMessage(e) ?? t('tasks.delegate_error'))
    } finally {
      setDelegating(false)
    }
  }

  return (
    <section className="space-y-3">
      <div className="max-w-full overflow-x-auto p-1 -m-1">
        <SegmentedControl
          size="sm"
          aria-label={t('tasks.approvals_status')}
          value={filter}
          onValueChange={setFilter}
          options={FILTERS.map((f) => ({
            value: f,
            label: t(`tasks.filter_${f}`),
            testId: `approvals-filter-${f}`,
          }))}
          data-testid="approvals-filter"
        />
      </div>

      <div data-testid="approvals-list" aria-busy={isLoading}>
        {isLoading && (
          <Card className="divide-y divide-border overflow-hidden">
            {[0, 1, 2].map((i) => (
              <div key={i} data-testid="approval-skeleton" className="flex items-center gap-4 px-4 py-3">
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-48 max-w-full" />
                  <Skeleton className="h-3 w-72 max-w-full" />
                </div>
                <Skeleton className="h-6 w-20" />
              </div>
            ))}
          </Card>
        )}

        {isError && (
          <ErrorState
            message={t('errors.approvals_load', "Couldn't load approvals")}
            onRetry={() => void refetch()}
          />
        )}

        {!isLoading && !isError && tasks.length === 0 && (
          <EmptyState
            size="lg"
            headingLevel={2}
            icon={<CheckSquare />}
            title={t('tasks.no_approvals')}
            description={t('tasks.no_approvals_desc')}
          />
        )}

        {!isLoading && !isError && tasks.length > 0 && (
          <Card className="overflow-hidden">
            <ul className="divide-y divide-border">
              {tasks.map((task) => (
                <ApprovalRow
                  key={task.id}
                  task={task}
                  busy={decide.isPending}
                  onDecide={(outcome) => decide.mutate({ task, outcome })}
                  onDelegate={() => openDelegate(task)}
                />
              ))}
            </ul>
          </Card>
        )}
      </div>

      <Dialog
        open={delegateTask != null}
        onOpenChange={(o) => { if (!o) setDelegateTask(null) }}
        title={t('tasks.delegate_title')}
        description={
          delegateTask ? t('tasks.delegate_desc', { step: isolate(delegateTask.step_name) }) : undefined
        }
      >
        <form
          onSubmit={(e) => { e.preventDefault(); void submitDelegate() }}
          className="space-y-3"
        >
          <Input
            label={t('tasks.delegate_to')}
            value={delegateTo}
            onChange={(e) => setDelegateTo(e.target.value)}
            autoFocus
            required
            dir="ltr"
            data-testid="delegate-to-input"
          />
          <Input
            label={t('tasks.delegate_note')}
            value={delegateNote}
            onChange={(e) => setDelegateNote(e.target.value)}
            dir="auto"
            data-testid="delegate-note-input"
          />
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={() => setDelegateTask(null)} disabled={delegating}>
              {t('tasks.cancel')}
            </Button>
            <Button type="submit" loading={delegating} data-testid="delegate-submit">
              {t('tasks.delegate')}
            </Button>
          </div>
        </form>
      </Dialog>
    </section>
  )
}

interface ApprovalRowProps {
  task: WorkflowTask
  /** A decision is in flight (for any row): the actions wait. */
  busy: boolean
  onDecide: (outcome: 'approve' | 'reject') => void
  onDelegate: () => void
}

function ApprovalRow({ task, busy, onDecide, onDelegate }: ApprovalRowProps) {
  const { t } = useTranslation('common')
  const titleId = useId()
  const known = STATUS.get(task.status)
  const due = task.due_at ? formatRelativeTime(task.due_at) : '—'

  return (
    <li
      data-testid={`approval-row-${task.id}`}
      className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3"
    >
      <div className="min-w-0 flex-[1_1_240px]">
        {/* A step name is user text in either script. <bdi> isolates its
            direction without flipping the heading's own alignment (dir="auto"
            on a block would push an Arabic name to the far edge of an LTR row). */}
        <h3
          id={titleId}
          data-testid="approval-title"
          className="break-words text-sm font-medium leading-5 text-foreground"
        >
          <bdi>{task.step_name}</bdi>
        </h3>
        <p data-testid="approval-meta" className="mt-0.5 break-words text-xs leading-4 text-muted-foreground">
          {task.document_title && (
            <>
              <BdiSentence i18nKey="tasks.approval_on" name="title" value={task.document_title} />
              {' · '}
            </>
          )}
          <BdiSentence i18nKey="tasks.approval_assigned" name="when" value={formatRelativeTime(task.created_at)} />
          {due !== '—' && (
            <>
              {' · '}
              <BdiSentence i18nKey="tasks.approval_due" name="when" value={due} />
            </>
          )}
        </p>
      </div>

      <StatusBadge data-testid="approval-status" tone={known?.tone ?? 'muted'}>
        {known ? t(known.labelKey) : humanize(task.status)}
      </StatusBadge>

      {task.status === 'pending' && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            onClick={() => onDecide('approve')}
            disabled={busy}
            aria-describedby={titleId}
            data-testid={`approve-${task.id}`}
          >
            <Check aria-hidden="true" /> {t('tasks.approve')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => onDecide('reject')}
            disabled={busy}
            aria-describedby={titleId}
            data-testid={`reject-${task.id}`}
          >
            <X aria-hidden="true" /> {t('tasks.reject')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={onDelegate}
            disabled={busy}
            aria-describedby={titleId}
            data-testid={`delegate-${task.id}`}
          >
            <UserPlus aria-hidden="true" /> {t('tasks.delegate')}
          </Button>
          <Link
            to="/workflows/instances/$instanceId"
            params={{ instanceId: task.instance_id }}
            aria-describedby={titleId}
            className="inline-flex h-8 items-center rounded-md px-2 text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo"
          >
            {t('tasks.view_flow')}
          </Link>
        </div>
      )}
    </li>
  )
}
