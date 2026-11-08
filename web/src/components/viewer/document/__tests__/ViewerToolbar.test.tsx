import { createRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import arCommon from '../../../../../public/locales/ar/common.json'
import arDocuments from '../../../../../public/locales/ar/documents.json'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { typeCapsOf } from '../typeCaps'
import { ViewerToolbar } from '../ViewerToolbar'
import { PDF_CAPS, renderInViewer } from './viewerTestUtils'

const noop = () => {}

function bar(props: Partial<Parameters<typeof ViewerToolbar>[0]> = {}) {
  return <ViewerToolbar pageCount={5} findOpen={false} onToggleFind={noop} {...props} />
}

const IMAGE_CAPS = typeCapsOf('image/png')
const VIDEO_CAPS = typeCapsOf('video/mp4')

const btn = (name: string) => screen.getByRole('button', { name })

afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('ViewerToolbar pager', () => {
  it('shows the page, disables Previous on the first page and steps forward', async () => {
    const user = userEvent.setup()
    const { set } = renderInViewer(bar(), { state: { page: 1 } })

    expect(btn('Previous page')).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByText('Page 1 of 5')).toBeInTheDocument()

    await user.click(btn('Previous page'))
    expect(set).not.toHaveBeenCalled()
    await user.click(btn('Next page'))
    expect(set).toHaveBeenCalledWith({ page: 2 })
  })

  it('disables Next on the last page and steps back', async () => {
    const user = userEvent.setup()
    const { set } = renderInViewer(bar(), { state: { page: 5 } })

    expect(btn('Next page')).toHaveAttribute('aria-disabled', 'true')
    await user.click(btn('Next page'))
    expect(set).not.toHaveBeenCalled()
    await user.click(btn('Previous page'))
    expect(set).toHaveBeenCalledWith({ page: 4 })
  })

  it('keeps focus on a button that has just become unavailable (aria-disabled, never native disabled)', async () => {
    const user = userEvent.setup()
    renderInViewer(bar(), { state: { page: 1 } })

    const previous = btn('Previous page')
    previous.focus()
    await user.keyboard('{Enter}')
    expect(previous).toHaveFocus()
    expect(previous).not.toBeDisabled()
  })

  it('shows a requested page past the end as the last page', () => {
    renderInViewer(bar(), { state: { page: 99 } })
    expect(screen.getByText('Page 5 of 5')).toBeInTheDocument()
    expect(btn('Next page')).toHaveAttribute('aria-disabled', 'true')
  })

  it('announces page changes politely and draws the figures in bdi', () => {
    renderInViewer(bar(), { state: { page: 3 } })
    const live = screen.getByText('Page 3 of 5').closest('[aria-live]')
    expect(live).toHaveAttribute('aria-live', 'polite')
    expect(live?.querySelector('bdi')).toHaveTextContent('3 / 5')
  })

  it('mirrors the chevrons in RTL', () => {
    renderInViewer(bar())
    for (const name of ['Previous page', 'Next page']) {
      expect(btn(name).querySelector('svg')).toHaveClass('rtl:-scale-x-100')
    }
  })

  it('keeps the pager in Text mode (the page text follows the page)', async () => {
    const user = userEvent.setup()
    const { set } = renderInViewer(bar(), { state: { mode: 'text', page: 2 } })
    await user.click(btn('Next page'))
    expect(set).toHaveBeenCalledWith({ page: 3 })
  })
})

