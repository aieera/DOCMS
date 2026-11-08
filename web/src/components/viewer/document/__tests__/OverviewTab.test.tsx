// The Overview tab (Task 10): description, details, tags with the suggestion callout, tasks and
// custom fields, for a document that can be edited, one that cannot (`can_edit === false`) and one
// under legal hold. The hold cases are PF-1: the tag-suggestion review has no hold check on the
// server (DEF-11), so the Overview is the guard, and these tests replaced the regex over the old
// route's source (`routes/__tests__/-documents.legal-hold.test.ts`, deleted with the route in Task 14).
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { updateDocument } from '@/api/documents'
import { formatDateTime, formatFileSize } from '@/lib/formatters'
import { notify } from '@/lib/notify'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { server } from '@/test/mocks/server'

import { OverviewTab } from '../tabs/OverviewTab'
import arCommon from '../../../../../public/locales/ar/common.json'
import arDocuments from '../../../../../public/locales/ar/documents.json'
import { makeDoc, renderInViewer, type RenderInViewerOptions } from './viewerTestUtils'

vi.mock('@/api/documents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/documents')>()),
  updateDocument: vi.fn(),
}))
vi.mock('@/lib/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))
// The update hook's own default toast stays off: a failed save raises one toast, the component's.
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))

const MARKS = /[⁦-⁩]/g

const PENDING = { id: 's1', tag_name: 'party:acme', confidence: 0.95, status: 'pending', source: 'ner' }

function serve(over: { suggestions?: unknown[]; tasks?: unknown[]; schema?: Record<string, unknown> } = {}) {
  server.use(
    http.get('*/api/v1/documents/d1/tag-suggestions', () => HttpResponse.json({ suggestions: over.suggestions ?? [] })),
    http.get('*/api/v1/tasks', () => HttpResponse.json({ items: over.tasks ?? [], total: 0, limit: 20, offset: 0 })),
    http.get('*/api/v1/tenants/metadata-schema', () => HttpResponse.json({ json_schema: over.schema ?? {} })),
    http.get('*/api/v1/documents/d1/versions', () =>
      HttpResponse.json({
        versions: [
          { id: 'v2', version_number: 2, size_bytes: 10, created_at: '2026-01-06T09:00:00Z' },
          { id: 'v1', version_number: 1, size_bytes: 10, created_at: '2026-01-05T09:00:00Z' },
        ],
      }),
    ),
  )
}

const renderOverview = (opts: RenderInViewerOptions = {}) => renderInViewer(<OverviewTab />, opts)
const description = () => screen.getByRole('textbox', { name: 'Description' }) as HTMLTextAreaElement

beforeEach(() => {
  vi.mocked(updateDocument).mockReset()
  vi.mocked(updateDocument).mockResolvedValue({} as never)
  for (const fn of Object.values(notify)) vi.mocked(fn).mockClear()
  serve()
})

describe('<OverviewTab> description', () => {
  it('is a counted textarea of 3 rows with the viewer placeholder', () => {
    renderOverview()
    expect(description()).toHaveAttribute('id', 'viewer-desc')
    expect(description()).toHaveAttribute('rows', '3')
    expect(description()).toHaveAttribute('placeholder', "Say what this document is and why it's here, so others can find it")
    expect(screen.getByText('0 / 500')).toBeInTheDocument()
  })

  it('saves on blur and says so', async () => {
    const user = userEvent.setup()
    renderOverview()
    await user.type(description(), 'Signed copy')
    await user.tab()

    await waitFor(() => expect(updateDocument).toHaveBeenCalledTimes(1))
    expect(updateDocument).toHaveBeenCalledWith('d1', { description: 'Signed copy' }, expect.anything())
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Description saved', undefined))
  })

  it('offers Undo when it replaced a description', async () => {
    const user = userEvent.setup()
    renderOverview({ doc: { description: 'First draft' } })
    await user.clear(description())
    await user.type(description(), 'Final text')
    await user.tab()

    await waitFor(() =>
      expect(notify.success).toHaveBeenCalledWith('Description saved', expect.objectContaining({ undo: expect.any(Object) })),
    )
  })

  it('saves nothing past 500 characters and tells the user to shorten it', async () => {
    const user = userEvent.setup()
    renderOverview()
    // `user.type` would take 501 key presses; one change puts the text in at once.
    await user.click(description())
    fireEvent.change(description(), { target: { value: 'x'.repeat(501) } })
    await user.tab()

    expect(updateDocument).not.toHaveBeenCalled()
    expect(notify.error).toHaveBeenCalledWith('Shorten the description to 500 characters to save it')
  })
})

