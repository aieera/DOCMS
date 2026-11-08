// Custom fields (Task 10): the route's `CustomFieldsSidebarSlot`, `EditCustomFieldsSheet` and
// `FieldRenderer`, moved into the viewer with their ids and with every literal as a `viewer.custom.*`
// key. The one change in behaviour is `readOnly`, which hides the edit control (spec 13).
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { http, HttpResponse } from 'msw'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { updateDocument } from '@/api/documents'
import { isolate } from '@/lib/bidi'
import { notify } from '@/lib/notify'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { server } from '@/test/mocks/server'
import type { Document } from '@/types/api'

import arCommon from '../../../../../public/locales/ar/common.json'
import arDocuments from '../../../../../public/locales/ar/documents.json'
import { CustomFieldsSection } from '../CustomFieldsSection'
import { makeDoc, renderInViewer } from './viewerTestUtils'

vi.mock('@/api/documents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/documents')>()),
  updateDocument: vi.fn(),
}))
vi.mock('@/lib/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))
// A failed save raises one toast, the section's own: the hook's default stays off.
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))

function schema(json: Record<string, unknown>) {
  server.use(http.get('*/api/v1/tenants/metadata-schema', () => HttpResponse.json({ json_schema: json })))
}

function renderSection(doc: Partial<Document> = {}, readOnly?: boolean) {
  const d = makeDoc(doc)
  return renderInViewer(<CustomFieldsSection doc={d} readOnly={readOnly} />, { doc })
}

beforeEach(() => {
  vi.mocked(updateDocument).mockReset()
  vi.mocked(updateDocument).mockResolvedValue({} as never)
  for (const fn of Object.values(notify)) vi.mocked(fn).mockClear()
  for (const fn of Object.values(toast)) vi.mocked(fn).mockClear()
})

describe('<CustomFieldsSection>', () => {
  it('renders nothing for a schema with no properties', async () => {
    let asked = false
    server.use(
      http.get('*/api/v1/tenants/metadata-schema', () => {
        asked = true
        return HttpResponse.json({ json_schema: { properties: {} } })
      }),
    )
    const { container } = renderSection()
    await waitFor(() => expect(asked).toBe(true))
    await waitFor(() => expect(container).toBeEmptyDOMElement())
  })

  it('shows a filled field with its tidied label and value', async () => {
    schema({ properties: { amount: {} } })
    renderSection({ custom_metadata: { amount: 5 } })
    const section = await screen.findByTestId('custom-fields-sidebar')
    expect(within(section).getByRole('heading', { level: 2, name: 'Custom fields' })).toBeInTheDocument()
    expect(within(section).getByText('Amount')).toBeInTheDocument()
    expect(within(section).getByText('5')).toBeInTheDocument()
  })

  it('labels a field by its schema title and marks a required one', async () => {
    schema({ properties: { inv: { title: 'Invoice number' } }, required: ['inv'] })
    renderSection()
    const section = await screen.findByTestId('custom-fields-sidebar')
    expect(within(section).getByText('Invoice number')).toBeInTheDocument()
    // A required field stays visible while empty, with a dash and the asterisk.
    expect(within(section).getByText('required')).toBeInTheDocument()
    expect(within(section).getByText('—')).toBeInTheDocument()
  })

  it('shows an object value as JSON', async () => {
    schema({ properties: { meta: {} } })
    renderSection({ custom_metadata: { meta: { a: 1 } } })
    expect(await screen.findByText('{"a":1}')).toBeInTheDocument()
  })

  it('collapses empty optional fields behind a toggle that counts them', async () => {
    const user = userEvent.setup()
    schema({ properties: { a: {}, b: {}, c: {} } })
    renderSection({ custom_metadata: { a: 'x' } })
    const toggle = await screen.findByTestId('toggle-empty-custom-fields')
    expect(toggle).toHaveTextContent('Show 2 empty optional fields')
    expect(screen.queryByText('B')).not.toBeInTheDocument()
    await user.click(toggle)
    expect(screen.getByText('B')).toBeInTheDocument()
    expect(screen.getByText('C')).toBeInTheDocument()
    expect(toggle).toHaveTextContent('Hide 2 empty optional fields')
  })

  it('says "field" in the singular for one', async () => {
    schema({ properties: { a: {}, b: {} } })
    renderSection({ custom_metadata: { a: 'x' } })
    expect(await screen.findByTestId('toggle-empty-custom-fields')).toHaveTextContent('Show 1 empty optional field')
  })

  it('has no toggle when every field is shown', async () => {
    schema({ properties: { a: {} } })
    renderSection({ custom_metadata: { a: 'x' } })
    await screen.findByTestId('custom-fields-sidebar')
    expect(screen.queryByTestId('toggle-empty-custom-fields')).not.toBeInTheDocument()
  })
})