describe('ViewerToolbar zoom', () => {
  it('steps the zoom and resets it', async () => {
    const user = userEvent.setup()
    const { set } = renderInViewer(bar(), { state: { zoom: 100 } })

    await user.click(btn('Zoom in'))
    expect(set).toHaveBeenLastCalledWith({ zoom: 125 })
    await user.click(btn('Zoom out'))
    expect(set).toHaveBeenLastCalledWith({ zoom: 75 })
  })

  it('names the reset button with the zoom and resets to 100', async () => {
    const user = userEvent.setup()
    const { set } = renderInViewer(bar(), { state: { zoom: 150 } })

    const reset = btn('Reset zoom, 150%')
    expect(reset).toHaveTextContent('150%')
    expect(reset).toHaveAttribute('title', 'Reset zoom')
    await user.click(reset)
    expect(set).toHaveBeenCalledWith({ zoom: 100 })
  })

  it('shows 100% by default', () => {
    renderInViewer(bar())
    expect(btn('Reset zoom, 100%')).toBeInTheDocument()
  })

  it('holds at 200% and 50% without losing focus', async () => {
    const user = userEvent.setup()
    const max = renderInViewer(bar(), { state: { zoom: 200 } })
    expect(btn('Zoom in')).toHaveAttribute('aria-disabled', 'true')
    expect(btn('Zoom in')).not.toBeDisabled()
    await user.click(btn('Zoom in'))
    expect(max.set).not.toHaveBeenCalled()
    max.unmount()

    const min = renderInViewer(bar(), { state: { zoom: 50 } })
    expect(btn('Zoom out')).toHaveAttribute('aria-disabled', 'true')
    await user.click(btn('Zoom out'))
    expect(min.set).not.toHaveBeenCalled()
    expect(btn('Zoom in')).not.toHaveAttribute('aria-disabled')
  })
})

