import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import { RenameDocumentDialog } from '../RenameDocumentDialog'
import arCommon from '../../../../public/locales/ar/common.json'

const mutate = vi.fn()
vi.mock('@/hooks/useDocuments', () => ({
  useUpdateDocument: () => ({ mutate, isPending: false }),
}))

const toastError = vi.fn()
vi.mock('sonner', () => ({ toast: { error: (...a: unknown[]) => toastError(...a), success: vi.fn() } }))

beforeEach(() => {
  mutate.mockReset()
  toastError.mockReset()
})

function open() {
  return render(
    <RenameDocumentDialog
      open
      onOpenChange={() => {}}
      documentId="doc-1"
      initialTitle="Acme MSA 2026"
    />,
  )
}

// Validation used to be toast-only: Save stayed enabled, clicking it
// fired a bottom-right toast and nothing else. The New-folder dialog's
// pattern (disabled submit) is the house style.
describe('RenameDocumentDialog validation', () => {
  it('disables Save while the title is unchanged', () => {
    open()
    expect(screen.getByTestId('rename-document-submit')).toBeDisabled()
  })

  it('disables Save and explains why when the title is emptied', async () => {
    open()
    const input = screen.getByTestId('rename-document-input')
    await userEvent.clear(input)

    expect(screen.getByTestId('rename-document-submit')).toBeDisabled()
    expect(input).toHaveAttribute('aria-invalid', 'true')

    // The reason is inline and wired to the field, not a transient toast.
    const message = screen.getByText('Enter a title.')
    expect(input.getAttribute('aria-describedby')).toContain(message.id)
    expect(toastError).not.toHaveBeenCalled()
  })

  it('enables Save once a different, non-empty title is typed', async () => {
    open()
    const input = screen.getByTestId('rename-document-input')
    await userEvent.clear(input)
    await userEvent.type(input, 'Acme MSA 2027')

    const submit = screen.getByTestId('rename-document-submit')
    expect(submit).toBeEnabled()
    expect(input).not.toHaveAttribute('aria-invalid')

    await userEvent.click(submit)
    expect(mutate).toHaveBeenCalledWith(
      { id: 'doc-1', body: { title: 'Acme MSA 2027' } },
      expect.anything(),
    )
  })

  it('trims whitespace before deciding the title changed', async () => {
    open()
    const input = screen.getByTestId('rename-document-input')
    await userEvent.type(input, '   ')
    expect(screen.getByTestId('rename-document-submit')).toBeDisabled()
  })
})

// QA SD-10: the field had maxlength -1, accepted a 288-char paste, and
// the server bounced it with a developer-facing toast — after which
// focus fell out of the dialog. The limit is now enforced in the field
// (mirror of the server's 1..255) with a live counter as it approaches.
describe('RenameDocumentDialog length limit (SD-10)', () => {
  it('caps the field at 255 characters', () => {
    open()
    expect(screen.getByTestId('rename-document-input')).toHaveAttribute('maxlength', '255')
  })

  it('shows a live character counter near the limit', async () => {
    open()
    const input = screen.getByTestId('rename-document-input')
    await userEvent.clear(input)
    await userEvent.type(input, 'x'.repeat(60))
    expect(screen.queryByText(/\/\s*255/)).not.toBeInTheDocument()

    await userEvent.clear(input)
    // fireEvent-style fill: typing 240 chars with userEvent is slow.
    await userEvent.click(input)
    await userEvent.paste('y'.repeat(240))
    expect(screen.getByText(/240\s*\/\s*255/)).toBeInTheDocument()
  })
})

// SP3 final wave (C1): F2 on a file opens this dialog, so in Arabic it must speak Arabic: the title,
// the field's label, both validation messages and the buttons. The ids and the behaviour are the
// English dialog's.
describe('RenameDocumentDialog in Arabic', () => {
  async function inArabic(run: () => Promise<void>) {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      await run()
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  }

  it('titles the dialog, labels the field and names the buttons in Arabic', async () => {
    await inArabic(async () => {
      open()
      expect(screen.getByRole('dialog', { name: 'إعادة تسمية المستند' })).toBeInTheDocument()
      expect(screen.getByLabelText('العنوان')).toBe(screen.getByTestId('rename-document-input'))
      expect(screen.getByRole('button', { name: 'إلغاء' })).toBeInTheDocument()
      expect(screen.getByTestId('rename-document-submit')).toHaveTextContent('حفظ')
      expect(screen.queryByText('Rename document')).not.toBeInTheDocument()
      expect(screen.queryByText('Cancel')).not.toBeInTheDocument()
      expect(screen.queryByText('Save')).not.toBeInTheDocument()
    })
  })

  it('explains an emptied title in Arabic, wired to the field', async () => {
    await inArabic(async () => {
      open()
      const input = screen.getByTestId('rename-document-input')
      await userEvent.clear(input)
      const message = screen.getByText('أدخل عنوانًا.')
      expect(input.getAttribute('aria-describedby')).toContain(message.id)
      expect(screen.getByTestId('rename-document-submit')).toBeDisabled()
    })
  })

  it('explains an unchanged title in Arabic', async () => {
    await inArabic(async () => {
      open()
      const input = screen.getByTestId('rename-document-input')
      await userEvent.type(input, ' ')
      expect(screen.getByText('أدخل عنوانًا مختلفًا لإعادة تسمية هذا المستند.')).toBeInTheDocument()
      expect(screen.getByTestId('rename-document-submit')).toBeDisabled()
    })
  })
})
