import { useState } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import arCommon from '../../../../public/locales/ar/common.json'
import { isolate } from '@/lib/bidi'
import { renderWithProviders } from '@/test/renderWithProviders'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { DashboardUploadDialog } from '@/components/documents/DashboardUploadDialog'
import { getWorkspaces, getFolders } from '@/api/workspaces'
import { useUpload } from '@/hooks/useUpload'
import { useUploadStore } from '@/store/uploadStore'
import { toast } from 'sonner'
import type { FilingDecision } from '@/components/documents/FilingSuggestionPanel'

// Dashboard upload entry point: pick a file, pick a workspace (required),
// optionally a folder; AI filing suggestions ride the existing
// FilingSuggestionPanel and land in the FilingDecision passed to
// useUpload (which applies folder/tags AND posts the training feedback —
// the dialog must NOT double-send feedback itself).

vi.mock('@/api/workspaces', () => ({
  getWorkspaces: vi.fn(),
  getFolders: vi.fn(),
}))

const uploadFilesMock = vi.fn().mockResolvedValue(undefined)
vi.mock('@/hooks/useUpload', () => ({
  useUpload: vi.fn(() => ({ uploadFiles: uploadFilesMock })),
}))

// The real useUpload hook writes upload progress/status into the global
// Zustand store (useUploadStore) as a side effect of uploadFiles — the
// dialog now reads that store to decide whether to claim success, so
// these tests seed it the same way the real hook would, via
// mockImplementationOnce on the mocked uploadFiles.
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

// Stub the panel: immediately hands the parent a canned decision (or
// null). The panel's own toggle/chip behavior is covered by its module.
let panelDecision: FilingDecision | null = null
vi.mock('@/components/documents/FilingSuggestionPanel', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/documents/FilingSuggestionPanel')>()),
  FilingSuggestionPanel: ({ onChange }: { onChange: (d: FilingDecision | null) => void }) => {
    // Fire once on mount, mimicking the real panel's onChange push.
    void Promise.resolve().then(() => onChange(panelDecision))
    return <div data-testid="filing-panel-stub" />
  },
}))

const DECISION: FilingDecision = {
  predictionId: 'p1',
  classAccepted: true,
  folderAccepted: true,
  tagsAccepted: ['invoice'],
  tagsRejected: [],
  finalClass: 'invoice',
  finalFolderId: 'f9',
  finalTags: ['invoice'],
  predictedClass: 'invoice',
  predictedClassScore: 0.92,
  predictedFolderId: 'f9',
  predictedFolderScore: 0.92,
  predictedTags: ['invoice'],
}

function pdf(name = 'inv.pdf') {
  return new File(['%PDF-1.4'], name, { type: 'application/pdf' })
}

beforeEach(() => {
  vi.clearAllMocks()
  uploadFilesMock.mockResolvedValue(undefined)
  panelDecision = null
  useUploadStore.setState({ uploads: new Map() })
  vi.mocked(getWorkspaces).mockResolvedValue([
    { id: 'w1', name: 'Default Workspace' } as never,
    { id: 'w2', name: 'Finance' } as never,
  ])
  vi.mocked(getFolders).mockResolvedValue([
    { id: 'root', name: 'Root' } as never,
    { id: 'f9', name: 'Invoices', parent_folder_id: 'root' } as never,
  ])
})

// QA #17.8: the pickers are the shared Select (a Radix combobox), not native <select>s. Their
// options exist only while the list is open, so a pick is a click on the trigger and on an option.
const workspaceSelect = () => screen.getByRole('combobox', { name: 'Workspace' })
const folderSelect = () => screen.getByRole('combobox', { name: /^folder/i })
async function pick(select: HTMLElement, option: string) {
  await userEvent.click(select)
  await userEvent.click(await screen.findByRole('option', { name: option }))
}
const pickWorkspace = async (name: string) => pick(await screen.findByRole('combobox', { name: 'Workspace' }), name)

