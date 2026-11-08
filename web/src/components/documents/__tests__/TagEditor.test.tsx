import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from 'i18next'

import { updateDocument } from '@/api/documents'
import { notify } from '@/lib/notify'
import { inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'
import { axeInModes } from '@/components/explorer/__tests__/harness'

import { TagEditor } from '../TagEditor'

vi.mock('@/api/documents', () => ({ updateDocument: vi.fn() }))
vi.mock('@/lib/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))
// The update hook's own default toast must stay off: a failed save raises one toast, the component's.
const sonner = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock('sonner', () => sonner)

// Every save goes out with the client's own toast switched off (the component reports a failure itself).
const QUIET = { suppressErrorToast: true }

// A tag in the Remove button's name sits in a bidi isolate; a name is read without the marks.
const marks = /[⁦-⁩]/g
const removeButton = (tag: string) =>
  screen.getByRole('button', { name: (name) => name.replace(marks, '') === `Remove ${tag}` })

function Harness(p: Partial<Parameters<typeof TagEditor>[0]>) {
  return <TagEditor documentId="d1" tags={['a', 'b']} {...p} />
}

function renderEditor(props: Partial<Parameters<typeof TagEditor>[0]> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const user = userEvent.setup()
  const ui = (p: typeof props) => (
    <QueryClientProvider client={qc}>
      <Harness {...p} />
    </QueryClientProvider>
  )
  return { user, ...render(ui(props)) }
}

beforeEach(() => {
  vi.mocked(updateDocument).mockReset()
  vi.mocked(updateDocument).mockResolvedValue({} as never)
  for (const fn of Object.values(notify)) vi.mocked(fn).mockClear()
  sonner.toast.error.mockClear()
})

describe('<TagEditor> size="sm" (the default)', () => {
  it('is a group named Tags with one chip per tag, each with a Remove button', () => {
    renderEditor()
    const group = screen.getByRole('group', { name: 'Tags' })
    expect(within(group).getByText('a')).toBeInTheDocument()
    expect(within(group).getByText('b')).toBeInTheDocument()
    expect(removeButton('a')).toBeInTheDocument()
    expect(removeButton('b')).toBeInTheDocument()
  })

  // QA #17.6: a long tag is cut by the pane's width; the chip's text carries the whole tag as a tooltip.
  it('gives each tag its full text as a tooltip', () => {
    renderEditor({ tags: ['a-very-long-contract-tag-name'] })
    expect(screen.getByText('a-very-long-contract-tag-name')).toHaveAttribute('title', 'a-very-long-contract-tag-name')
  })

  it('draws 24px chips with a 12px remove icon and a dashed "Add tag" chip', () => {
    renderEditor()
    const chip = screen.getByText('a').closest('span') as HTMLElement
    expect(chip).toHaveClass('h-6', 'px-2', 'rounded-md', 'bg-secondary', 'text-xs', 'font-medium')
    expect(removeButton('a').firstElementChild).toHaveClass('size-3')
    const add = screen.getByRole('button', { name: 'Add tag' })
    expect(add).toHaveClass('h-6', 'border-dashed')
  })

  it('opens a 24px input from the chip, and adds a trimmed lower-case tag on Enter', async () => {
    const { user } = renderEditor()
    await user.click(screen.getByRole('button', { name: 'Add tag' }))
    const input = screen.getByRole('textbox', { name: 'Add a tag' })
    expect(input).toHaveFocus()
    expect(input).toHaveClass('h-6')
    await user.type(input, 'Contract {Enter}')

    expect(updateDocument).toHaveBeenCalledTimes(1)
    expect(updateDocument).toHaveBeenCalledWith('d1', { tags: ['a', 'b', 'contract'] }, QUIET)
    // The field is closed again and the chip is back.
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add tag' })).toBeInTheDocument()
  })

  it('sends the whole list, so a tag added to ["a"] goes as ["a", "contract"]', async () => {
    const { user } = renderEditor({ tags: ['a'] })
    await user.click(screen.getByRole('button', { name: 'Add tag' }))
    await user.type(screen.getByRole('textbox', { name: 'Add a tag' }), 'Contract {Enter}')
    expect(updateDocument).toHaveBeenCalledWith('d1', { tags: ['a', 'contract'] }, QUIET)
  })

  it('skips a duplicate (after trimming and lower-casing) and an empty entry', async () => {
    const { user } = renderEditor()
    await user.click(screen.getByRole('button', { name: 'Add tag' }))
    await user.type(screen.getByRole('textbox', { name: 'Add a tag' }), ' A {Enter}')
    expect(updateDocument).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Add tag' }))
    await user.type(screen.getByRole('textbox', { name: 'Add a tag' }), '   {Enter}')
    expect(updateDocument).not.toHaveBeenCalled()
  })

  it('cancels on Escape: nothing is sent, and the typed text does not come back', async () => {
    const { user } = renderEditor()
    await user.click(screen.getByRole('button', { name: 'Add tag' }))
    await user.type(screen.getByRole('textbox', { name: 'Add a tag' }), 'draft{Escape}')
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(updateDocument).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Add tag' }))
    expect(screen.getByRole('textbox', { name: 'Add a tag' })).toHaveValue('')
  })

  it('adds when the field loses focus', async () => {
    const { user } = renderEditor()
    await user.click(screen.getByRole('button', { name: 'Add tag' }))
    await user.type(screen.getByRole('textbox', { name: 'Add a tag' }), 'Legal')
    await user.tab()
    expect(updateDocument).toHaveBeenCalledTimes(1)
    expect(updateDocument).toHaveBeenCalledWith('d1', { tags: ['a', 'b', 'legal'] }, QUIET)
  })

  it('hands focus back to the "Add tag" chip after Enter, and after Esc', async () => {
    const { user } = renderEditor()
    await user.click(screen.getByRole('button', { name: 'Add tag' }))
    await user.type(screen.getByRole('textbox', { name: 'Add a tag' }), 'one{Enter}')
    expect(screen.getByRole('button', { name: 'Add tag' })).toHaveFocus()

    await user.keyboard('{Enter}')
    expect(screen.getByRole('textbox', { name: 'Add a tag' })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: 'Add tag' })).toHaveFocus()
  })

  it('does not steal focus back when the field closes because focus left it', async () => {
    const { user } = renderEditor({ tags: ['a'] })
    await user.click(screen.getByRole('button', { name: 'Add tag' }))
    await user.type(screen.getByRole('textbox', { name: 'Add a tag' }), 'Legal')
    await user.click(removeButton('a'))
    expect(screen.getByRole('button', { name: 'Add tag' })).not.toHaveFocus()
    expect(removeButton('a')).toHaveFocus()
  })

  it('ignores the Enter that confirms an IME composition', async () => {
    const { user } = renderEditor()
    await user.click(screen.getByRole('button', { name: 'Add tag' }))
    const input = screen.getByRole('textbox', { name: 'Add a tag' })
    await user.type(input, 'nihon')
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    // The save runs a tick after the key, so give it that tick before saying nothing was sent.
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(updateDocument).not.toHaveBeenCalled()
    expect(screen.getByRole('textbox', { name: 'Add a tag' })).toBeInTheDocument()
    // The real Enter, after the composition, adds.
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(updateDocument).toHaveBeenCalledWith('d1', { tags: ['a', 'b', 'nihon'] }, QUIET))
  })

  it.each([
    ['isComposing', { key: 'Enter', isComposing: true }],
    ['keyCode 229', { key: 'Enter', keyCode: 229 }],
  ])('leaves the Enter of an input method unprevented (%s), so the composition commits', async (_name, init) => {
    const { user } = renderEditor()
    await user.click(screen.getByRole('button', { name: 'Add tag' }))
    const input = screen.getByRole('textbox', { name: 'Add a tag' })
    await user.type(input, 'nihon')
    // fireEvent returns false when a handler called preventDefault.
    expect(fireEvent.keyDown(input, init)).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(updateDocument).not.toHaveBeenCalled()
    // A real Enter is the editor's: prevented, and it adds.
    expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(false)
    await waitFor(() => expect(updateDocument).toHaveBeenCalledWith('d1', { tags: ['a', 'b', 'nihon'] }, QUIET))
  })

  it('removes a tag by sending the rest', async () => {
    const { user } = renderEditor()
    await user.click(removeButton('a'))
    expect(updateDocument).toHaveBeenCalledWith('d1', { tags: ['b'] }, QUIET)
  })

  it('removes the LAST tag with clear_tags, since the server ignores an empty list otherwise', async () => {
    const { user } = renderEditor({ tags: ['only'] })
    await user.click(removeButton('only'))
    expect(updateDocument).toHaveBeenCalledWith('d1', { tags: [], clear_tags: true }, QUIET)
  })

  it('follows the text direction of the field only once it has text', async () => {
    const { user } = renderEditor()
    await user.click(screen.getByRole('button', { name: 'Add tag' }))
    const input = screen.getByRole('textbox', { name: 'Add a tag' })
    expect(input).not.toHaveAttribute('dir')
    await user.type(input, 'x')
    expect(input).toHaveAttribute('dir', 'auto')
  })

  it('shows tags with no tags at all as just the Add tag chip', () => {
    renderEditor({ tags: [] })
    expect(screen.getByRole('button', { name: 'Add tag' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Remove/ })).not.toBeInTheDocument()
  })

  it('treats a document without a tags field as no tags', () => {
    renderEditor({ tags: undefined as unknown as string[] })
    expect(screen.getByRole('button', { name: 'Add tag' })).toBeInTheDocument()
  })

  it('has no axe violations in light, dark and rtl', async () => {
    await axeInModes(async (mode) => render(inMode(<QueryClientProvider client={new QueryClient()}><Harness /></QueryClientProvider>, mode)))
  })
})

