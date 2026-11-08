// Submit for approval (spec §6.1): moves a draft to In review and starts the picked approval
// workflow on it. A workflow is required: in review with no workflow, nobody is asked to approve
// (the QA report's stuck document), and "approved" with no approver would not mean anything. This
// holds until BB-401 routes submissions on the server. A document that reached In review without
// a run all the same (the API, a start that failed) has InReviewNoRunBanner's way out.
import { useEffect, useId, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'

import { transitionLifecycle } from '@/api/documents'
import { attachWorkflowToDocument, getWorkflowDefinitions } from '@/api/workflows'
import { Label } from '@/components/ui/label'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/shadcn/alert-dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/shadcn/select'
import { canStart } from '@/components/workflows/validate'
import { useAppMutation } from '@/hooks/useAppMutation'
import { notify } from '@/lib/notify'
import { useUIStore } from '@/store/uiStore'

import { useViewer } from './ViewerContext'
import { lifecycleErrorMessage } from './submitState'

/** The document a submit is for, fixed when it is sent (the viewer can move on before it lands). */
type Target = { documentId: string; workspaceId: string }

// Each call reports its own failure below (a hold, a licence lock or no version in its own words, a
// failed workflow start as a partial success), so the client's toast would be a second one (PF-14).
const QUIET = { suppressErrorToast: true }

export function SubmitForApprovalDialog({ open, onOpenChange }: { open: boolean; onOpenChange(open: boolean): void }) {
  const { t } = useTranslation('documents')
  const { documentId, workspaceId, showTab } = useViewer()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const selectId = useId()
  const [definitionId, setDefinitionId] = useState('')
  // A double click must not send a second submit: the mutation's pending state reaches the button
  // a render later than the second click.
  const inFlight = useRef(false)
  // The toast below outlives this dialog: whether its viewer still shows the submitted document.
  const live = useRef({ mounted: false, documentId })
  useEffect(() => {
    live.current.documentId = documentId
  })
  useEffect(() => {
    const current = live.current
    current.mounted = true
    return () => {
      current.mounted = false
    }
  }, [])

  // "Open Workflow": on this viewer, the tab (and the inspector, if hidden); once the user has left
  // it or moved to another document, that document's page on its Workflow tab (C-M-6). A to-less
  // navigation would write the tab into whatever page is current.
  const openWorkflow = (target: Target) => {
    if (live.current.mounted && live.current.documentId === target.documentId) {
      showTab('workflow')
      return
    }
    useUIStore.getState().setViewerPrefs({ inspector: true })
    void navigate({
      to: '/workspaces/$workspaceId/documents/$documentId',
      params: { workspaceId: target.workspaceId, documentId: target.documentId },
      search: { tab: 'workflow' },
    })
  }

  // Same query as the Workflow tab's Start picker, loaded once the dialog opens.
  const definitions = useQuery({
    queryKey: ['workflow-definitions'],
    queryFn: getWorkflowDefinitions,
    enabled: open,
    staleTime: 60_000,
  })

  // Only what can start: the submit lands first, so a template the server refuses would leave the
  // document In review with nothing running.
  const startable = (definitions.data ?? []).filter(canStart)
  const noWorkflows = definitions.isSuccess && startable.length === 0

  // Each opening starts with no workflow picked.
  const setOpen = (next: boolean) => {
    if (!next) setDefinitionId('')
    onOpenChange(next)
  }

  const submit = useAppMutation({
    // Resolves to whether the picked workflow started. The submit failing is the mutation failing;
    // the start failing after it is a submit that went through, reported as such.
    mutationFn: async ({ picked, target }: { picked: string; target: Target }): Promise<{ started: boolean }> => {
      await transitionLifecycle(target.documentId, 'submit_for_review', undefined, QUIET)
      try {
        await attachWorkflowToDocument(target.documentId, picked, QUIET)
        return { started: true }
      } catch {
        return { started: false }
      }
    },
    onSuccess: ({ started }, { target }) => {
      void qc.invalidateQueries({ queryKey: ['document', target.documentId] })
      void qc.invalidateQueries({ queryKey: ['gql', 'document-detail', target.documentId] })
      void qc.invalidateQueries({ queryKey: ['workflow-instance', target.documentId] })
      setOpen(false)
      if (!started) {
        notify.error(t('viewer.submit.attach_failed'), {
          action: { label: t('viewer.submit.open_workflow'), onClick: () => openWorkflow(target) },
        })
      }
    },
    onError: (e) => notify.error(lifecycleErrorMessage(e, t('viewer.submit.failed'))),
    onSettled: () => {
      inFlight.current = false
    },
  })

  const confirm = () => {
    if (inFlight.current || !definitionId) return
    inFlight.current = true
    submit.mutate({ picked: definitionId, target: { documentId, workspaceId } })
  }

  // ConfirmDialog's shape (Cancel first and focused, Confirm keeps the dialog open while it runs),
  // composed from the primitives so the picker is body content and the description is the
  // sentence alone.
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('viewer.submit.title')}</AlertDialogTitle>
          <AlertDialogDescription>{t('viewer.submit.description')}</AlertDialogDescription>
        </AlertDialogHeader>
        {noWorkflows ? (
          <p className="mt-4 text-sm text-muted-foreground" data-testid="submit-no-workflows">
            {t('viewer.submit.no_workflows')}{' '}
            <Link to="/workflows" className="underline underline-offset-2" onClick={() => setOpen(false)}>
              {t('viewer.submit.set_up_workflows')}
            </Link>
          </p>
        ) : definitions.isError ? (
          <p className="mt-4 text-sm text-destructive" data-testid="submit-definitions-failed">
            {t('viewer.submit.definitions_failed')}
          </p>
        ) : (
          <div className="mt-4 space-y-1.5">
            <Label htmlFor={selectId}>{t('viewer.submit.workflow')}</Label>
            <Select value={definitionId} onValueChange={setDefinitionId} disabled={submit.isPending}>
              <SelectTrigger id={selectId}>
                <SelectValue placeholder={t('viewer.submit.choose')} />
              </SelectTrigger>
              <SelectContent>
                {startable.map((d) => (
                  <SelectItem key={d.id} value={d.id}>
                    {/* A user-named definition: in its own direction, in the list and in the trigger. */}
                    <span dir="auto">{d.name}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={submit.isPending}>{t('common:actions.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            disabled={submit.isPending || !definitionId}
            onClick={(e) => {
              // Radix would close the dialog on click; it stays open until the submit has landed.
              e.preventDefault()
              confirm()
            }}
          >
            {submit.isPending && <Loader2 aria-hidden="true" className="me-2 h-4 w-4 animate-spin" />}
            {t('viewer.actions.submit')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
