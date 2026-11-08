// Submit for approval (spec §6.1): when the header offers it, what Confirm sends, and how each
// failure is reported (one toast each, PF-14).
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { http, HttpResponse, type JsonBodyType } from 'msw'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import arCommon from '../../../../../public/locales/ar/common.json'
import arDocuments from '../../../../../public/locales/ar/documents.json'
import { notify } from '@/lib/notify'
import { useUIStore } from '@/store/uiStore'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { server } from '@/test/mocks/server'

import { SubmitForApprovalDialog } from '../SubmitForApprovalDialog'
import { lifecycleErrorMessage, submitButtonState } from '../submitState'
import { renderInViewer } from './viewerTestUtils'

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), message: vi.fn(), info: vi.fn(), warning: vi.fn() }),
}))

const RUNNABLE = [{ id: 's1', name: 'Approval', type: 'approval', assignee_id: 'u-2' }]
const DEFINITIONS = [
  { id: 'wf-1', tenant_id: 't-1', name: 'Contract review', steps: RUNNABLE, created_by: 'u-1', created_at: '', updated_at: '' },
  { id: 'wf-2', tenant_id: 't-1', name: 'Legal sign-off', steps: RUNNABLE, created_by: 'u-1', created_at: '', updated_at: '' },
]
// Saved before the server validated steps: its step has nobody to ask, so it could never start.
const BROKEN = {
  id: 'wf-3', tenant_id: 't-1', name: 'Nobody to ask', steps: [{ id: 's1', name: 'Approval', type: 'approval' }],
  created_by: 'u-1', created_at: '', updated_at: '',
}

let lifecycleBodies: unknown[]
let instanceBodies: unknown[]
let definitionReads: number
let calls: string[]

// The two refusals the lifecycle route really sends for a hold and a licence lock. It is served by
// grpc-gateway: a hold is FailedPrecondition, i.e. HTTP 400 with the gRPC status body; the only 423
// is the licence gate wrapping the whole mux (pkg/middleware/license.go).
const HOLD_400 = { status: 400, body: { code: 9, message: 'document is under legal hold', details: [] } }
const LICENCE_423 = {
  status: 423,
  body: { error: { code: 'license_locked', message: 'License expired — writes are locked. Renew to restore write access.' } },
}
const NO_VERSION_409 = { status: 409, body: { code: 10, message: 'document has no versions', details: [] } }
const DOWN_500 = { status: 500, body: { error: 'The lifecycle service is down' } }

type Refusal = { status: number; body: JsonBodyType }

/** The submit endpoints: each records what it was sent, and answers with `lifecycle` / `attach`. */
function serve({
  lifecycle,
  attach = 200,
  hold,
  definitions = DEFINITIONS,
}: { lifecycle?: Refusal; attach?: number; hold?: Promise<void>; definitions?: unknown[] } = {}) {
  server.use(
    http.get('*/api/v1/workflows/definitions', () => {
      definitionReads += 1
      return HttpResponse.json({ definitions })
    }),
    http.post('*/api/v1/documents/d1/lifecycle', async ({ request }) => {
      lifecycleBodies.push(await request.json())
      calls.push('lifecycle')
      if (hold) await hold
      return lifecycle
        ? HttpResponse.json(lifecycle.body, { status: lifecycle.status })
        : HttpResponse.json({ id: 'd1', lifecycle_state: 'in_review' })
    }),
    http.post('*/api/v1/workflows/instances', async ({ request }) => {
      instanceBodies.push(await request.json())
      calls.push('instance')
      return attach === 200
        ? HttpResponse.json({ id: 'wi-1', status: 'running' })
        : HttpResponse.json({ error: 'temporal unavailable' }, { status: attach })
    }),
    // Anything else the dialog might call is answered here, never by the network.
    http.all('*/api/v1/*', () => new HttpResponse(null, { status: 404 })),
  )
}

function open(opts: Parameters<typeof renderInViewer>[1] = {}) {
  const onOpenChange = vi.fn()
  const r = renderInViewer(<SubmitForApprovalDialog open onOpenChange={onOpenChange} />, opts)
  const invalidate = vi.spyOn(r.client, 'invalidateQueries')
  return { ...r, onOpenChange, invalidate }
}

const confirmButton = () => within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Submit for approval' })

async function pick(user: ReturnType<typeof userEvent.setup>, name = 'Contract review') {
  await waitFor(() => expect(definitionReads).toBeGreaterThan(0))
  await user.click(screen.getByRole('combobox', { name: 'Approval workflow' }))
  await user.click(await screen.findByRole('option', { name }))
}