describe('<CustomFieldsSection> editing', () => {
  it('opens the edit sheet from the pencil', async () => {
    const user = userEvent.setup()
    schema({ properties: { amount: { type: 'number' } } })
    renderSection({ custom_metadata: { amount: 5 } })
    await user.click(await screen.findByTestId('edit-custom-fields'))
    const sheet = await screen.findByRole('dialog', { name: 'Edit custom fields' })
    expect(within(sheet).getByLabelText('amount')).toHaveValue(5)
  })

  it('hides the pencil when read-only, and still shows the values', async () => {
    schema({ properties: { amount: {} } })
    renderSection({ custom_metadata: { amount: 5 } }, true)
    const section = await screen.findByTestId('custom-fields-sidebar')
    expect(within(section).getByText('5')).toBeInTheDocument()
    expect(screen.queryByTestId('edit-custom-fields')).not.toBeInTheDocument()
  })

  it('saves the edited values (empty optional ones dropped), says so and closes', async () => {
    const user = userEvent.setup()
    schema({ properties: { note: { description: 'Note' }, amount: { description: 'Amount', type: 'number' } } })
    renderSection({ custom_metadata: { note: 'old' } })
    await user.click(await screen.findByTestId('edit-custom-fields'))
    const sheet = await screen.findByRole('dialog', { name: 'Edit custom fields' })
    await user.clear(within(sheet).getByLabelText('Note'))
    fireEvent.change(within(sheet).getByLabelText('Amount'), { target: { value: '12' } })
    await user.click(within(sheet).getByTestId('save-custom-fields'))

    await waitFor(() => expect(updateDocument).toHaveBeenCalledTimes(1))
    expect(updateDocument).toHaveBeenCalledWith('d1', { custom_metadata: { amount: 12 } }, expect.anything())
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Custom fields saved'))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit custom fields' })).not.toBeInTheDocument())
  })

  it('starts from the saved values each time it opens: a cancelled edit is not kept', async () => {
    const user = userEvent.setup()
    schema({ properties: { note: { description: 'Note' } } })
    renderSection({ custom_metadata: { note: 'old' } })
    await user.click(await screen.findByTestId('edit-custom-fields'))
    let sheet = await screen.findByRole('dialog', { name: 'Edit custom fields' })
    await user.type(within(sheet).getByLabelText('Note'), ' changed')
    await user.click(within(sheet).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit custom fields' })).not.toBeInTheDocument())
    expect(updateDocument).not.toHaveBeenCalled()

    await user.click(screen.getByTestId('edit-custom-fields'))
    sheet = await screen.findByRole('dialog', { name: 'Edit custom fields' })
    expect(within(sheet).getByLabelText('Note')).toHaveValue('old')
  })

  // A required text or number input is stopped by the browser's own validation before the form
  // submits, so the toast is for the kinds that have no `required` attribute: enum and array.
  // Named as the field list names it (fieldLabel: the title, else the tidied key), never by its
  // description, which is helper text such as a placeholder (C-M-17).
  it('refuses to save with a required field empty, naming it', async () => {
    const user = userEvent.setup()
    schema({
      properties: { inv: { title: 'Invoice number', description: 'e.g. INV-2026-0042', enum: ['A', 'B'] } },
      required: ['inv'],
    })
    renderSection()
    await user.click(await screen.findByTestId('edit-custom-fields'))
    const sheet = await screen.findByRole('dialog', { name: 'Edit custom fields' })
    await user.click(within(sheet).getByTestId('save-custom-fields'))
    expect(updateDocument).not.toHaveBeenCalled()
    expect(notify.error).toHaveBeenCalledWith(`${isolate('Invoice number')} is required`)
  })

  it('counts several missing required fields', async () => {
    const user = userEvent.setup()
    schema({ properties: { a: { enum: ['x'] }, b: { type: 'array' } }, required: ['a', 'b'] })
    renderSection()
    await user.click(await screen.findByTestId('edit-custom-fields'))
    const sheet = await screen.findByRole('dialog', { name: 'Edit custom fields' })
    await user.click(within(sheet).getByTestId('save-custom-fields'))
    expect(updateDocument).not.toHaveBeenCalled()
    expect(notify.error).toHaveBeenCalledWith('2 required fields missing')
  })

  it('reports a failed save once, and keeps the sheet open', async () => {
    const user = userEvent.setup()
    vi.mocked(updateDocument).mockRejectedValue(new Error('Server said no'))
    schema({ properties: { note: { description: 'Note' } } })
    renderSection({ custom_metadata: { note: 'old' } })
    await user.click(await screen.findByTestId('edit-custom-fields'))
    const sheet = await screen.findByRole('dialog', { name: 'Edit custom fields' })
    await user.type(within(sheet).getByLabelText('Note'), '!')
    await user.click(within(sheet).getByTestId('save-custom-fields'))

    await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))
    // One failure, one toast: the update hook's own default toast (sonner) stays off.
    expect(toast.error).not.toHaveBeenCalled()
    expect(notify.success).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: 'Edit custom fields' })).toBeInTheDocument()
  })

  it('still reports a save that finishes after the sheet was dismissed (Escape)', async () => {
    const user = userEvent.setup()
    // The save stays in flight until the test lets it go.
    let finish: () => void = () => {}
    vi.mocked(updateDocument).mockReturnValue(new Promise((resolve) => (finish = () => resolve({} as never))))
    schema({ properties: { note: { description: 'Note' } } })
    renderSection({ custom_metadata: { note: 'old' } })
    await user.click(await screen.findByTestId('edit-custom-fields'))
    const sheet = await screen.findByRole('dialog', { name: 'Edit custom fields' })
    await user.type(within(sheet).getByLabelText('Note'), '!')
    await user.click(within(sheet).getByTestId('save-custom-fields'))
    await waitFor(() => expect(updateDocument).toHaveBeenCalledTimes(1))

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit custom fields' })).not.toBeInTheDocument())
    expect(notify.success).not.toHaveBeenCalled()

    finish()
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Custom fields saved'))
    expect(notify.success).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog', { name: 'Edit custom fields' })).not.toBeInTheDocument()
  })
})