async function arrange({ decision = null as FilingDecision | null } = {}) {
  panelDecision = decision
  const utils = renderWithProviders(<DashboardUploadDialog open onOpenChange={() => {}} />)
  const input = (await screen.findByTestId('dashboard-upload-input')) as HTMLInputElement
  return { ...utils, input }
}

describe('DashboardUploadDialog', () => {
  it('disables Upload until a file and workspace are chosen', async () => {
    const { input } = await arrange()
    const submit = screen.getByRole('button', { name: /^upload$/i })
    expect(submit).toHaveProperty('disabled', true)

    await userEvent.upload(input, pdf())
    expect(submit).toHaveProperty('disabled', true) // still no workspace

    await pickWorkspace('Default Workspace')
    await waitFor(() => expect(submit).toHaveProperty('disabled', false))
  })

  it('uploads with the panel decision so useUpload applies folder/tags + feedback', async () => {
    const { input } = await arrange({ decision: DECISION })
    await userEvent.upload(input, pdf())
    await pickWorkspace('Default Workspace')
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))

    await waitFor(() => expect(uploadFilesMock).toHaveBeenCalledTimes(1))
    const [files, decisions] = uploadFilesMock.mock.calls[0]
    expect(files).toHaveLength(1)
    expect(decisions?.[0]).toMatchObject({ predictionId: 'p1', folderAccepted: true, finalFolderId: 'f9' })
    // Hook got the workspace; folder left to the decision/root fallback.
    // (Not "last called" — the dialog resets its state after a
    // successful submit, so the final render calls the hook bare.)
    expect(vi.mocked(useUpload)).toHaveBeenCalledWith('w1', undefined)
  })

  it('a manual folder pick overrides the suggested folder', async () => {
    const { input } = await arrange({ decision: DECISION })
    await userEvent.upload(input, pdf())
    await pickWorkspace('Default Workspace')
    await pick(await screen.findByRole('combobox', { name: /^folder/i }), 'Root')
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))

    await waitFor(() => expect(uploadFilesMock).toHaveBeenCalledTimes(1))
    const [, decisions] = uploadFilesMock.mock.calls[0]
    // folderAccepted flipped off so the hook's folderId (manual pick) wins.
    expect(decisions?.[0]).toMatchObject({ folderAccepted: false })
    expect(vi.mocked(useUpload)).toHaveBeenCalledWith('w1', 'root')
  })

  it('uploads plainly when prediction is unavailable', async () => {
    const { input } = await arrange({ decision: null })
    await userEvent.upload(input, pdf())
    await pickWorkspace('Finance')
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))

    await waitFor(() => expect(uploadFilesMock).toHaveBeenCalledTimes(1))
    const [, decisions] = uploadFilesMock.mock.calls[0]
    expect(decisions).toBeUndefined()
  })

  it('opens pre-loaded when initialFiles are provided (drop on the dashboard card)', async () => {
    panelDecision = null
    renderWithProviders(
      <DashboardUploadDialog open onOpenChange={() => {}} initialFiles={[pdf('dropped.pdf')]} />,
    )
    expect(await screen.findByText('dropped.pdf')).toBeTruthy()
    // Workspace still required — Upload stays disabled until chosen.
    expect(screen.getByRole('button', { name: /^upload$/i })).toHaveProperty('disabled', true)
  })

  // `initialWorkspaceId`: the Workspaces page's empty-workspace "Upload" opens
  // the dialog already aimed at that workspace. It only takes effect when the
  // id is in the loaded list: the select's placeholder option is `disabled`, so
  // React would otherwise show the first enabled workspace for a value that
  // matches nothing while the state still said otherwise.
  it('initialWorkspaceId preselects the workspace', async () => {
    renderWithProviders(<DashboardUploadDialog open onOpenChange={() => {}} initialWorkspaceId="w2" />)
    await waitFor(() => expect(workspaceSelect()).toHaveTextContent('Finance'))
    // The folder list follows the preselected workspace.
    await waitFor(() => expect(getFolders).toHaveBeenCalledWith('w2'))
  })

  // A folder made at the top level sits inside the root folder: the parentless list does not have it.
  it('offers the folders inside the root folder, and still the root folder', async () => {
    vi.mocked(getFolders).mockImplementation(async (_ws, parentId) =>
      (parentId === 'root' ? [{ id: 'f-c', name: 'Contracts', parent_folder_id: 'root' }] : [{ id: 'root', name: 'Root' }]) as never,
    )
    await arrange()
    await pickWorkspace('Finance')
    await userEvent.click(folderSelect())
    expect(await screen.findByRole('option', { name: 'Contracts' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Root' })).toBeInTheDocument()
  })

  it('an unknown initialWorkspaceId leaves the placeholder selected', async () => {
    renderWithProviders(<DashboardUploadDialog open onOpenChange={() => {}} initialWorkspaceId="nope" />)
    const select = workspaceSelect()
    await waitFor(() => expect(select).toHaveTextContent('Select a workspace')) // the list has loaded
    expect(getFolders).not.toHaveBeenCalled()

    // A file alone must not enable Upload: no workspace is chosen.
    await userEvent.upload(screen.getByTestId('dashboard-upload-input'), pdf())
    expect(screen.getByRole('button', { name: /^upload$/i })).toHaveProperty('disabled', true)
    expect(select).toHaveTextContent('Select a workspace')
  })

  it('a later user pick beats initialWorkspaceId, even across a refetch of the list', async () => {
    const { client } = renderWithProviders(
      <DashboardUploadDialog open onOpenChange={() => {}} initialWorkspaceId="w2" />,
    )
    const select = workspaceSelect()
    await waitFor(() => expect(select).toHaveTextContent('Finance'))

    await pick(select, 'Default Workspace')
    expect(select).toHaveTextContent('Default Workspace')

    // The list refetches with different content (a new array), as a background
    // refresh would: the preselect must not snap the user's choice back to w2.
    vi.mocked(getWorkspaces).mockResolvedValue([
      { id: 'w1', name: 'Default Workspace' } as never,
      { id: 'w2', name: 'Finance' } as never,
      { id: 'w3', name: 'Operations' } as never,
    ])
    await client.invalidateQueries({ queryKey: ['workspaces'] })
    await waitFor(() => expect(getWorkspaces).toHaveBeenCalledTimes(2))
    await userEvent.click(select)
    await screen.findByRole('option', { name: 'Operations' })
    await userEvent.keyboard('{Escape}')
    expect(select).toHaveTextContent('Default Workspace')
  })

  it('a user pick made before initialWorkspaceId shows up in the list is not overridden when it does', async () => {
    // "w3" is not in the first list (say, a workspace created a moment ago).
    const { client } = renderWithProviders(
      <DashboardUploadDialog open onOpenChange={() => {}} initialWorkspaceId="w3" />,
    )
    const select = workspaceSelect()
    await waitFor(() => expect(select).toHaveTextContent('Select a workspace'))

    await pick(select, 'Default Workspace')
    vi.mocked(getWorkspaces).mockResolvedValue([
      { id: 'w1', name: 'Default Workspace' } as never,
      { id: 'w2', name: 'Finance' } as never,
      { id: 'w3', name: 'Operations' } as never,
    ])
    await client.invalidateQueries({ queryKey: ['workspaces'] })
    await waitFor(() => expect(getWorkspaces).toHaveBeenCalledTimes(2))
    await userEvent.click(select)
    await screen.findByRole('option', { name: 'Operations' })
    await userEvent.keyboard('{Escape}')
    expect(select).toHaveTextContent('Default Workspace')
  })

  it('applies initialWorkspaceId again when the dialog reopens, and closing resets it', async () => {
    function Harness() {
      const [open, setOpen] = useState(true)
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>reopen</button>
          <DashboardUploadDialog open={open} onOpenChange={setOpen} initialWorkspaceId="w2" />
        </>
      )
    }
    renderWithProviders(<Harness />)
    await waitFor(() => expect(workspaceSelect()).toHaveTextContent('Finance'))
    await pick(workspaceSelect(), 'Default Workspace')

    await userEvent.click(screen.getByRole('button', { name: /^cancel$/i }))
    await waitFor(() => expect(screen.queryByRole('combobox', { name: 'Workspace' })).not.toBeInTheDocument())

    await userEvent.click(screen.getByRole('button', { name: 'reopen' }))
    await waitFor(() => expect(workspaceSelect()).toHaveTextContent('Finance'))
  })

  it('without initialWorkspaceId nothing is preselected', async () => {
    renderWithProviders(<DashboardUploadDialog open onOpenChange={() => {}} />)
    const select = workspaceSelect()
    await waitFor(() => expect(select).toHaveTextContent('Select a workspace'))
  })

  // QA 2026-11-04 #17: the two pickers were native <select>s, the only ones left in the app's dialogs.
  it('uses the shared Select for the workspace and the folder, not native selects', async () => {
    await arrange()
    expect(document.querySelector('select')).toBeNull()
    const workspace = workspaceSelect()
    await waitFor(() => expect(workspace).toHaveTextContent('Select a workspace'))
    // The folder waits for a workspace.
    expect(folderSelect()).toBeDisabled()
    await pick(workspace, 'Default Workspace')
    await waitFor(() => expect(folderSelect()).toBeEnabled())
    expect(folderSelect()).toHaveTextContent('Workspace root')
  })

  it('the folder picker offers the workspace root first, then the folders, and root clears a pick', async () => {
    const { input } = await arrange()
    await userEvent.upload(input, pdf())
    await pickWorkspace('Default Workspace')
    const folder = await screen.findByRole('combobox', { name: /^folder/i })
    await waitFor(() => expect(folder).toBeEnabled())

    await userEvent.click(folder)
    const options = await screen.findAllByRole('option')
    expect(options.map((o) => o.textContent)).toEqual(['Workspace root', 'Root', 'Invoices'])
    await userEvent.click(screen.getByRole('option', { name: 'Invoices' }))
    expect(folder).toHaveTextContent('Invoices')
    await pick(folder, 'Workspace root')
    expect(folder).toHaveTextContent('Workspace root')

    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))
    await waitFor(() => expect(uploadFilesMock).toHaveBeenCalledTimes(1))
    expect(vi.mocked(useUpload)).toHaveBeenCalledWith('w1', undefined)
  })

  it('changing the workspace clears the folder pick', async () => {
    await arrange()
    await pickWorkspace('Default Workspace')
    const folder = await screen.findByRole('combobox', { name: /^folder/i })
    await waitFor(() => expect(folder).toBeEnabled())
    await pick(folder, 'Invoices')
    expect(folder).toHaveTextContent('Invoices')

    await pickWorkspace('Finance')
    await waitFor(() => expect(folder).toHaveTextContent('Workspace root'))
  })

  it('multi-file: decision applies to the first file only', async () => {
    const { input } = await arrange({ decision: DECISION })
    await userEvent.upload(input, [pdf('a.pdf'), pdf('b.pdf')])
    await pickWorkspace('Default Workspace')
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))

    await waitFor(() => expect(uploadFilesMock).toHaveBeenCalledTimes(1))
    const [files, decisions] = uploadFilesMock.mock.calls[0]
    expect(files).toHaveLength(2)
    expect(decisions).toHaveLength(2)
    expect(decisions[0]).toMatchObject({ predictionId: 'p1' })
    expect(decisions[1]).toBeNull()
  })

  // Fix-round-1: the dialog used to close with an unconditional "Upload
  // complete" toast even when uploadFiles resolved after every file in
  // the batch failed — a dishonest-UI defect. It now reads the same
  // global upload store UploadProgress.tsx renders from (useUploadStore)
  // to tell whether anything in THIS batch actually landed.
  it('does not show a success toast when every file in the batch fails', async () => {
    uploadFilesMock.mockImplementationOnce(async () => {
      // Mirrors what the real useUpload hook does on a failed upload:
      // addUpload then setStatus(..., 'failed', <message>).
      useUploadStore.getState().addUpload({
        id: 'batch-fail-1',
        file: pdf(),
        progress: 0,
        status: 'pending',
      })
      useUploadStore.getState().setStatus('batch-fail-1', 'failed', 'Storage refused the file')
    })

    const { input } = await arrange({ decision: null })
    await userEvent.upload(input, pdf())
    await pickWorkspace('Default Workspace')
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))

    await waitFor(() => expect(uploadFilesMock).toHaveBeenCalledTimes(1))
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('shows a success toast (with a View action) when at least one file completes', async () => {
    uploadFilesMock.mockImplementationOnce(async () => {
      // Mirrors what the real useUpload hook does on a successful
      // upload: addUpload then setStatus(..., 'completed').
      useUploadStore.getState().addUpload({
        id: 'batch-ok-1',
        file: pdf(),
        progress: 100,
        status: 'pending',
      })
      useUploadStore.getState().setStatus('batch-ok-1', 'completed')
    })

    const { input } = await arrange({ decision: null })
    await userEvent.upload(input, pdf())
    await pickWorkspace('Default Workspace')
    await userEvent.click(screen.getByRole('button', { name: /^upload$/i }))

    await waitFor(() => expect(uploadFilesMock).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    const [, opts] = vi.mocked(toast.success).mock.calls[0]
    expect(opts).toMatchObject({ action: { label: 'View' } })
  })
})