describe('<TagEditor> size="md"', () => {
  it('draws 26px chips with a 20px remove button', () => {
    renderEditor({ size: 'md' })
    const chip = screen.getByText('a').closest('span') as HTMLElement
    expect(chip).toHaveClass('h-[26px]')
    expect(removeButton('a')).toHaveClass('size-5')
  })

  it('shows a 32px "Add a tag" input and an Add button, with no dashed chip', () => {
    renderEditor({ size: 'md' })
    expect(screen.getByRole('textbox', { name: 'Add a tag' })).toHaveClass('h-8')
    expect(screen.getByRole('button', { name: 'Add tag' })).not.toHaveClass('border-dashed')
  })

  it('adds through Enter exactly like the small one', async () => {
    const { user } = renderEditor({ size: 'md' })
    const input = screen.getByRole('textbox', { name: 'Add a tag' })
    await user.type(input, 'Contract {Enter}')
    expect(updateDocument).toHaveBeenCalledWith('d1', { tags: ['a', 'b', 'contract'] }, QUIET)
    // The field stays, emptied, ready for the next tag.
    expect(input).toHaveValue('')
  })

  it('ignores the Enter that confirms an IME composition', async () => {
    const { user } = renderEditor({ size: 'md' })
    const input = screen.getByRole('textbox', { name: 'Add a tag' })
    await user.type(input, 'nihon')
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    // The save runs a tick after the key, so give it that tick before saying nothing was sent.
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(updateDocument).not.toHaveBeenCalled()
    expect(input).toHaveValue('nihon')
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(updateDocument).toHaveBeenCalledWith('d1', { tags: ['a', 'b', 'nihon'] }, QUIET))
  })

  it('adds through the Add button, which is off while the field is empty', async () => {
    const { user } = renderEditor({ size: 'md' })
    const button = screen.getByRole('button', { name: 'Add tag' })
    expect(button).toBeDisabled()
    await user.type(screen.getByRole('textbox', { name: 'Add a tag' }), 'Legal')
    expect(button).toBeEnabled()
    await user.click(button)
    expect(updateDocument).toHaveBeenCalledTimes(1)
    expect(updateDocument).toHaveBeenCalledWith('d1', { tags: ['a', 'b', 'legal'] }, QUIET)
  })

  it('skips a duplicate, cancels on Escape, adds on blur and removes with clear_tags', async () => {
    const { user } = renderEditor({ size: 'md', tags: ['a'] })
    const input = screen.getByRole('textbox', { name: 'Add a tag' })
    await user.type(input, 'A{Enter}')
    expect(updateDocument).not.toHaveBeenCalled()

    await user.type(input, 'nope{Escape}')
    expect(input).toHaveValue('')
    expect(updateDocument).not.toHaveBeenCalled()

    await user.type(input, 'kept')
    await user.tab()
    expect(updateDocument).toHaveBeenCalledWith('d1', { tags: ['a', 'kept'] }, QUIET)

    await user.click(removeButton('a'))
    expect(updateDocument).toHaveBeenLastCalledWith('d1', { tags: [], clear_tags: true }, QUIET)
  })

  it('has no axe violations in light, dark and rtl', async () => {
    await axeInModes(async (mode) =>
      render(inMode(<QueryClientProvider client={new QueryClient()}><Harness size="md" /></QueryClientProvider>, mode)),
    )
  })
})