describe('<CustomFieldsSection> field kinds', () => {
  async function openSheet(props: Record<string, unknown>, doc: Partial<Document> = {}) {
    const user = userEvent.setup()
    schema({ properties: { f: { description: 'Field', ...props } } })
    renderSection(doc)
    await user.click(await screen.findByTestId('edit-custom-fields'))
    return { user, sheet: await screen.findByRole('dialog', { name: 'Edit custom fields' }) }
  }

  it('boolean: a checkbox', async () => {
    const { user, sheet } = await openSheet({ type: 'boolean' })
    const box = within(sheet).getByRole('checkbox', { name: /Field/ })
    expect(box).not.toBeChecked()
    await user.click(box)
    await user.click(within(sheet).getByTestId('save-custom-fields'))
    await waitFor(() => expect(updateDocument).toHaveBeenCalledWith('d1', { custom_metadata: { f: true } }, expect.anything()))
  })

  it('integer: a number input that truncates', async () => {
    const { sheet } = await openSheet({ type: 'integer' })
    const input = within(sheet).getByLabelText('Field')
    expect(input).toHaveAttribute('type', 'number')
    expect(input).toHaveAttribute('step', '1')
  })

  it('array: comma-separated, labelled as such', async () => {
    const { user, sheet } = await openSheet({ type: 'array' })
    const input = within(sheet).getByLabelText('Field (comma-separated)')
    expect(input).toHaveAttribute('placeholder', 'a, b, c')
    fireEvent.change(input, { target: { value: 'x, y ,, z' } })
    await user.click(within(sheet).getByTestId('save-custom-fields'))
    await waitFor(() =>
      expect(updateDocument).toHaveBeenCalledWith('d1', { custom_metadata: { f: ['x', 'y', 'z'] } }, expect.anything()),
    )
  })

  // The field used to be re-joined from the parsed list on every keystroke, so a typed comma
  // vanished at once and only a paste could hold two values.
  it('array: a comma can be typed, key by key', async () => {
    const { user, sheet } = await openSheet({ type: 'array' })
    const input = within(sheet).getByLabelText('Field (comma-separated)')
    await user.type(input, 'x, y')
    expect(input).toHaveValue('x, y')
    await user.click(within(sheet).getByTestId('save-custom-fields'))
    await waitFor(() =>
      expect(updateDocument).toHaveBeenCalledWith('d1', { custom_metadata: { f: ['x', 'y'] } }, expect.anything()),
    )
  })

  it('array: starts from the saved list', async () => {
    const { sheet } = await openSheet({ type: 'array' }, { custom_metadata: { f: ['x', 'y'] } })
    expect(within(sheet).getByLabelText('Field (comma-separated)')).toHaveValue('x, y')
  })

  it.each([
    ['date', 'date'],
    ['email', 'email'],
    ['uri', 'url'],
  ])('string with format %s: an input of type %s', async (format, type) => {
    const { sheet } = await openSheet({ type: 'string', format })
    expect(within(sheet).getByLabelText('Field')).toHaveAttribute('type', type)
  })

  it('enum: a select with a None option for an optional field', async () => {
    const { user, sheet } = await openSheet({ enum: ['red', 'blue'] })
    await user.click(within(sheet).getByRole('combobox', { name: 'Field' }))
    const options = (await screen.findAllByRole('option')).map((o) => o.textContent)
    expect(options).toEqual(['— None —', 'red', 'blue'])
  })
})