describe('DashboardUploadDialog accessibility', () => {
  it.each(AXE_MODES)('has no axe violations with the pickers filled in (%s; scans document.body, the dialog is a portal)', async (mode) => {
    panelDecision = null
    renderWithProviders(inMode(<DashboardUploadDialog open onOpenChange={() => {}} />, mode))
    await userEvent.upload(await screen.findByTestId('dashboard-upload-input'), pdf())
    await pickWorkspace('Default Workspace')
    await waitFor(() => expect(folderSelect()).toBeEnabled())
    await expectNoAxeViolations(document.body)
  })
})

// Review M9: the dialog's words come from the catalogue (they were hard-coded English).
describe('DashboardUploadDialog in Arabic', () => {
  beforeEach(async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
  })
  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage('en')
    })
  })

  it('reads its title, labels, placeholder, folder root, notes and buttons from the catalogue', async () => {
    const up = arCommon.upload
    renderWithProviders(<DashboardUploadDialog open onOpenChange={() => {}} />)
    const dialog = await screen.findByRole('dialog', { name: up.dialog_title })
    expect(dialog).toHaveTextContent(up.dialog_drop.replace(/<\/?strong>/g, ''))
    expect(dialog).toHaveTextContent(up.dialog_ai_note)
    const workspace = within(dialog).getByRole('combobox', { name: up.dialog_workspace })
    await waitFor(() => expect(workspace).toHaveTextContent(up.dialog_workspace_placeholder))
    const folder = within(dialog).getByRole('combobox', { name: `${up.dialog_folder} ${up.dialog_optional}` })
    expect(folder).toHaveTextContent(up.dialog_folder_root)
    expect(within(dialog).getByRole('button', { name: up.dialog_submit })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: arCommon.actions.cancel })).toBeInTheDocument()

    await userEvent.upload(screen.getByTestId('dashboard-upload-input'), pdf('عقد.pdf'))
    expect(within(dialog).getByRole('button', { name: up.dialog_remove_file.replace('{{name}}', isolate('عقد.pdf')) })).toBeInTheDocument()
  })

  it('says so in Arabic when there is no workspace yet', async () => {
    vi.mocked(getWorkspaces).mockResolvedValue([])
    renderWithProviders(<DashboardUploadDialog open onOpenChange={() => {}} />)
    expect(await screen.findByText(arCommon.upload.dialog_no_workspaces)).toBeInTheDocument()
  })
})
