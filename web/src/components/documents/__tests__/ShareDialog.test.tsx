import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { toast } from 'sonner'

import { ShareDialog } from '@/components/documents/ShareDialog'
import { listUserDirectory } from '@/api/auth'
import { grantPermission } from '@/api/permissions'
import { createShareLink } from '@/api/shareLinks'
import { createZTShare } from '@/api/ztShare'
import { getVersions } from '@/api/documents'
import { isolate } from '@/lib/bidi'
import { renderWithProviders } from '@/test/renderWithProviders'
import arCommon from '../../../../public/locales/ar/common.json'

vi.mock('@/api/auth', () => ({ listUserDirectory: vi.fn() }))
vi.mock('@/api/permissions', () => ({ grantPermission: vi.fn() }))
vi.mock('@/api/shareLinks', () => ({ createShareLink: vi.fn() }))
vi.mock('@/api/ztShare', () => ({ createZTShare: vi.fn() }))
vi.mock('@/api/documents', () => ({ getVersions: vi.fn() }))
vi.mock('@/lib/clipboard', () => ({ copyText: vi.fn() }))
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

const DIRECTORY = [
  { id: 'u-amanda', display_name: 'Amanda Anderson', email: 'amanda.anderson@acme.local' },
  { id: 'u-chris', display_name: 'Christopher Taylor', email: 'christopher.taylor@acme.local' },
]

/** An axios-shaped rejection carrying the services' error envelope. */
const apiError = (message: string) => ({ response: { data: { type: 'FORBIDDEN', message } } })

function renderDialog() {
  return renderWithProviders(
    <ShareDialog
      open
      onOpenChange={vi.fn()}
      documentId="doc-1"
      documentTitle="PO-AFIT-00499.pdf"
    />,
  )
}

async function pick(user: ReturnType<typeof userEvent.setup>, name: string, email: string) {
  await user.type(screen.getByTestId('share-people-input'), name.split(' ')[0])
  await user.click(await screen.findByTestId(`share-people-option-${email}`))
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(listUserDirectory).mockResolvedValue(DIRECTORY as never)
})

describe('<ShareDialog> people mode', () => {
  it('grants the picked capability to the selected person', async () => {
    const user = userEvent.setup()
    vi.mocked(grantPermission).mockResolvedValue({} as never)
    renderDialog()

    await pick(user, 'Amanda Anderson', 'amanda.anderson@acme.local')
    await user.click(screen.getByTestId('share-people-submit'))

    await waitFor(() =>
      expect(grantPermission).toHaveBeenCalledWith('document', 'doc-1', 'user', 'u-amanda', 'view'),
    )
    expect(toast.success).toHaveBeenCalledWith('Shared with 1 person')
  })

  // The reported bug: a bare `catch {}` discarded the server's reason, so a
  // 403 read exactly like a network blip.
  it('surfaces the server reason when a grant is refused', async () => {
    const user = userEvent.setup()
    vi.mocked(grantPermission).mockRejectedValue(
      apiError('you need share access to this document before you can share it — ask an owner or admin'),
    )
    renderDialog()

    await pick(user, 'Amanda Anderson', 'amanda.anderson@acme.local')
    await user.click(screen.getByTestId('share-people-submit'))

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    const message = vi.mocked(toast.error).mock.calls[0][0] as string
    expect(message).toContain('Amanda Anderson')
    expect(message).toContain('you need share access')
  })

  it('falls back to a generic reason when the error carries no message', async () => {
    const user = userEvent.setup()
    vi.mocked(grantPermission).mockRejectedValue(new Error('Network Error'))
    renderDialog()

    await pick(user, 'Amanda Anderson', 'amanda.anderson@acme.local')
    await user.click(screen.getByTestId('share-people-submit'))

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(vi.mocked(toast.error).mock.calls[0][0]).toContain('the server rejected the request')
  })

  it('keeps only the failed recipients selected so a retry is one click', async () => {
    const user = userEvent.setup()
    vi.mocked(grantPermission).mockImplementation((_rt, _rid, _pt, principalId) =>
      principalId === 'u-amanda'
        ? Promise.reject(apiError('permission denied'))
        : (Promise.resolve({}) as never),
    )
    renderDialog()

    await pick(user, 'Amanda Anderson', 'amanda.anderson@acme.local')
    await pick(user, 'Christopher Taylor', 'christopher.taylor@acme.local')
    await user.click(screen.getByTestId('share-people-submit'))

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    const chips = screen.getByTestId('share-people-chips')
    expect(chips).toHaveTextContent('Amanda Anderson')
    expect(chips).not.toHaveTextContent('Christopher Taylor')
  })
})

// SP3 final wave (C1): the toasts of the Share dialog. The dialog's own labels are a later pass;
// what the explorer's Share command answers with is in the viewer's language now, with the people
// named in it isolated.
async function inArabic(run: () => Promise<void>) {
  i18n.addResourceBundle('ar', 'common', arCommon, true, true)
  await act(async () => { await i18n.changeLanguage('ar') })
  try {
    await run()
  } finally {
    await act(async () => { await i18n.changeLanguage('en') })
  }
}