describe('ViewerToolbar modes', () => {
  it('asks to change mode through requestMode, never by writing the state', async () => {
    const user = userEvent.setup()
    const { set, requestMode } = renderInViewer(bar())

    const modes = screen.getByRole('group', { name: 'View mode' })
    expect(within(modes).getByRole('button', { name: 'Preview' })).toHaveAttribute('aria-pressed', 'true')

    await user.click(btn('Text'))
    expect(requestMode).toHaveBeenCalledWith('text')
    await user.click(btn('Redaction'))
    expect(requestMode).toHaveBeenCalledWith('redact')
    expect(set).not.toHaveBeenCalled()
  })

  it('presses the current mode', () => {
    renderInViewer(bar(), { state: { mode: 'text' } })
    expect(btn('Text')).toHaveAttribute('aria-pressed', 'true')
    expect(btn('Preview')).toHaveAttribute('aria-pressed', 'false')
  })

  it('presses Preview when the link asks for a mode the type does not have', () => {
    // A type with a Text mode but no redaction: a link asking for redaction shows Preview.
    renderInViewer(bar(), { caps: { ...PDF_CAPS, redaction: false }, state: { mode: 'redact' } })
    expect(btn('Preview')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('button', { name: 'Redaction' })).not.toBeInTheDocument()
  })

  it('offers only the modes the type has', () => {
    const textOnly = renderInViewer(bar(), { caps: { ...PDF_CAPS, redaction: false } })
    expect(btn('Text')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Redaction' })).not.toBeInTheDocument()
    textOnly.unmount()

    renderInViewer(bar(), { caps: IMAGE_CAPS })
    expect(btn('Text')).toBeInTheDocument()
    expect(btn('Redaction')).toBeInTheDocument()
  })

  it('draws no view-mode control when the type has only the preview (nothing to switch)', () => {
    const video = renderInViewer(bar(), { caps: VIDEO_CAPS })
    expect(screen.queryByRole('group', { name: 'View mode' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Preview' })).not.toBeInTheDocument()
    video.unmount()

    const audio = renderInViewer(bar(), { caps: typeCapsOf('audio/mpeg') })
    expect(screen.queryByRole('group', { name: 'View mode' })).not.toBeInTheDocument()
    audio.unmount()

    renderInViewer(bar(), { caps: typeCapsOf('application/pdf', undefined, false) })
    expect(screen.queryByRole('group', { name: 'View mode' })).not.toBeInTheDocument()
    // The rest of the bar is still there.
    expect(btn('Document information panel')).toBeInTheDocument()
  })

  it('leaves no divider beside the spacer when the mode control is absent', () => {
    const { container } = renderInViewer(bar(), { caps: { ...PDF_CAPS, textMode: false, redaction: false } })
    expect(btn('Page thumbnails')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'View mode' })).not.toBeInTheDocument()
    const spacer = container.querySelector('.flex-1')
    expect(spacer?.previousElementSibling).toBe(btn('Page thumbnails'))
  })

  it('keeps the mode names when the labels collapse to icons (section 1000px or narrower)', () => {
    const narrow = renderInViewer(bar(), { sectionWidth: 940 })
    const preview = btn('Preview')
    expect(within(preview).getByText('Preview')).toHaveClass('sr-only')
    narrow.unmount()

    renderInViewer(bar(), { sectionWidth: 1001 })
    expect(within(btn('Preview')).getByText('Preview')).not.toHaveClass('sr-only')
  })
})

describe('ViewerToolbar by type', () => {
  it('draws no pager, copies or thumbnails for an image, but keeps zoom', () => {
    renderInViewer(bar(), { caps: IMAGE_CAPS, wm: { status: 'ready', pageCount: 3 } })
    expect(screen.queryByRole('button', { name: 'Previous page' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Next page' })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Copy shown' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Page thumbnails' })).not.toBeInTheDocument()
    expect(btn('Zoom in')).toBeInTheDocument()
    expect(btn('Document information panel')).toBeInTheDocument()
  })

  it('draws neither zoom nor find for a video', () => {
    renderInViewer(bar(), { caps: VIDEO_CAPS })
    expect(screen.queryByRole('button', { name: 'Zoom in' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Zoom out' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Find in document' })).not.toBeInTheDocument()
    expect(btn('Document information panel')).toBeInTheDocument()
  })
})

describe('ViewerToolbar Text mode', () => {
  it('disables zoom and explains why, without acting', async () => {
    const user = userEvent.setup()
    const { set } = renderInViewer(bar(), { state: { mode: 'text' }, wm: { status: 'ready', pageCount: 5 } })

    for (const name of ['Zoom in', 'Zoom out', 'Reset zoom, 100%']) {
      expect(btn(name)).toHaveAttribute('aria-disabled', 'true')
      expect(btn(name)).toHaveAccessibleDescription('Applies to the page view')
      await user.click(btn(name))
    }
    expect(set).not.toHaveBeenCalled()
  })

  it('disables the copy choice and explains why', async () => {
    const user = userEvent.setup()
    const { set } = renderInViewer(bar(), { state: { mode: 'text' }, wm: { status: 'ready', pageCount: 5 } })

    const copies = screen.getByRole('group', { name: 'Copy shown' })
    for (const id of ['pdf-mode-original', 'pdf-mode-watermarked']) {
      const option = within(copies).getByTestId(id)
      expect(option).toHaveAttribute('aria-disabled', 'true')
      expect(option).toHaveAccessibleDescription('Applies to the page view')
    }
    await user.click(screen.getByTestId('pdf-mode-original'))
    expect(set).not.toHaveBeenCalled()
  })

  it('leaves zoom alone in the page modes', () => {
    renderInViewer(bar(), { state: { mode: 'redact' }, wm: { status: 'ready', pageCount: 5 } })
    expect(btn('Zoom in')).not.toHaveAttribute('aria-disabled')
    expect(screen.getByTestId('pdf-mode-original')).not.toHaveAttribute('aria-disabled')
  })
})

describe('ViewerToolbar copies', () => {
  it('is hidden while the watermark status loads and when there is none', () => {
    const loading = renderInViewer(bar(), { wm: { status: 'loading' } })
    expect(screen.queryByRole('group', { name: 'Copy shown' })).not.toBeInTheDocument()
    loading.unmount()

    renderInViewer(bar(), { wm: { status: 'none' } })
    expect(screen.queryByRole('group', { name: 'Copy shown' })).not.toBeInTheDocument()
  })

  it('shows the copy being drawn and switches it', async () => {
    const user = userEvent.setup()
    // Nothing asked for, a ready watermark: the watermarked copy is the one shown.
    const { set } = renderInViewer(bar(), { wm: { status: 'ready', pageCount: 5 } })

    const copies = screen.getByRole('group', { name: 'Copy shown' })
    expect(within(copies).getByTestId('pdf-mode-watermarked')).toHaveAttribute('aria-pressed', 'true')
    expect(within(copies).getByTestId('pdf-mode-original')).toHaveAttribute('aria-pressed', 'false')

    await user.click(within(copies).getByTestId('pdf-mode-original'))
    expect(set).toHaveBeenCalledWith({ copy: 'original' })
  })

  it('offers the watermarked copy while it is being made', async () => {
    const user = userEvent.setup()
    const { set } = renderInViewer(bar(), { state: { copy: 'original' }, wm: { status: 'processing', pageCount: 0 } })
    expect(screen.getByTestId('pdf-mode-watermarked')).not.toHaveAttribute('aria-disabled')
    await user.click(screen.getByTestId('pdf-mode-watermarked'))
    expect(set).toHaveBeenCalledWith({ copy: 'watermarked' })
  })

  // Redaction mode draws the original (the boxes are burned into it), whatever copy was picked: the
  // control says so instead of claiming the watermarked copy is on screen (final review A-I1).
  it('shows the original as the copy in Redaction mode, with Watermarked unavailable and why', async () => {
    const user = userEvent.setup()
    const { set } = renderInViewer(bar(), {
      state: { mode: 'redact', copy: 'watermarked' },
      wm: { status: 'ready', pageCount: 5 },
    })

    const copies = screen.getByRole('group', { name: 'Copy shown' })
    expect(within(copies).getByTestId('pdf-mode-original')).toHaveAttribute('aria-pressed', 'true')
    const watermarked = within(copies).getByTestId('pdf-mode-watermarked')
    expect(watermarked).toHaveAttribute('aria-pressed', 'false')
    expect(watermarked).toHaveAttribute('aria-disabled', 'true')
    expect(watermarked).toHaveAccessibleDescription('Redaction works on the original')
    await user.click(watermarked)
    expect(set).not.toHaveBeenCalled()
  })

  it('disables Watermarked with its reason when the copy failed', async () => {
    const user = userEvent.setup()
    const { set } = renderInViewer(bar(), { wm: { status: 'failed', pageCount: 0 } })

    const watermarked = screen.getByTestId('pdf-mode-watermarked')
    expect(watermarked).toHaveAttribute('aria-disabled', 'true')
    expect(watermarked).toHaveAccessibleDescription('No watermarked copy for this version')
    expect(screen.getByTestId('pdf-mode-original')).not.toHaveAttribute('aria-disabled')
    await user.click(watermarked)
    expect(set).not.toHaveBeenCalled()
  })
})

describe('ViewerToolbar panels and find', () => {
  it('toggles the thumbnail rail and the inspector', async () => {
    const user = userEvent.setup()
    const { set } = renderInViewer(bar(), { state: { thumbs: true, inspector: false } })

    expect(btn('Page thumbnails')).toHaveAttribute('aria-pressed', 'true')
    expect(btn('Document information panel')).toHaveAttribute('aria-pressed', 'false')
    for (const name of ['Page thumbnails', 'Document information panel']) {
      expect(btn(name).querySelector('svg')).toHaveClass('rtl:-scale-x-100')
    }

    await user.click(btn('Page thumbnails'))
    expect(set).toHaveBeenLastCalledWith({ thumbs: false })
    await user.click(btn('Document information panel'))
    expect(set).toHaveBeenLastCalledWith({ inspector: true })
  })

  it('has no thumbnail toggle for one page, or in a viewer 1100px wide or narrower', () => {
    const one = renderInViewer(bar({ pageCount: 1 }))
    expect(screen.queryByRole('button', { name: 'Page thumbnails' })).not.toBeInTheDocument()
    one.unmount()

    const narrow = renderInViewer(bar(), { rootWidth: 1000 })
    expect(screen.queryByRole('button', { name: 'Page thumbnails' })).not.toBeInTheDocument()
    narrow.unmount()

    const edge = renderInViewer(bar(), { rootWidth: 1100 })
    expect(screen.queryByRole('button', { name: 'Page thumbnails' })).not.toBeInTheDocument()
    edge.unmount()

    renderInViewer(bar(), { rootWidth: 1101 })
    expect(btn('Page thumbnails')).toBeInTheDocument()
  })

  it('finds in the PDF, pressed while the bar is open', async () => {
    const user = userEvent.setup()
    const onToggleFind = vi.fn()
    const closed = renderInViewer(bar({ onToggleFind }))
    expect(btn('Find in document')).toHaveAttribute('aria-pressed', 'false')
    await user.click(btn('Find in document'))
    expect(onToggleFind).toHaveBeenCalledTimes(1)
    closed.unmount()

    renderInViewer(bar({ findOpen: true }))
    expect(btn('Find in document')).toHaveAttribute('aria-pressed', 'true')
  })

  it('finds in the text of an image only in Text mode', () => {
    const preview = renderInViewer(bar(), { caps: IMAGE_CAPS, state: { mode: 'preview' } })
    expect(screen.queryByRole('button', { name: 'Find in document' })).not.toBeInTheDocument()
    preview.unmount()

    renderInViewer(bar(), { caps: IMAGE_CAPS, state: { mode: 'text' } })
    expect(btn('Find in document')).toBeInTheDocument()
  })

  it('has no Find in Redaction mode, where the band has Find & redact (the two bars never open together)', () => {
    renderInViewer(bar(), { state: { mode: 'redact' } })
    expect(btn('Redaction')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('button', { name: 'Find in document' })).not.toBeInTheDocument()
  })

  it('hands its toggles to the caller for focus management', () => {
    const findButtonRef = createRef<HTMLButtonElement>()
    const thumbsToggleRef = createRef<HTMLButtonElement>()
    const inspectorToggleRef = createRef<HTMLButtonElement>()
    renderInViewer(bar({ findButtonRef, thumbsToggleRef, inspectorToggleRef }))

    expect(findButtonRef.current).toBe(btn('Find in document'))
    expect(thumbsToggleRef.current).toBe(btn('Page thumbnails'))
    expect(inspectorToggleRef.current).toBe(btn('Document information panel'))
  })
})

describe('ViewerToolbar in Arabic', () => {
  it('reads every name from the catalogue', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')

    renderInViewer(bar(), { dir: 'rtl', state: { page: 2 }, wm: { status: 'ready', pageCount: 5 } })

    expect(screen.getByRole('button', { name: 'الصفحة السابقة' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'الصفحة التالية' })).toBeInTheDocument()
    expect(screen.getByText('الصفحة 2 من 5')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'تكبير' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'تصغير' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^إعادة ضبط التكبير، 100/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'الصفحات المصغّرة' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'لوحة معلومات المستند' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'البحث في المستند' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'وضع العرض' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'النسخة المعروضة' })).toBeInTheDocument()
    expect(screen.getByTestId('pdf-mode-original')).toHaveTextContent('الأصلية')
    expect(screen.getByTestId('pdf-mode-watermarked')).toHaveTextContent('بعلامة مائية')
  })

  it('explains an unavailable control in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')

    renderInViewer(bar(), { dir: 'rtl', state: { mode: 'text' }, wm: { status: 'failed', pageCount: 0 } })
    expect(screen.getByRole('button', { name: 'تكبير' })).toHaveAccessibleDescription('ينطبق على عرض الصفحة')

    // Both copies are unavailable in Text mode, so the mode's reason is the one given.
    expect(screen.getByTestId('pdf-mode-watermarked')).toHaveAccessibleDescription('ينطبق على عرض الصفحة')
  })
})

