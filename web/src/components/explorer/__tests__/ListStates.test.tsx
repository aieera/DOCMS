import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'
import { EmptyFolder, FolderUnavailable, NoMatch } from '../ListStates'

// A name inside a sentence is wrapped in a bidi isolate; the sentence is read without it.
const textOf = (el: Element | null) => (el?.textContent ?? '').replace(/[⁦-⁩]/g, '')
/** A heading read without the isolates around the name in it. */
const heading = (text: string) => screen.getByRole('heading', { name: (name) => name.replace(/[⁦-⁩]/g, '') === text })
const para = (text: string) => screen.getByText((_, el) => el?.tagName === 'P' && textOf(el) === text)

describe('EmptyFolder', () => {
  it('says the folder is empty, names it, and offers Upload', async () => {
    const onUpload = vi.fn()
    render(<EmptyFolder folderName="NDAs" canUpload onUpload={onUpload} />)
    expect(screen.getByRole('heading', { name: 'This folder is empty' })).toBeInTheDocument()
    expect(para('Upload files or drag them here to add them to NDAs.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Upload' }))
    expect(onUpload).toHaveBeenCalledTimes(1)
  })

  it('offers no Upload where nothing can be uploaded', () => {
    render(<EmptyFolder folderName="NDAs" canUpload={false} onUpload={vi.fn()} />)
    expect(screen.getByRole('heading', { name: 'This folder is empty' })).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('isolates the folder name inside the sentence and fills the list region', () => {
    render(<EmptyFolder folderName="عقود" canUpload onUpload={vi.fn()} />)
    expect(para('Upload files or drag them here to add them to عقود.').textContent).toContain('⁨عقود⁩')
    expect(screen.getByTestId('explorer-empty')).toHaveClass('flex-1')
  })
})

describe('NoMatch', () => {
  it('quotes the query, says what was searched, and clears on the button', async () => {
    const onClear = vi.fn()
    render(<NoMatch query="zzz" folderName="NDAs" onClear={onClear} />)
    expect(heading('No files match “zzz”')).toBeInTheDocument()
    expect(para('Only NDAs is searched. Try another name or go up a folder.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(onClear).toHaveBeenCalledTimes(1)
  })

  it('clears first, then hands focus to the search field', async () => {
    const order: string[] = []
    const onClear = vi.fn(() => order.push('clear'))
    render(
      <>
        <input id="explorer-search" aria-label="Search" onFocus={() => order.push('focus')} />
        <NoMatch query="zzz" folderName="NDAs" onClear={onClear} />
      </>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(order).toEqual(['clear', 'focus'])
    expect(screen.getByRole('textbox', { name: 'Search' })).toHaveFocus()
  })

  it('isolates the query and the folder name', () => {
    render(<NoMatch query="عقد" folderName="مجلد" onClear={vi.fn()} />)
    expect(screen.getByRole('heading').textContent).toBe('No files match “⁨عقد⁩”')
    expect(para('Only مجلد is searched. Try another name or go up a folder.').textContent).toContain('⁨مجلد⁩')
  })
})

describe('FolderUnavailable', () => {
  it('403: a lock and "You can\'t open this folder", with the way out', async () => {
    const onRoot = vi.fn()
    const { container } = render(<FolderUnavailable kind="forbidden" onRoot={onRoot} />)
    expect(screen.getByRole('heading', { name: "You can't open this folder" })).toBeInTheDocument()
    expect(container.querySelector('svg.lucide-lock')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Go to workspace root' }))
    expect(onRoot).toHaveBeenCalledTimes(1)
  })

  it('404: a crossed folder and "This folder no longer exists", with the way out', async () => {
    const onRoot = vi.fn()
    const { container } = render(<FolderUnavailable kind="not-found" onRoot={onRoot} />)
    expect(screen.getByRole('heading', { name: 'This folder no longer exists' })).toBeInTheDocument()
    expect(container.querySelector('svg.lucide-folder-x')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Go to workspace root' }))
    expect(onRoot).toHaveBeenCalledTimes(1)
  })
})

describe('in Arabic', () => {
  beforeAll(() => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
  })
  afterEach(async () => {
    await i18n.changeLanguage('en')
  })

  it('reads every state from the Arabic catalogue', async () => {
    await i18n.changeLanguage('ar')
    const { unmount } = render(<EmptyFolder folderName="NDAs" canUpload onUpload={vi.fn()} />)
    expect(screen.getByRole('heading', { name: 'هذا المجلد فارغ' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'رفع' })).toBeInTheDocument()
    unmount()

    const noMatch = render(<NoMatch query="zzz" folderName="NDAs" onClear={vi.fn()} />)
    expect(screen.getByRole('heading').textContent).toBe('لا توجد ملفات تطابق «⁨zzz⁩»')
    expect(screen.getByRole('button', { name: 'مسح البحث' })).toBeInTheDocument()
    noMatch.unmount()

    const gone = render(<FolderUnavailable kind="not-found" onRoot={vi.fn()} />)
    expect(screen.getByRole('heading', { name: 'لم يعد هذا المجلد موجودًا' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'الانتقال إلى جذر مساحة العمل' })).toBeInTheDocument()
    gone.unmount()

    render(<FolderUnavailable kind="forbidden" onRoot={vi.fn()} />)
    expect(screen.getByRole('heading', { name: 'لا يمكنك فتح هذا المجلد' })).toBeInTheDocument()
  })
})

describe('axe', () => {
  it.each(AXE_MODES)('every state has no violations (%s)', async (mode) => {
    const { container } = render(
      inMode(
        <>
          <EmptyFolder folderName="NDAs" canUpload onUpload={vi.fn()} />
          <NoMatch query="zzz" folderName="NDAs" onClear={vi.fn()} />
          <FolderUnavailable kind="forbidden" onRoot={vi.fn()} />
          <FolderUnavailable kind="not-found" onRoot={vi.fn()} />
        </>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