// What readErrorMessage makes of the 403 envelope above: the server's words, humanised.
const REFUSED = "You don't have permission to do that. (permission denied)"

async function pickMode(user: ReturnType<typeof userEvent.setup>, option: string) {
  await user.click(screen.getByRole('combobox', { name: 'Share mode' }))
  await user.click(await screen.findByRole('option', { name: option }))
}

describe('<ShareDialog> toasts, in English', () => {
  it('counts the people it shared with', async () => {
    const user = userEvent.setup()
    vi.mocked(grantPermission).mockResolvedValue({} as never)
    renderDialog()
    await pick(user, 'Amanda Anderson', 'amanda.anderson@acme.local')
    await pick(user, 'Christopher Taylor', 'christopher.taylor@acme.local')
    await user.click(screen.getByTestId('share-people-submit'))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Shared with 2 people'))
  })

  it('names one recipient it could not reach, then the reason', async () => {
    const user = userEvent.setup()
    vi.mocked(grantPermission).mockRejectedValue(apiError('permission denied'))
    renderDialog()
    await pick(user, 'Amanda Anderson', 'amanda.anderson@acme.local')
    await user.click(screen.getByTestId('share-people-submit'))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(toast.error).toHaveBeenCalledWith(`Could not share with ${isolate('Amanda Anderson')}: ${REFUSED}`)
  })

  it('names every recipient it could not reach, then the first reason', async () => {
    const user = userEvent.setup()
    vi.mocked(grantPermission).mockRejectedValue(apiError('permission denied'))
    renderDialog()
    await pick(user, 'Amanda Anderson', 'amanda.anderson@acme.local')
    await pick(user, 'Christopher Taylor', 'christopher.taylor@acme.local')
    await user.click(screen.getByTestId('share-people-submit'))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(toast.error).toHaveBeenCalledWith(
      `Could not share with ${isolate('Amanda Anderson')}, ${isolate('Christopher Taylor')} — ${REFUSED}`,
    )
  })

  it('reports a created link, a link without a token, a failed link and a copied link', async () => {
    const user = userEvent.setup()
    renderDialog()
    await pickMode(user, 'Standard share link')

    vi.mocked(createShareLink).mockResolvedValueOnce({} as never)
    await user.click(screen.getByRole('button', { name: 'Create Share Link' }))
    await waitFor(() => expect(toast.error).toHaveBeenLastCalledWith('Share link created, but token missing from response'))

    vi.mocked(createShareLink).mockRejectedValueOnce(new Error('offline'))
    await user.click(screen.getByRole('button', { name: 'Create Share Link' }))
    await waitFor(() => expect(toast.error).toHaveBeenLastCalledWith('Failed to create share link'))

    vi.mocked(createShareLink).mockResolvedValueOnce({ token: 'tok' } as never)
    await user.click(screen.getByRole('button', { name: 'Create Share Link' }))
    await waitFor(() => expect(toast.success).toHaveBeenLastCalledWith('Share link created'))
    await user.click(await screen.findByRole('button', { name: 'Copy share link' }))
    expect(toast.success).toHaveBeenLastCalledWith('Link copied to clipboard')
  })

  it('reports the zero-trust share: email missing, no versions, created', async () => {
    const user = userEvent.setup()
    renderDialog()
    await pickMode(user, 'Zero-trust view-only (watermarked, audited)')

    await user.click(screen.getByRole('button', { name: 'Create Share Link' }))
    expect(toast.error).toHaveBeenLastCalledWith('Recipient email required for zero-trust share')

    await user.type(screen.getByLabelText('Recipient email'), 'someone@example.com')
    vi.mocked(getVersions).mockResolvedValueOnce([] as never)
    await user.click(screen.getByRole('button', { name: 'Create Share Link' }))
    await waitFor(() => expect(toast.error).toHaveBeenLastCalledWith('Document has no versions to share'))

    vi.mocked(getVersions).mockResolvedValueOnce([{ id: 'v1' }] as never)
    vi.mocked(createZTShare).mockResolvedValueOnce({ share_url: 'https://x.test/zt' } as never)
    await user.click(screen.getByRole('button', { name: 'Create Share Link' }))
    await waitFor(() => expect(toast.success).toHaveBeenLastCalledWith('Zero-trust share created'))
  })
})