beforeEach(() => {
  lifecycleBodies = []
  instanceBodies = []
  definitionReads = 0
  calls = []
  vi.mocked(toast.error).mockClear()
  vi.mocked(toast.success).mockClear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('submitButtonState', () => {
  it('offers Submit for a draft with a version that the user may edit and that is not held', () => {
    expect(submitButtonState({ lifecycle: 'LIFECYCLE_STATE_DRAFT', hasVersion: true, canEdit: true, onHold: false })).toBe('submit')
    expect(submitButtonState({ lifecycle: 'draft', hasVersion: true, canEdit: true, onHold: false })).toBe('submit')
  })

  it('says Submitted while the document is in review, in either wire shape', () => {
    expect(submitButtonState({ lifecycle: 'in_review', hasVersion: true, canEdit: true, onHold: false })).toBe('submitted')
    expect(submitButtonState({ lifecycle: 'LIFECYCLE_STATE_IN_REVIEW', hasVersion: true, canEdit: true, onHold: false })).toBe('submitted')
  })

  it('is hidden in every other case', () => {
    expect(submitButtonState({ lifecycle: 'active', hasVersion: true, canEdit: true, onHold: false })).toBe('hidden')
    expect(submitButtonState({ lifecycle: 'draft', hasVersion: false, canEdit: true, onHold: false })).toBe('hidden')
    expect(submitButtonState({ lifecycle: 'draft', hasVersion: true, canEdit: false, onHold: false })).toBe('hidden')
    expect(submitButtonState({ lifecycle: 'draft', hasVersion: true, canEdit: true, onHold: true })).toBe('hidden')
    expect(submitButtonState({ lifecycle: 'legal_hold', hasVersion: true, canEdit: true, onHold: true })).toBe('hidden')
    expect(submitButtonState({ lifecycle: undefined, hasVersion: true, canEdit: true, onHold: false })).toBe('hidden')
    expect(submitButtonState({ lifecycle: null, hasVersion: true, canEdit: true, onHold: false })).toBe('hidden')
  })
})

/** An axios-shaped failure. */
const failure = (status: number, data: unknown) => ({ isAxiosError: true, response: { status, data } })

describe('lifecycleErrorMessage', () => {
  it('reads a hold from the body, whatever the status', () => {
    expect(lifecycleErrorMessage(failure(HOLD_400.status, HOLD_400.body), 'fallback')).toBe('This document is under legal hold.')
    // The REST routes' shape.
    expect(lifecycleErrorMessage(failure(423, { type: 'LEGAL_HOLD', message: 'held' }), 'fallback')).toBe('This document is under legal hold.')
    expect(lifecycleErrorMessage(failure(423, { error: 'Document is under legal hold' }), 'fallback')).toBe('This document is under legal hold.')
  })

  it("never calls a licence lock a hold: it is the server's own sentence", () => {
    const text = lifecycleErrorMessage(failure(LICENCE_423.status, LICENCE_423.body), 'fallback')
    expect(text).toBe('License expired — writes are locked. Renew to restore write access.')
    expect(text).not.toMatch(/legal hold/i)
  })

  it('says a 409 means there is no file to submit', () => {
    expect(lifecycleErrorMessage(failure(NO_VERSION_409.status, NO_VERSION_409.body), 'fallback')).toBe(
      'Upload a file before submitting it for approval.',
    )
  })

  it("gives any other failure the server's reason, else the fallback", () => {
    expect(lifecycleErrorMessage(failure(DOWN_500.status, DOWN_500.body), 'fallback')).toBe('The lifecycle service is down')
    expect(lifecycleErrorMessage(failure(502, ''), 'fallback')).toBe('fallback')
    expect(lifecycleErrorMessage(new Error('Network Error'), 'fallback')).toBe('fallback')
    expect(lifecycleErrorMessage(undefined, 'fallback')).toBe('fallback')
  })

  it('says a hold in the language of the page', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.changeLanguage('ar')
    try {
      expect(lifecycleErrorMessage(failure(HOLD_400.status, HOLD_400.body), 'fallback')).toBe(arCommon.errors.legal_hold)
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})

describe('<SubmitForApprovalDialog>', () => {
  it('asks to confirm, and needs a workflow to be picked first', async () => {
    serve()
    open()
    const dialog = screen.getByRole('alertdialog', { name: 'Submit for approval?' })
    // The sentence alone: the picker is body content with its own label, not part of the description.
    expect(dialog).toHaveAccessibleDescription('Reviewers will see it as In review.')
    expect(within(dialog).getByRole('combobox', { name: 'Approval workflow' })).toHaveTextContent('Choose a workflow')
    expect(confirmButton()).toBeDisabled()
  })

  // QA: a submit with None asked nobody to approve, and left the document In review for good.
  it('offers no way to submit without a workflow', async () => {
    serve()
    const user = userEvent.setup()
    open()
    await waitFor(() => expect(definitionReads).toBe(1))
    await user.click(screen.getByRole('combobox', { name: 'Approval workflow' }))
    const names = (await screen.findAllByRole('option')).map((o) => o.textContent)
    expect(names).toEqual(['Contract review', 'Legal sign-off'])
  })

  it('sends nothing on a Confirm with no pick', async () => {
    serve()
    open()
    fireEvent.click(confirmButton())
    await new Promise((r) => setTimeout(r, 20))
    expect(lifecycleBodies).toEqual([])
  })

  it('leaves out a template that could not start', async () => {
    serve({ definitions: [...DEFINITIONS, BROKEN] })
    const user = userEvent.setup()
    open()
    await waitFor(() => expect(definitionReads).toBe(1))
    await user.click(screen.getByRole('combobox', { name: 'Approval workflow' }))
    const names = (await screen.findAllByRole('option')).map((o) => o.textContent)
    expect(names).toEqual(['Contract review', 'Legal sign-off'])
  })

  it('says so, and where to make one, when there is no workflow to pick', async () => {
    serve({ definitions: [BROKEN] })
    open()
    expect(await screen.findByTestId('submit-no-workflows')).toHaveTextContent('No approval workflow can take this yet.')
    expect(screen.getByRole('link', { name: 'Set up workflows' })).toHaveAttribute('href', '/workflows')
    expect(screen.queryByRole('combobox', { name: 'Approval workflow' })).not.toBeInTheDocument()
    expect(confirmButton()).toBeDisabled()
  })

  it('says when the workflows could not be read', async () => {
    serve()
    server.use(http.get('*/api/v1/workflows/definitions', () => HttpResponse.json({ error: 'down' }, { status: 500 })))
    open()
    expect(await screen.findByTestId('submit-definitions-failed')).toHaveTextContent("Couldn't load the approval workflows.")
    expect(confirmButton()).toBeDisabled()
  })

  it('reads no definitions while it is closed', async () => {
    serve()
    renderInViewer(<SubmitForApprovalDialog open={false} onOpenChange={vi.fn()} />)
    await new Promise((r) => setTimeout(r, 20))
    expect(definitionReads).toBe(0)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('starts the picked workflow after the submit', async () => {
    serve()
    const user = userEvent.setup()
    const { onOpenChange, invalidate } = open()
    await pick(user, 'Contract review')
    await user.click(confirmButton())
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(lifecycleBodies).toEqual([{ action: 'LIFECYCLE_ACTION_SUBMIT_FOR_REVIEW' }])
    expect(instanceBodies).toEqual([{ document_id: 'd1', definition_id: 'wf-1' }])
    expect(calls).toEqual(['lifecycle', 'instance'])
    const keys = invalidate.mock.calls.map(([f]) => f?.queryKey)
    expect(keys).toEqual(expect.arrayContaining([['document', 'd1'], ['gql', 'document-detail', 'd1'], ['workflow-instance', 'd1']]))
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('sends one lifecycle POST on a double click', async () => {
    let release!: () => void
    serve({ hold: new Promise<void>((r) => { release = r }) })
    const user = userEvent.setup()
    const { onOpenChange } = open()
    await pick(user)
    await user.dblClick(confirmButton())
    release()
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(lifecycleBodies).toHaveLength(1)
  })

  it('sends one lifecycle POST for two clicks in the same tick, before the pending state renders', async () => {
    let release!: () => void
    serve({ hold: new Promise<void>((r) => { release = r }) })
    const user = userEvent.setup()
    const { onOpenChange } = open()
    await pick(user)
    const confirm = confirmButton()
    fireEvent.click(confirm)
    fireEvent.click(confirm)
    await waitFor(() => expect(lifecycleBodies).toHaveLength(1))
    release()
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(lifecycleBodies).toHaveLength(1)
  })

  it('disables Confirm while the submit is in flight', async () => {
    let release!: () => void
    serve({ hold: new Promise<void>((r) => { release = r }) })
    const user = userEvent.setup()
    const { onOpenChange } = open()
    await pick(user)
    await user.click(confirmButton())
    await waitFor(() => expect(confirmButton()).toBeDisabled())
    release()
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  })

  it('reports a workflow that did not start after a successful submit, once, with a way to the Workflow tab', async () => {
    serve({ attach: 500 })
    const user = userEvent.setup()
    const notifyError = vi.spyOn(notify, 'error')
    const { set, showTab, onOpenChange, invalidate } = open()
    await pick(user, 'Contract review')
    await user.click(confirmButton())

    await waitFor(() => expect(notifyError).toHaveBeenCalledTimes(1))
    const [message, opts] = notifyError.mock.calls[0]
    expect(message).toBe("Submitted, but the workflow didn't start")
    expect(opts?.action?.label).toBe('Open Workflow')
    opts?.action?.onClick()
    // Still on this document: the one "show tab" path, which also shows a hidden inspector (C-I-1).
    expect(showTab).toHaveBeenCalledWith('workflow')
    expect(set).not.toHaveBeenCalled()
    // The submit itself went through: the dialog closes and the document is read again.
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(invalidate.mock.calls.map(([f]) => f?.queryKey)).toEqual(expect.arrayContaining([['document', 'd1']]))
    // One toast: the client's own 5xx toast is kept out.
    expect(toast.error).toHaveBeenCalledTimes(1)
  })

  // C-M-6: the toast outlives the viewer. Clicked after the user left, its action used to write
  // `?tab=workflow` into whatever page was current; it now opens this document's Workflow tab.
  it("opens the document's Workflow tab from the toast after the viewer is gone", async () => {
    serve({ attach: 500 })
    useUIStore.getState().setViewerPrefs({ inspector: false })
    const user = userEvent.setup()
    const notifyError = vi.spyOn(notify, 'error')
    const r = open({ doc: { workspace_id: 'ws-2' } })
    const navigate = vi.spyOn(r.router, 'navigate')
    await pick(user, 'Contract review')
    await user.click(confirmButton())
    await waitFor(() => expect(notifyError).toHaveBeenCalledTimes(1))
    r.unmount()

    notifyError.mock.calls[0][1]?.action?.onClick()
    expect(r.showTab).not.toHaveBeenCalled()
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: '/workspaces/$workspaceId/documents/$documentId',
        params: { workspaceId: 'ws-2', documentId: 'd1' },
        search: { tab: 'workflow' },
      }),
    )
    expect(useUIStore.getState().viewer.inspector).toBe(true)
    useUIStore.getState().setViewerPrefs({ inspector: true })
  })

  it.each([
    ['no version (409)', NO_VERSION_409, 'Upload a file before submitting it for approval.'],
    ['a legal hold (the gateway 400)', HOLD_400, 'This document is under legal hold.'],
    ['a licence lock (423)', LICENCE_423, 'License expired — writes are locked. Renew to restore write access.'],
  ])('says what %s means, in one toast, and keeps the dialog open', async (_name, refusal, text) => {
    serve({ lifecycle: refusal })
    const user = userEvent.setup()
    const { onOpenChange } = open()
    await pick(user)
    await user.click(confirmButton())
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(vi.mocked(toast.error).mock.calls[0][0]).toBe(text)
    expect(instanceBodies).toEqual([])
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
    expect(confirmButton()).toBeEnabled()
  })

  it("reports any other failure with the server's reason, and nothing is attached", async () => {
    serve({ lifecycle: DOWN_500 })
    const user = userEvent.setup()
    open()
    await pick(user, 'Contract review')
    await user.click(confirmButton())
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(vi.mocked(toast.error).mock.calls[0][0]).toBe('The lifecycle service is down')
    expect(instanceBodies).toEqual([])
  })

  it('starts with nothing picked again when it is opened anew', async () => {
    serve()
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    const { rerender } = renderInViewer(<SubmitForApprovalDialog open onOpenChange={onOpenChange} />)
    await pick(user, 'Contract review')
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    rerender(<SubmitForApprovalDialog open={false} onOpenChange={onOpenChange} />)
    rerender(<SubmitForApprovalDialog open onOpenChange={onOpenChange} />)
    expect(await screen.findByRole('combobox', { name: 'Approval workflow' })).toHaveTextContent('Choose a workflow')
  })

  it('reads in Arabic', async () => {
    serve()
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    try {
      open({ dir: 'rtl' })
      expect(screen.getByRole('alertdialog', { name: 'إرسال للموافقة؟' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'إرسال للموافقة' })).toBeInTheDocument()
    } finally {
      await i18n.changeLanguage('en')
    }
  })

  it('has no axe violations (light, dark, RTL)', async () => {
    serve()
    for (const mode of AXE_MODES) {
      const r = renderInViewer(inMode(<SubmitForApprovalDialog open onOpenChange={vi.fn()} />, mode))
      await expectNoAxeViolations(screen.getByRole('alertdialog'))
      r.unmount()
    }
  })
})
