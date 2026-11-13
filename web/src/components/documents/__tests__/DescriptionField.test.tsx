import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from 'i18next'

import { updateDocument } from '@/api/documents'
import { notify } from '@/lib/notify'
import { inMode } from '@/test/axe'
import type { Document } from '@/types/api'
import arCommon from '../../../../public/locales/ar/common.json'
import { axeInModes, makeDoc } from '@/components/explorer/__tests__/harness'

import { DescriptionField } from '../DescriptionField'

vi.mock('@/api/documents', () => ({ updateDocument: vi.fn() }))
vi.mock('@/lib/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))
// The update hook's own default toast must stay off: a failed save raises one toast, the component's.
const sonner = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock('sonner', () => sonner)

// Every save goes out with the client's own toast switched off (the component reports a failure itself).
const QUIET = { suppressErrorToast: true }

const d1 = (over: Partial<Document> = {}) => makeDoc({ id: 'd1', description: '', ...over })
const d2 = (over: Partial<Document> = {}) => makeDoc({ id: 'd2', description: 'Second file', ...over })

type Props = Parameters<typeof DescriptionField>[0]

function renderField(doc: Document, props: Partial<Props> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const user = userEvent.setup()
  const ui = (next: Document, p: Partial<Props> = props) => (
    <QueryClientProvider client={qc}>
      <DescriptionField doc={next} id="file-desc" {...p} />
    </QueryClientProvider>
  )
  const utils = render(ui(doc))
  return { user, qc, rerenderWith: (next: Document, p?: Partial<Props>) => utils.rerender(ui(next, p)), ...utils }
}

const box = () => screen.getByRole('textbox', { name: 'Description' }) as HTMLTextAreaElement

beforeEach(() => {
  vi.mocked(updateDocument).mockReset()
  vi.mocked(updateDocument).mockResolvedValue({} as never)
  for (const fn of Object.values(notify)) vi.mocked(fn).mockClear()
  sonner.toast.error.mockClear()
})

describe('<DescriptionField>', () => {
  it('is a counted textarea labelled Description, with the explorer placeholder and 4 rows', () => {
    renderField(d1())
    expect(box()).toHaveAttribute('id', 'file-desc')
    expect(box()).toHaveAttribute('rows', '4')
    expect(box()).toHaveAttribute('placeholder', 'Add a description so others know what this file is for')
    expect(screen.getByText('0 / 500')).toBeInTheDocument()
  })

  it('takes rows and placeholder from its props', () => {
    renderField(d1(), { rows: 6, placeholder: 'Say something' })
    expect(box()).toHaveAttribute('rows', '6')
    expect(box()).toHaveAttribute('placeholder', 'Say something')
  })

  it('shows the saved description', () => {
    renderField(d1({ description: 'Signed copy' }))
    expect(box()).toHaveValue('Signed copy')
  })

  it('saves on blur: one update for the edited document, then a saved toast', async () => {
    const { user } = renderField(d1())
    await user.type(box(), 'New')
    expect(updateDocument).not.toHaveBeenCalled()
    await user.tab()

    await waitFor(() => expect(updateDocument).toHaveBeenCalledTimes(1))
    expect(updateDocument).toHaveBeenCalledWith('d1', { description: 'New' }, QUIET)
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Description saved', undefined))
  })

  it('saves nothing when it loses focus without a change', async () => {
    const { user } = renderField(d1({ description: 'Same' }))
    await user.click(box())
    await user.tab()
    expect(updateDocument).not.toHaveBeenCalled()
    expect(notify.success).not.toHaveBeenCalled()
  })

  it('saves nothing when the text is typed back to what was saved', async () => {
    const { user } = renderField(d1({ description: 'Same' }))
    await user.type(box(), '!')
    await user.type(box(), '{Backspace}')
    await user.tab()
    expect(updateDocument).not.toHaveBeenCalled()
  })

  it('saves the trimmed text', async () => {
    const { user } = renderField(d1())
    await user.type(box(), '  Padded  ')
    await user.tab()
    await waitFor(() => expect(updateDocument).toHaveBeenCalledWith('d1', { description: 'Padded' }, QUIET))
  })

  it('saves once: blurring again before the document refreshes sends nothing more', async () => {
    const { user } = renderField(d1())
    await user.type(box(), 'New')
    await user.tab()
    await waitFor(() => expect(updateDocument).toHaveBeenCalledTimes(1))
    await user.click(box())
    await user.tab()
    expect(updateDocument).toHaveBeenCalledTimes(1)
  })

  it('keeps showing the saved text until the document catches up, then follows the document', async () => {
    const { user, rerenderWith } = renderField(d1({ description: 'Old' }))
    await user.clear(box())
    await user.type(box(), 'New')
    await user.tab()
    await waitFor(() => expect(updateDocument).toHaveBeenCalledTimes(1))
    // The refetch has not landed: the field does not flash back to the old text.
    expect(box()).toHaveValue('New')
    rerenderWith(d1({ description: 'New' }))
    expect(box()).toHaveValue('New')
    // Something else changes it (an Undo, another user): the field follows.
    rerenderWith(d1({ description: 'Old' }))
    expect(box()).toHaveValue('Old')
  })

  it('saves on Ctrl+Enter and on Cmd+Enter without leaving the field', async () => {
    const { user } = renderField(d1())
    await user.type(box(), 'First')
    await user.keyboard('{Control>}{Enter}{/Control}')
    await waitFor(() => expect(updateDocument).toHaveBeenCalledWith('d1', { description: 'First' }, QUIET))
    expect(box()).toHaveFocus()
    expect(box()).toHaveValue('First')

    await user.type(box(), ' second')
    await user.keyboard('{Meta>}{Enter}{/Meta}')
    await waitFor(() => expect(updateDocument).toHaveBeenCalledWith('d1', { description: 'First second' }, QUIET))
    expect(updateDocument).toHaveBeenCalledTimes(2)
  })

  it('leaves a plain Enter alone: it is a newline', async () => {
    const { user } = renderField(d1())
    await user.type(box(), 'a{Enter}b')
    expect(box()).toHaveValue('a\nb')
    expect(updateDocument).not.toHaveBeenCalled()
  })

  it('refuses more than 500 characters: an error, nothing saved', async () => {
    const { user } = renderField(d1())
    await user.click(box())
    fireEvent.change(box(), { target: { value: 'a'.repeat(501) } })
    await user.tab()
    expect(notify.error).toHaveBeenCalledWith('Shorten the description to 500 characters to save it')
    expect(updateDocument).not.toHaveBeenCalled()
    // The text stays for the user to shorten.
    expect(box()).toHaveValue('a'.repeat(501))
  })

  it('counts code points: 500 emoji fit', async () => {
    const { user } = renderField(d1())
    await user.click(box())
    fireEvent.change(box(), { target: { value: '👍'.repeat(500) } })
    await user.tab()
    expect(notify.error).not.toHaveBeenCalled()
    await waitFor(() => expect(updateDocument).toHaveBeenCalledTimes(1))
  })

  it('refuses over 500 on Ctrl+Enter as well', async () => {
    const { user } = renderField(d1())
    await user.click(box())
    fireEvent.change(box(), { target: { value: 'a'.repeat(501) } })
    await user.keyboard('{Control>}{Enter}{/Control}')
    expect(notify.error).toHaveBeenCalledTimes(1)
    expect(updateDocument).not.toHaveBeenCalled()
  })

  describe('Undo', () => {
    it('writes the previous text back', async () => {
      const { user } = renderField(d1({ description: 'Before' }))
      await user.clear(box())
      await user.type(box(), 'After')
      await user.tab()
      await waitFor(() => expect(notify.success).toHaveBeenCalledTimes(1))

      const [message, opts] = vi.mocked(notify.success).mock.calls[0]
      expect(message).toBe('Description saved')
      expect(updateDocument).toHaveBeenCalledTimes(1)
      await opts!.undo!.onUndo()
      expect(updateDocument).toHaveBeenCalledTimes(2)
      expect(updateDocument).toHaveBeenLastCalledWith('d1', { description: 'Before' }, QUIET)
    })

    it('is not offered when there was no text before: the server cannot clear a description', async () => {
      const { user } = renderField(d1({ description: '' }))
      await user.type(box(), 'First ever')
      await user.tab()
      await waitFor(() => expect(notify.success).toHaveBeenCalledTimes(1))
      expect(vi.mocked(notify.success).mock.calls[0][1]).toBeUndefined()
    })

    it('goes to the document that was edited, even from a toast that outlives the pane', async () => {
      const { user, rerenderWith } = renderField(d1({ description: 'Before' }))
      await user.clear(box())
      await user.type(box(), 'After')
      await user.tab()
      await waitFor(() => expect(notify.success).toHaveBeenCalledTimes(1))
      rerenderWith(d2())
      const opts = vi.mocked(notify.success).mock.calls[0][1]
      await opts!.undo!.onUndo()
      expect(updateDocument).toHaveBeenLastCalledWith('d1', { description: 'Before' }, QUIET)
    })
  })

  describe('clearing', () => {
    it('reverts an emptied field with an explanation: the server ignores an empty description', async () => {
      const { user } = renderField(d1({ description: 'Keep me' }))
      await user.clear(box())
      expect(box()).toHaveValue('')
      await user.tab()
      expect(updateDocument).not.toHaveBeenCalled()
      expect(notify.info).toHaveBeenCalledWith("The description can't be cleared yet.")
      expect(notify.success).not.toHaveBeenCalled()
      expect(box()).toHaveValue('Keep me')
    })

    it('treats whitespace only as empty', async () => {
      const { user } = renderField(d1({ description: 'Keep me' }))
      await user.clear(box())
      await user.type(box(), '   ')
      await user.tab()
      expect(updateDocument).not.toHaveBeenCalled()
      expect(notify.info).toHaveBeenCalledTimes(1)
      expect(box()).toHaveValue('Keep me')
    })

    it('says nothing about an empty field that was already empty', async () => {
      const { user } = renderField(d1({ description: '' }))
      await user.click(box())
      await user.type(box(), ' ')
      await user.tab()
      expect(notify.info).not.toHaveBeenCalled()
      expect(updateDocument).not.toHaveBeenCalled()
    })
  })

  describe('a failed save', () => {
    it('keeps the text, raises exactly one error toast, reports no success, and tries again on the next blur', async () => {
      vi.mocked(updateDocument).mockRejectedValueOnce(new Error('offline'))
      const { user } = renderField(d1())
      await user.type(box(), 'Draft')
      await user.tab()
      await waitFor(() => expect(updateDocument).toHaveBeenCalledTimes(1))
      await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))
      expect(notify.error).toHaveBeenCalledWith("Couldn't save the description")
      // Neither the update hook's default toast nor the client's own may add a second one.
      expect(sonner.toast.error).not.toHaveBeenCalled()
      await waitFor(() => expect(box()).toHaveValue('Draft'))
      expect(notify.success).not.toHaveBeenCalled()

      await user.click(box())
      await user.tab()
      await waitFor(() => expect(updateDocument).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(notify.success).toHaveBeenCalledTimes(1))
      expect(notify.error).toHaveBeenCalledTimes(1)
    })

    it("prefers the server's reason when it sends one", async () => {
      vi.mocked(updateDocument).mockRejectedValueOnce({ response: { status: 403, data: { error: 'forbidden: requires edit' } } })
      const { user } = renderField(d1())
      await user.type(box(), 'Draft')
      await user.tab()
      await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Forbidden: requires edit'))
      expect(notify.error).toHaveBeenCalledTimes(1)
    })

    it('a failed Undo raises exactly one toast, through the same handler', async () => {
      const { user } = renderField(d1({ description: 'Before' }))
      await user.clear(box())
      await user.type(box(), 'After')
      await user.tab()
      await waitFor(() => expect(notify.success).toHaveBeenCalledTimes(1))
      const opts = vi.mocked(notify.success).mock.calls[0][1]

      vi.mocked(updateDocument).mockRejectedValueOnce(new Error('offline'))
      // notify's own runner would add "Couldn't undo that" if this rejected; it must resolve.
      await expect(opts!.undo!.onUndo()).resolves.toBeUndefined()
      expect(updateDocument).toHaveBeenLastCalledWith('d1', { description: 'Before' }, QUIET)
      expect(notify.error).toHaveBeenCalledTimes(1)
      expect(notify.error).toHaveBeenCalledWith("Couldn't save the description")
      expect(sonner.toast.error).not.toHaveBeenCalled()
    })
  })

  describe('the server moving while there is text to save', () => {
    it('keeps what the user is typing when the saved text changes underneath (a refetch, someone else)', async () => {
      const { user, rerenderWith } = renderField(d1({ description: 'Old' }))
      await user.clear(box())
      await user.type(box(), 'Old plus more')
      expect(box()).toHaveValue('Old plus more')
      rerenderWith(d1({ description: 'Changed elsewhere' }))
      expect(box()).toHaveValue('Old plus more')

      // ...and a blur then saves it, undoing to the text the server has now.
      await user.tab()
      await waitFor(() => expect(updateDocument).toHaveBeenCalledWith('d1', { description: 'Old plus more' }, QUIET))
      await waitFor(() => expect(notify.success).toHaveBeenCalledTimes(1))
      const opts = vi.mocked(notify.success).mock.calls[0][1]
      await opts!.undo!.onUndo()
      expect(updateDocument).toHaveBeenLastCalledWith('d1', { description: 'Changed elsewhere' }, QUIET)
    })

    it('still follows the document once everything typed has been sent', async () => {
      const { user, rerenderWith } = renderField(d1({ description: 'Old' }))
      await user.clear(box())
      await user.type(box(), 'New')
      await user.tab()
      await waitFor(() => expect(updateDocument).toHaveBeenCalledTimes(1))
      rerenderWith(d1({ description: 'Someone else' }))
      expect(box()).toHaveValue('Someone else')
    })

    it('keeps text typed after a save while the save lands, and saves it next', async () => {
      const { user, rerenderWith } = renderField(d1({ description: 'Old' }))
      await user.clear(box())
      await user.type(box(), 'New')
      await user.keyboard('{Control>}{Enter}{/Control}')
      await waitFor(() => expect(updateDocument).toHaveBeenCalledTimes(1))
      await user.type(box(), '!')
      rerenderWith(d1({ description: 'New' }))
      expect(box()).toHaveValue('New!')
      await user.tab()
      await waitFor(() => expect(updateDocument).toHaveBeenLastCalledWith('d1', { description: 'New!' }, QUIET))
    })
  })

  describe('the edited document', () => {
    it('type, blur, then another file: the only save went to the first file and the field shows the second', async () => {
      const { user, rerenderWith } = renderField(d1())
      await user.type(box(), 'New')
      await user.tab()
      rerenderWith(d2())

      await waitFor(() => expect(updateDocument).toHaveBeenCalledTimes(1))
      expect(updateDocument).toHaveBeenCalledWith('d1', { description: 'New' }, QUIET)
      expect(box()).toHaveValue('Second file')
    })

    it('another file shown before the blur arrives: the blur still saves the first file, not the second', async () => {
      const { user, rerenderWith } = renderField(d1())
      await user.type(box(), 'For the first')
      // The click on another file selects it before the field loses focus.
      rerenderWith(d2())
      expect(box()).toHaveValue('Second file')
      await user.tab()

      await waitFor(() => expect(updateDocument).toHaveBeenCalledTimes(1))
      expect(updateDocument).toHaveBeenCalledWith('d1', { description: 'For the first' }, QUIET)
      expect(updateDocument).not.toHaveBeenCalledWith('d2', expect.anything(), expect.anything())
      expect(box()).toHaveValue('Second file')
    })

    it('an unchanged second file saves nothing when the field loses focus', async () => {
      const { user, rerenderWith } = renderField(d1({ description: 'One' }))
      rerenderWith(d2())
      await user.click(box())
      await user.tab()
      expect(updateDocument).not.toHaveBeenCalled()
    })
  })

  describe('readOnly', () => {
    it('renders the text in a paragraph that follows its own direction, with no textbox', () => {
      renderField(d1({ description: 'مرحبا بالعالم' }), { readOnly: true })
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
      const text = screen.getByText('مرحبا بالعالم')
      expect(text.tagName).toBe('P')
      expect(text).toHaveAttribute('dir', 'auto')
      expect(screen.getByText('Description')).toBeInTheDocument()
    })

    // QA 2026-11-07: "+971…" read "…971+" inside an Arabic sentence.
    it('holds a phone number and an IBAN in an Arabic description left to right', () => {
      renderField(d1({ description: 'للتواصل +971 55 808 6462 والدفع إلى AE07 0331 2345 6789 0123 456' }), { readOnly: true })
      const text = screen.getByText(/للتواصل/)
      expect(text.tagName).toBe('P')
      expect([...text.querySelectorAll('bdi[dir="ltr"]')].map((b) => b.textContent)).toEqual([
        '+971 55 808 6462',
        'AE07 0331 2345 6789 0123 456',
      ])
    })

    it('shows a dash when there is no description', () => {
      renderField(d1({ description: '' }), { readOnly: true })
      expect(screen.getByText('—')).toBeInTheDocument()
    })

    it('sends nothing, whatever happens', async () => {
      const { user } = renderField(d1({ description: 'Held' }), { readOnly: true })
      await user.click(screen.getByText('Held'))
      await user.keyboard('{Control>}{Enter}{/Control}')
      expect(updateDocument).not.toHaveBeenCalled()
    })
  })

  it('has no axe violations in light, dark and rtl, editable and read-only', async () => {
    const qc = new QueryClient()
    await axeInModes(async (mode) =>
      render(inMode(<QueryClientProvider client={qc}><DescriptionField doc={d1({ description: 'Hello' })} id="file-desc" /></QueryClientProvider>, mode)),
    )
    await axeInModes(async (mode) =>
      render(inMode(<QueryClientProvider client={qc}><DescriptionField doc={d1({ description: 'Hello' })} id="file-desc" readOnly /></QueryClientProvider>, mode)),
    )
  })
})

describe('<DescriptionField> in Arabic', () => {
  beforeEach(async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.changeLanguage('ar')
  })
  afterEach(async () => {
    await i18n.changeLanguage('en')
  })

  it('speaks the explorer.pane strings from the catalogue, and an empty field has no dir of its own', () => {
    renderField(d1())
    const field = screen.getByRole('textbox', { name: 'الوصف' })
    expect(field).not.toHaveAttribute('dir')
    expect(field).toHaveAttribute('placeholder', arCommon.explorer.pane.description_placeholder)
  })
})