describe('ViewerToolbar accessibility', () => {
  it('has no axe violations in light, dark and RTL (page view, watermark ready)', async () => {
    for (const mode of AXE_MODES) {
      const r = renderInViewer(inMode(bar(), mode), {
        caps: PDF_CAPS,
        state: { page: 2, zoom: 125 },
        wm: { status: 'ready', pageCount: 5 },
        dir: mode === 'rtl' ? 'rtl' : 'ltr',
      })
      await expectNoAxeViolations(r.container)
      r.unmount()
    }
  })

  it('has no axe violations with the controls unavailable (Text mode, failed copy, ends of the range)', async () => {
    for (const mode of AXE_MODES) {
      const r = renderInViewer(inMode(bar({ findOpen: true }), mode), {
        state: { page: 1, zoom: 200, mode: 'text' },
        wm: { status: 'failed', pageCount: 0 },
        sectionWidth: 900,
        dir: mode === 'rtl' ? 'rtl' : 'ltr',
      })
      await expectNoAxeViolations(r.container)
      r.unmount()
    }
  })

  it('has no axe violations for an image', async () => {
    for (const mode of AXE_MODES) {
      const r = renderInViewer(inMode(bar(), mode), {
        caps: IMAGE_CAPS,
        doc: { mime_type: 'image/png' },
        dir: mode === 'rtl' ? 'rtl' : 'ltr',
      })
      await expectNoAxeViolations(r.container)
      r.unmount()
    }
  })
})
