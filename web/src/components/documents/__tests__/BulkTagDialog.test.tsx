// BulkTagDialog is the explorer's "Add tags…" dialog (the command bar, the multi-selection pane).
// Its title and its toasts count documents, so they are plurals; in Arabic that is all six forms,
// and the tag names in an aria-label are isolated.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { toast } from 'sonner'

import { BulkTagDialog } from '../BulkTagDialog'
import { updateDocument } from '@/api/documents'
import { isolate } from '@/lib/bidi'
import { renderWithProviders } from '@/test/renderWithProviders'
import arCommon from '../../../../public/locales/ar/common.json'

vi.mock('@/api/documents', () => ({ updateDocument: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const docs = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `d${i + 1}`, tags: ['old'] }))

function renderDialog(count = 2) {
  const onOpenChange = vi.fn()
  const onDone = vi.fn()
  const utils = renderWithProviders(
    <BulkTagDialog open onOpenChange={onOpenChange} documents={docs(count)} workspaceId="ws-1" onDone={onDone} />,
  )
  return { onOpenChange, onDone, ...utils }
}

async function inArabic(run: () => Promise<void>) {
  i18n.addResourceBundle('ar', 'common', arCommon, true, true)
  await act(async () => { await i18n.changeLanguage('ar') })
  try {
    await run()
  } finally {
    await act(async () => { await i18n.changeLanguage('en') })
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(updateDocument).mockResolvedValue({} as never)
})

describe('<BulkTagDialog> in English', () => {
  it('counts the documents in its title and says what the tags do', () => {
    renderDialog(2)
    expect(screen.getByRole('dialog', { name: 'Tag 2 documents' })).toBeInTheDocument()
    expect(screen.getByText('Tags are added to every selected document. Existing tags are kept.')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('Add tags (Enter or comma to separate)')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add tags' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
  })

  it('uses the singular for one document', () => {
    renderDialog(1)
    expect(screen.getByRole('dialog', { name: 'Tag 1 document' })).toBeInTheDocument()
  })

  it('asks for a tag when there is none', async () => {
    const user = userEvent.setup()
    renderDialog()
    await user.click(screen.getByTestId('bulk-tag-apply'))
    expect(toast.error).toHaveBeenCalledWith('Add at least one tag')
    expect(updateDocument).not.toHaveBeenCalled()
  })

  it('merges the tags, reports the count and swaps the placeholder once a tag is in', async () => {
    const user = userEvent.setup()
    const { onDone } = renderDialog(2)
    await user.type(screen.getByTestId('bulk-tag-input'), 'urgent,')
    expect(screen.getByPlaceholderText('Add another…')).toBeInTheDocument()
    await user.click(screen.getByTestId('bulk-tag-apply'))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Tagged 2 documents'))
    expect(updateDocument).toHaveBeenCalledWith('d1', { tags: ['old', 'urgent'] })
    expect(toast.error).not.toHaveBeenCalled()
    expect(onDone).toHaveBeenCalled()
  })

  it('reports the documents that could not be tagged', async () => {
    const user = userEvent.setup()
    vi.mocked(updateDocument).mockImplementation((id: string) => (id === 'd2' ? Promise.reject(new Error('no')) : Promise.resolve({} as never)))
    renderDialog(2)
    await user.type(screen.getByTestId('bulk-tag-input'), 'urgent{Enter}')
    await user.click(screen.getByTestId('bulk-tag-apply'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('1 could not be tagged'))
    expect(toast.success).toHaveBeenCalledWith('Tagged 1 document')
  })

  it('names the chip it removes, with the tag isolated', async () => {
    const user = userEvent.setup()
    renderDialog()
    await user.type(screen.getByTestId('bulk-tag-input'), 'urgent{Enter}')
    expect(screen.getByRole('button', { name: `Remove ${isolate('urgent')}` })).toBeInTheDocument()
  })
})

describe('<BulkTagDialog> in Arabic', () => {
  it('titles the dialog in every plural form', async () => {
    await inArabic(async () => {
      const forms: Array<[number, string]> = [
        [0, 'وسم 0 مستند'],
        [1, 'وسم مستند واحد'],
        [2, 'وسم مستندين'],
        [3, 'وسم 3 مستندات'],
        [11, 'وسم 11 مستندًا'],
        [100, 'وسم 100 مستند'],
      ]
      for (const [count, name] of forms) {
        const { unmount } = renderDialog(count)
        expect(screen.getByRole('dialog', { name })).toBeInTheDocument()
        unmount()
      }
    })
  })

  it('speaks Arabic in the description, the field, the aria-label and the buttons', async () => {
    await inArabic(async () => {
      const user = userEvent.setup()
      renderDialog(2)
      expect(screen.getByText('تُضاف الوسوم إلى كل مستند محدَّد، وتبقى الوسوم الموجودة.')).toBeInTheDocument()
      const input = screen.getByTestId('bulk-tag-input')
      expect(input).toHaveAttribute('placeholder', 'أضف وسومًا (للفصل بينها اضغط Enter أو الفاصلة)')
      expect(input).toHaveAccessibleName('إضافة وسم')
      expect(screen.getByTestId('bulk-tag-apply')).toHaveTextContent('إضافة وسوم')
      expect(screen.getByRole('button', { name: 'إلغاء' })).toBeInTheDocument()
      await user.type(input, 'عاجل{Enter}')
      expect(input).toHaveAttribute('placeholder', 'أضف وسمًا آخر…')
      expect(screen.getByRole('button', { name: `إزالة ${isolate('عاجل')}` })).toBeInTheDocument()
    })
  })

  it('asks for a tag in Arabic when there is none', async () => {
    await inArabic(async () => {
      const user = userEvent.setup()
      renderDialog(2)
      await user.click(screen.getByTestId('bulk-tag-apply'))
      expect(toast.error).toHaveBeenCalledWith('أضف وسمًا واحدًا على الأقل')
    })
  })

  it.each([
    [1, 'تم وسم مستند واحد'],
    [2, 'تم وسم مستندين'],
    [3, 'تم وسم 3 مستندات'],
    [11, 'تم وسم 11 مستندًا'],
    [100, 'تم وسم 100 مستند'],
  ])('reports %i tagged documents in Arabic', async (count, message) => {
    await inArabic(async () => {
      const user = userEvent.setup()
      renderDialog(count)
      await user.type(screen.getByTestId('bulk-tag-input'), 'x{Enter}')
      await user.click(screen.getByTestId('bulk-tag-apply'))
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(message))
    })
  })

  it.each([
    [1, 'تعذّر وسم مستند واحد'],
    [2, 'تعذّر وسم مستندين'],
    [3, 'تعذّر وسم 3 مستندات'],
    [11, 'تعذّر وسم 11 مستندًا'],
    [100, 'تعذّر وسم 100 مستند'],
  ])('reports %i documents that could not be tagged in Arabic', async (count, message) => {
    await inArabic(async () => {
      const user = userEvent.setup()
      vi.mocked(updateDocument).mockRejectedValue(new Error('no'))
      renderDialog(count)
      await user.type(screen.getByTestId('bulk-tag-input'), 'x{Enter}')
      await user.click(screen.getByTestId('bulk-tag-apply'))
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message))
      expect(toast.success).not.toHaveBeenCalled()
    })
  })
})