describe('<CustomFieldsSection> in Arabic', () => {
  beforeEach(async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
  })
  afterEach(async () => {
    await i18n.changeLanguage('en')
  })

  // An Arabic keyboard types «،», not the ASCII comma (C-M-8).
  it('array: splits on the Arabic comma too, and shows it in its placeholder and the saved list', async () => {
    const user = userEvent.setup()
    schema({ properties: { f: { description: 'حقل', type: 'array' } } })
    renderSection({ custom_metadata: { f: ['س', 'ص'] } })
    await user.click(await screen.findByTestId('edit-custom-fields'))
    const sheet = await screen.findByRole('dialog', { name: arDocuments.viewer.custom.edit })
    const input = within(sheet).getByRole('textbox')
    expect(input).toHaveAttribute('placeholder', 'أ، ب، ج')
    expect(input).toHaveValue('س، ص')
    await user.clear(input)
    await user.type(input, 'أ، ب, ج')
    await user.click(within(sheet).getByTestId('save-custom-fields'))
    await waitFor(() =>
      expect(updateDocument).toHaveBeenCalledWith('d1', { custom_metadata: { f: ['أ', 'ب', 'ج'] } }, expect.anything()),
    )
  })

  it('shows the heading and the toggle in Arabic, the toggle with the right plural', async () => {
    schema({ properties: { a: {}, b: {}, c: {} } })
    renderSection({ custom_metadata: { a: 'x' } })
    const section = await screen.findByTestId('custom-fields-sidebar')
    expect(within(section).getByRole('heading', { level: 2 })).toHaveTextContent('الحقول المخصصة')
    // Two: the dual form.
    expect(within(section).getByTestId('toggle-empty-custom-fields')).toHaveTextContent('إظهار حقلين اختياريين فارغين')
  })
})

describe('<CustomFieldsSection> accessibility (axe x3)', () => {
  it('has no violations in light, dark and RTL', async () => {
    schema({ properties: { amount: {}, note: {} }, required: ['amount'] })
    for (const mode of AXE_MODES) {
      const doc = makeDoc({ custom_metadata: { amount: 5 } })
      const r = renderInViewer(inMode(<CustomFieldsSection doc={doc} />, mode), { doc, dir: mode === 'rtl' ? 'rtl' : 'ltr' })
      await screen.findByTestId('custom-fields-sidebar')
      await expectNoAxeViolations(r.container)
      r.unmount()
    }
  })
})