describe('<TagEditor> a failed save', () => {
  it.each(['sm', 'md'] as const)('%s raises exactly one error toast, in the catalogue words', async (size) => {
    vi.mocked(updateDocument).mockRejectedValue(new Error('network'))
    const { user } = renderEditor({ size })
    await user.click(removeButton('a'))

    await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))
    expect(notify.error).toHaveBeenCalledWith("Couldn't update the tags")
    // Neither the update hook's default toast nor the client's own may add a second one.
    expect(sonner.toast.error).not.toHaveBeenCalled()
    expect(updateDocument).toHaveBeenCalledWith('d1', { tags: ['b'] }, QUIET)
  })

  it("prefers the server's reason when it sends one", async () => {
    vi.mocked(updateDocument).mockRejectedValue({ response: { status: 403, data: { error: 'forbidden: requires edit' } } })
    const { user } = renderEditor()
    await user.click(removeButton('b'))
    await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))
    expect(notify.error).toHaveBeenCalledWith('Forbidden: requires edit')
  })

  it('raises nothing when the save works', async () => {
    const { user } = renderEditor()
    await user.click(removeButton('b'))
    await waitFor(() => expect(updateDocument).toHaveBeenCalledTimes(1))
    expect(notify.error).not.toHaveBeenCalled()
  })
})