describe('<OverviewTab> details', () => {
  it('lists lifecycle, type with its MIME chip, size, workspace, uploader and upload time', () => {
    renderOverview()
    const details = within(screen.getByTestId('overview-details'))
    expect(details.getByRole('heading', { level: 2, name: 'Details' })).toBeInTheDocument()
    expect(details.getByText('Lifecycle')).toBeInTheDocument()
    expect(details.getByTestId('lifecycle-badge')).toHaveTextContent('Draft')
    expect(details.getByText('PDF document')).toBeInTheDocument()
    expect(details.getByText('Size')).toBeInTheDocument()
    // The size is NBSP-glued and bidi-isolated; the text matcher folds the NBSP into a space.
    expect(details.getByText(formatFileSize(2_411_724).replace(/\s/g, ' '))).toBeInTheDocument()
    expect(details.getByText('Uploaded by')).toBeInTheDocument()
    expect(details.getByText('Sam Rivera')).toBeInTheDocument()
    expect(details.getByText(formatDateTime('2026-01-05T09:00:00Z'))).toBeInTheDocument()
  })

  it('reads the MIME type left to right, in mono', () => {
    renderOverview()
    const mime = screen.getByText('application/pdf')
    expect(mime).toHaveAttribute('dir', 'ltr')
    expect(mime).toHaveClass('font-mono', 'text-[11px]')
  })

  it('links the workspace by name', () => {
    renderOverview({ workspaceName: 'Contracts' })
    const link = screen.getByRole('link', { name: 'Contracts' })
    expect(link).toHaveAttribute('href', '/workspaces/ws-1')
  })

  it('names a deleted uploader instead of "Unknown"', () => {
    renderOverview({ doc: { created_by_name: '', created_by: 'u-9' } })
    expect(screen.getByText('Deleted user')).toHaveAttribute(
      'title',
      'Uploaded by a user whose account has been removed from this tenant.',
    )
  })

  it('shows Unclassified until the document has a class, with the correction control', () => {
    renderOverview()
    const row = screen.getByText('Class').closest('div') as HTMLElement
    expect(within(row).getByText('Unclassified')).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: 'Correct classification' })).toBeInTheDocument()
  })

  // A held document cannot be changed, and a read-only user may not change it: no correction.
  it.each([
    ['held', { lifecycle_state: 'legal_hold' }],
    ['read-only', { permissions: { can_edit: false } }],
  ])('offers no classification correction on a %s document', (_name, doc) => {
    renderOverview({ doc })
    const row = screen.getByText('Class').closest('div') as HTMLElement
    expect(within(row).getByText('Unclassified')).toBeInTheDocument()
    expect(within(row).queryByRole('button', { name: 'Correct classification' })).not.toBeInTheDocument()
  })

  it('shows the document class when it has one', () => {
    renderOverview({ doc: { document_class: 'Contract' } })
    expect(screen.getByText('Contract')).toBeInTheDocument()
    expect(screen.queryByText('Unclassified')).not.toBeInTheDocument()
  })

  it.each([
    [1, '1 version'],
    [3, '3 versions'],
    // The gateway sends int64 counts as strings.
    ['3', '3 versions'],
    [0, '0 versions'],
  ])('counts the versions (%s) on the History button: %s', (count, text) => {
    renderOverview({ doc: { version_count: count as never } })
    expect(screen.getByTestId('open-version-history')).toHaveTextContent(text)
    expect(screen.getByTestId('open-version-history')).toHaveTextContent('History')
  })

  it('opens the version history in a Sheet', async () => {
    const user = userEvent.setup()
    renderOverview({ doc: { version_count: 2 } })
    await user.click(screen.getByTestId('open-version-history'))
    const sheet = await screen.findByRole('dialog', { name: 'Version history' })
    expect(await within(sheet).findByTestId('version-row-v2')).toBeInTheDocument()
  })
})

describe('<OverviewTab> tags', () => {
  it('edits tags with the 26px editor', () => {
    renderOverview({ doc: { tags: ['nda', 'q3'] } })
    expect(screen.getByRole('textbox', { name: 'Add a tag' })).toBeInTheDocument()
    // The tag in the button's name sits in a bidi isolate.
    expect(screen.getByRole('button', { name: (name) => name.replace(MARKS, '') === 'Remove nda' })).toBeInTheDocument()
  })

  it('says what tags are for when there are none', () => {
    renderOverview({ doc: { tags: [] } })
    expect(screen.getByText('No tags yet. Tags make this document easier to find and filter.')).toBeInTheDocument()
  })

  it('does not say it when the document has tags', () => {
    renderOverview({ doc: { tags: ['nda'] } })
    expect(screen.queryByText(/No tags yet/)).not.toBeInTheDocument()
  })

  // The hint invites an action (add tags) that a frozen document does not offer.
  it.each([
    ['held', { lifecycle_state: 'legal_hold', tags: [] }],
    ['read-only', { permissions: { can_edit: false }, tags: [] }],
  ])('leaves the hint out of a %s document with no tags', (_name, doc) => {
    renderOverview({ doc })
    expect(screen.queryByText(/No tags yet/)).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Add a tag' })).not.toBeInTheDocument()
  })

  it('offers the pending suggestion in the callout', async () => {
    serve({ suggestions: [PENDING] })
    renderOverview()
    expect(await screen.findByText(/Suggested tag:/)).toHaveTextContent('Suggested tag: party:acme')
    expect(screen.getByRole('button', { name: 'Accept' })).toBeInTheDocument()
  })
})