describe('<ShareDialog> toasts, in Arabic', () => {
  it.each([
    [1, 'تمت المشاركة مع شخص واحد'],
    [2, 'تمت المشاركة مع شخصين'],
  ])('counts %i people it shared with', async (count, message) => {
    await inArabic(async () => {
      const user = userEvent.setup()
      vi.mocked(grantPermission).mockResolvedValue({} as never)
      renderDialog()
      await pick(user, 'Amanda Anderson', 'amanda.anderson@acme.local')
      if (count === 2) await pick(user, 'Christopher Taylor', 'christopher.taylor@acme.local')
      await user.click(screen.getByTestId('share-people-submit'))
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(message))
    })
  })

  it('names one recipient it could not reach, isolated, then the server\'s reason', async () => {
    await inArabic(async () => {
      const user = userEvent.setup()
      vi.mocked(grantPermission).mockRejectedValue(apiError('permission denied'))
      renderDialog()
      await pick(user, 'Amanda Anderson', 'amanda.anderson@acme.local')
      await user.click(screen.getByTestId('share-people-submit'))
      await waitFor(() => expect(toast.error).toHaveBeenCalled())
      expect(toast.error).toHaveBeenCalledWith(`تعذّرت المشاركة مع ${isolate('Amanda Anderson')}: ${REFUSED}`)
    })
  })

  it('names every recipient it could not reach with the Arabic separator', async () => {
    await inArabic(async () => {
      const user = userEvent.setup()
      vi.mocked(grantPermission).mockRejectedValue(apiError('permission denied'))
      renderDialog()
      await pick(user, 'Amanda Anderson', 'amanda.anderson@acme.local')
      await pick(user, 'Christopher Taylor', 'christopher.taylor@acme.local')
      await user.click(screen.getByTestId('share-people-submit'))
      await waitFor(() => expect(toast.error).toHaveBeenCalled())
      expect(toast.error).toHaveBeenCalledWith(
        `تعذّرت المشاركة مع ${isolate('Amanda Anderson')}، ${isolate('Christopher Taylor')} — ${REFUSED}`,
      )
    })
  })

  it('gives a reason in Arabic when the error carries none', async () => {
    await inArabic(async () => {
      const user = userEvent.setup()
      vi.mocked(grantPermission).mockRejectedValue(new Error('Network Error'))
      renderDialog()
      await pick(user, 'Amanda Anderson', 'amanda.anderson@acme.local')
      await user.click(screen.getByTestId('share-people-submit'))
      await waitFor(() => expect(toast.error).toHaveBeenCalled())
      expect(toast.error).toHaveBeenCalledWith(`تعذّرت المشاركة مع ${isolate('Amanda Anderson')}: رفض الخادم الطلب`)
    })
  })

  it('reports a created link, a link without a token, a failed link and a copied link', async () => {
    await inArabic(async () => {
      const user = userEvent.setup()
      renderDialog()
      await pickMode(user, 'Standard share link')

      vi.mocked(createShareLink).mockResolvedValueOnce({} as never)
      await user.click(screen.getByRole('button', { name: 'Create Share Link' }))
      await waitFor(() => expect(toast.error).toHaveBeenLastCalledWith('تم إنشاء رابط المشاركة، لكن الرمز غير موجود في الاستجابة'))

      vi.mocked(createShareLink).mockRejectedValueOnce(new Error('offline'))
      await user.click(screen.getByRole('button', { name: 'Create Share Link' }))
      await waitFor(() => expect(toast.error).toHaveBeenLastCalledWith('تعذّر إنشاء رابط المشاركة'))

      vi.mocked(createShareLink).mockResolvedValueOnce({ token: 'tok' } as never)
      await user.click(screen.getByRole('button', { name: 'Create Share Link' }))
      await waitFor(() => expect(toast.success).toHaveBeenLastCalledWith('تم إنشاء رابط المشاركة'))
      await user.click(await screen.findByRole('button', { name: 'Copy share link' }))
      expect(toast.success).toHaveBeenLastCalledWith('تم نسخ الرابط إلى الحافظة')
    })
  })

  it('reports the zero-trust share: email missing, no versions, created', async () => {
    await inArabic(async () => {
      const user = userEvent.setup()
      renderDialog()
      await pickMode(user, 'Zero-trust view-only (watermarked, audited)')

      await user.click(screen.getByRole('button', { name: 'Create Share Link' }))
      expect(toast.error).toHaveBeenLastCalledWith('البريد الإلكتروني للمستلم مطلوب لمشاركة الثقة المعدومة')

      await user.type(screen.getByLabelText('Recipient email'), 'someone@example.com')
      vi.mocked(getVersions).mockResolvedValueOnce([] as never)
      await user.click(screen.getByRole('button', { name: 'Create Share Link' }))
      await waitFor(() => expect(toast.error).toHaveBeenLastCalledWith('لا توجد إصدارات لهذا المستند لمشاركتها'))

      vi.mocked(getVersions).mockResolvedValueOnce([{ id: 'v1' }] as never)
      vi.mocked(createZTShare).mockResolvedValueOnce({ share_url: 'https://x.test/zt' } as never)
      await user.click(screen.getByRole('button', { name: 'Create Share Link' }))
      await waitFor(() => expect(toast.success).toHaveBeenLastCalledWith('تم إنشاء مشاركة الثقة المعدومة'))
    })
  })
})