describe('<TagEditor> readOnly', () => {
  it.each(['sm', 'md'] as const)('%s shows the chips and no way to change them', (size) => {
    renderEditor({ size, readOnly: true })
    expect(screen.getByText('a')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })

  it('shows a dash for a held document with no tags', () => {
    renderEditor({ readOnly: true, tags: [] })
    expect(screen.getByRole('group', { name: 'Tags' })).toHaveTextContent('—')
  })

  it('has no axe violations in light, dark and rtl', async () => {
    await axeInModes(async (mode) =>
      render(inMode(<QueryClientProvider client={new QueryClient()}><Harness readOnly /></QueryClientProvider>, mode)),
    )
  })
})

describe('<TagEditor> in Arabic', () => {
  beforeEach(async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.changeLanguage('ar')
  })
  afterEach(async () => {
    await i18n.changeLanguage('en')
  })

  it('speaks the tags.* strings from the catalogue', () => {
    renderEditor()
    expect(screen.getByRole('group', { name: 'الوسوم' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'إضافة وسم' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: (n) => n.replace(marks, '') === 'إزالة a' })).toBeInTheDocument()
  })

  it('reports a failed save in Arabic', async () => {
    vi.mocked(updateDocument).mockRejectedValue(new Error('network'))
    const { user } = renderEditor()
    await user.click(screen.getByRole('button', { name: (n) => n.replace(marks, '') === 'إزالة a' }))
    await waitFor(() => expect(notify.error).toHaveBeenCalledWith(arCommon.tags.update_failed))
  })
})