describe('<OverviewTab> tasks and custom fields', () => {
  it('has a Tasks section with Add task and the empty note', async () => {
    renderOverview()
    const tasks = within(screen.getByTestId('overview-tasks'))
    expect(tasks.getByRole('heading', { level: 2, name: 'Tasks' })).toBeInTheDocument()
    expect(tasks.getByRole('button', { name: 'Add task' })).toBeInTheDocument()
    expect(await tasks.findByText('No open tasks for this document.')).toBeInTheDocument()
  })

  it('shows the custom fields when the tenant has a schema', async () => {
    serve({ schema: { properties: { amount: { type: 'number' } } } })
    renderOverview({ doc: { custom_metadata: { amount: 5 } } })
    expect(await screen.findByTestId('custom-fields-sidebar')).toHaveTextContent('5')
  })

  it('has no custom-fields section without a schema', async () => {
    let asked = false
    server.use(
      http.get('*/api/v1/tenants/metadata-schema', () => {
        asked = true
        return HttpResponse.json({ json_schema: {} })
      }),
    )
    renderOverview()
    await waitFor(() => expect(asked).toBe(true))
    expect(screen.queryByTestId('custom-fields-sidebar')).not.toBeInTheDocument()
  })
})

describe('<OverviewTab> read-only document (can_edit === false)', () => {
  const READ_ONLY = { permissions: { can_edit: false }, description: 'Fixed', tags: ['nda', 'q3'] }

  it('shows the description as text, not a textbox', () => {
    renderOverview({ doc: READ_ONLY })
    expect(screen.queryByRole('textbox', { name: 'Description' })).not.toBeInTheDocument()
    expect(screen.getByText('Fixed')).toHaveAttribute('dir', 'auto')
  })

  it('shows the tags without an input or a Remove button', () => {
    renderOverview({ doc: READ_ONLY })
    expect(screen.getByText('nda')).toBeInTheDocument()
    expect(screen.getByText('q3')).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Add a tag' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Remove / })).not.toBeInTheDocument()
  })

  it('offers no Accept, and does not even ask for the suggestions', async () => {
    let asked = false
    server.use(
      http.get('*/api/v1/documents/d1/tag-suggestions', () => {
        asked = true
        return HttpResponse.json({ suggestions: [PENDING] })
      }),
    )
    renderOverview({ doc: READ_ONLY })
    await screen.findByText('No open tasks for this document.')
    expect(screen.queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument()
    expect(asked).toBe(false)
  })

  it('hides the custom-fields edit control (not held, cannot edit)', async () => {
    serve({ schema: { properties: { amount: { type: 'number' } } } })
    renderOverview({ doc: { ...READ_ONLY, custom_metadata: { amount: 5 } } })
    expect(await screen.findByTestId('custom-fields-sidebar')).toBeInTheDocument()
    expect(screen.queryByTestId('edit-custom-fields')).not.toBeInTheDocument()
  })

  it('still lets the version history be opened (viewing it is not editing)', () => {
    renderOverview({ doc: READ_ONLY })
    expect(screen.getByTestId('open-version-history')).toBeEnabled()
  })
})

describe('<OverviewTab> legal hold (PF-1)', () => {
  const HELD = { lifecycle_state: 'legal_hold', description: 'Frozen text', tags: ['nda'] }

  it('is the control: an editable document with a pending suggestion offers Accept', async () => {
    serve({ suggestions: [PENDING] })
    renderOverview()
    expect(await screen.findByRole('button', { name: 'Accept' })).toBeInTheDocument()
  })

  // The one control that is not frozen with the rest: the server allows `update_metadata` under
  // hold (model/lifecycle.go), so the custom fields follow `canEdit` alone. Do not "fix" this to
  // the description's rule.
  it('keeps the custom fields editable under hold (held, can edit)', async () => {
    serve({ schema: { properties: { amount: { type: 'number' } } } })
    renderOverview({ doc: { ...HELD, custom_metadata: { amount: 5 } } })
    expect(await screen.findByTestId('custom-fields-sidebar')).toBeInTheDocument()
    expect(screen.getByTestId('edit-custom-fields')).toBeInTheDocument()
  })

  it('hides the custom-fields edit control when held and the user cannot edit', async () => {
    serve({ schema: { properties: { amount: { type: 'number' } } } })
    renderOverview({ doc: { ...HELD, permissions: { can_edit: false }, custom_metadata: { amount: 5 } } })
    expect(await screen.findByTestId('custom-fields-sidebar')).toBeInTheDocument()
    expect(screen.queryByTestId('edit-custom-fields')).not.toBeInTheDocument()
  })

  it('offers no Accept for a held document, and never asks for the suggestions', async () => {
    let asked = false
    server.use(
      http.get('*/api/v1/documents/d1/tag-suggestions', () => {
        asked = true
        return HttpResponse.json({ suggestions: [PENDING] })
      }),
    )
    renderOverview({ doc: HELD })
    await screen.findByText('No open tasks for this document.')
    expect(screen.queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument()
    expect(screen.queryByText(/Suggested tag:/)).not.toBeInTheDocument()
    expect(asked).toBe(false)
  })

  it('also reads the proto enum the API sends', async () => {
    serve({ suggestions: [PENDING] })
    renderOverview({ doc: { ...HELD, lifecycle_state: 'LIFECYCLE_STATE_LEGAL_HOLD' } })
    await screen.findByText('No open tasks for this document.')
    expect(screen.queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument()
  })

  it('shows no tag input and no description textbox, only the text', () => {
    renderOverview({ doc: HELD })
    expect(screen.queryByRole('textbox', { name: 'Add a tag' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Remove / })).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Description' })).not.toBeInTheDocument()
    expect(screen.getByText('Frozen text')).toBeInTheDocument()
  })

  it('tells the version history the document is held: Upload new version answers with the hold, not a file picker', async () => {
    const user = userEvent.setup()
    renderOverview({ doc: HELD })
    await user.click(screen.getByTestId('open-version-history'))
    const sheet = await screen.findByRole('dialog', { name: 'Version history' })
    const input = await within(sheet).findByTestId('version-upload-input')
    const picker = vi.spyOn(input, 'click')
    await user.click(within(sheet).getByRole('button', { name: 'Upload new version' }))
    expect(notify.info).toHaveBeenCalledWith('1 selected item is under legal hold')
    expect(picker).not.toHaveBeenCalled()
  })

  it('and for an editable document the same button opens the file picker', async () => {
    const user = userEvent.setup()
    renderOverview()
    await user.click(screen.getByTestId('open-version-history'))
    const sheet = await screen.findByRole('dialog', { name: 'Version history' })
    const input = await within(sheet).findByTestId('version-upload-input')
    const picker = vi.spyOn(input, 'click')
    await user.click(within(sheet).getByRole('button', { name: 'Upload new version' }))
    expect(picker).toHaveBeenCalled()
    expect(notify.info).not.toHaveBeenCalled()
  })
})

describe('<OverviewTab> in Arabic', () => {
  beforeEach(async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
  })
  afterEach(async () => {
    await i18n.changeLanguage('en')
  })

  it('reads in Arabic: the details heading, the dual version count and the empty tags note', () => {
    renderOverview({ doc: { version_count: 2, tags: [] }, dir: 'rtl' })
    expect(screen.getByRole('heading', { level: 2, name: 'التفاصيل' })).toBeInTheDocument()
    expect(screen.getByTestId('open-version-history')).toHaveTextContent('إصداران')
    expect(screen.getByText('لا توجد وسوم بعد. تسهّل الوسوم العثور على هذا المستند وتصفيته.')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'الوصف' })).toHaveAttribute(
      'placeholder',
      'اذكر ما هذا المستند ولماذا هو هنا ليسهل على الآخرين العثور عليه',
    )
  })
})

describe('<OverviewTab> accessibility (axe x3)', () => {
  it('has no violations in light, dark and RTL', async () => {
    serve({ suggestions: [PENDING], schema: { properties: { amount: { type: 'number' } } } })
    for (const mode of AXE_MODES) {
      const r = renderInViewer(inMode(<OverviewTab />, mode), {
        doc: makeDoc({ tags: ['nda'], custom_metadata: { amount: 5 } }),
        dir: mode === 'rtl' ? 'rtl' : 'ltr',
      })
      await screen.findByTestId('custom-fields-sidebar')
      await expectNoAxeViolations(r.container)
      r.unmount()
    }
  })
})
