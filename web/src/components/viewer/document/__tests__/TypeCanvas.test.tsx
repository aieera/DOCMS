import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The four editor and annotation components are replaced by stand-ins that expose the props the
// canvas gave them: what each one does is tested with the component itself.
vi.mock('@/components/viewer/ImageAnnotationLayer', () => ({
  ImageAnnotationLayer: (p: Record<string, unknown>) => (
    <div
      data-testid="stub-image-annotation"
      data-document-id={String(p.documentId)}
      data-version-id={String(p.versionId)}
      data-image-url={String(p.imageUrl)}
      data-can-create={String(p.canCreate)}
      data-fill={String(p.fill)}
    />
  ),
}))
vi.mock('@/components/viewer/VideoAnnotationLayer', () => ({
  VideoAnnotationLayer: (p: Record<string, unknown>) => (
    <div
      data-testid="stub-video-annotation"
      data-document-id={String(p.documentId)}
      data-version-id={String(p.versionId)}
      data-video-url={String(p.videoUrl)}
      data-can-create={String(p.canCreate)}
    />
  ),
}))
vi.mock('@/components/documents/CollaborativeEditor', () => ({
  CollaborativeEditor: (p: Record<string, unknown>) => (
    <div data-testid="stub-collab-editor" data-document-id={String(p.documentId)} />
  ),
}))
vi.mock('@/components/viewer/CoauthorEditor', () => ({
  CoauthorEditor: (p: Record<string, unknown>) => (
    <button
      type="button"
      data-testid="stub-coauthor"
      data-version-id={String(p.versionId)}
      data-mime-type={String(p.mimeType)}
      data-file-name={String(p.fileName)}
      data-can-edit={String(p.canEdit)}
    >
      Edit in browser
    </button>
  ),
}))
vi.mock('@/api/documents', () => ({ getDownloadURL: vi.fn() }))
vi.mock('@/lib/download', () => ({ saveVersionFile: vi.fn() }))

import { getDownloadURL } from '@/api/documents'
import { saveVersionFile } from '@/lib/download'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../../public/locales/ar/common.json'
import arDocuments from '../../../../../public/locales/ar/documents.json'
import { FileFallbackCard, TypeCanvas } from '../TypeCanvas'
import { typeCapsOf } from '../typeCaps'
import { renderInViewer, type RenderInViewerOptions } from './viewerTestUtils'

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const TITLE = 'Master Services Agreement.pdf'
const ALIAS = '/api/v1/documents/d1/versions/v1/download'

/** A document of `mime` with a version, the way DocumentViewer would hand it to the canvas. */
function canvasOf(mime: string, over: RenderInViewerOptions = {}) {
  return renderInViewer(<TypeCanvas />, { caps: typeCapsOf(mime), ...over, doc: { mime_type: mime, ...over.doc } })
}

beforeEach(() => {
  vi.mocked(getDownloadURL).mockReset()
  vi.mocked(getDownloadURL).mockResolvedValue({ url: 'https://s/signed', expires_at: '' })
  vi.mocked(saveVersionFile).mockReset()
  vi.mocked(saveVersionFile).mockResolvedValue(undefined)
})

describe('the canvas region', () => {
  it('is a focusable region named "Document content" for every canvas', () => {
    for (const mime of ['image/png', 'video/mp4', 'audio/mpeg', DOCX, 'application/zip']) {
      const { unmount } = canvasOf(mime)
      const region = screen.getByRole('region', { name: 'Document content' })
      expect(region).toHaveAttribute('tabindex', '0')
      unmount()
    }
    renderInViewer(<TypeCanvas />, { caps: typeCapsOf('', 'note', false), doc: { doc_type: 'note' } })
    expect(screen.getByRole('region', { name: 'Document content' })).toBeInTheDocument()
  })

  it('never mirrors a picture: the image region is left to right, every other canvas follows the UI', () => {
    canvasOf('image/png')
    expect(screen.getByRole('region', { name: 'Document content' })).toHaveAttribute('dir', 'ltr')
    cleanup()
    for (const mime of ['video/mp4', 'audio/mpeg', DOCX, 'application/zip']) {
      const { unmount } = canvasOf(mime)
      expect(screen.getByRole('region', { name: 'Document content' })).not.toHaveAttribute('dir')
      unmount()
    }
    renderInViewer(<TypeCanvas />, { caps: typeCapsOf('application/pdf', null, false), doc: { current_version_id: undefined } })
    expect(screen.getByRole('region', { name: 'Document content' })).not.toHaveAttribute('dir')
  })

  it('never links to the download alias: it answers JSON, not the file (DEF-12)', async () => {
    for (const mime of ['image/png', 'video/mp4', 'audio/mpeg', DOCX, 'application/zip']) {
      const { container, unmount } = canvasOf(mime)
      if (mime === 'audio/mpeg') await waitFor(() => expect(container.querySelector('audio')).not.toBeNull())
      expect(container.querySelectorAll('a[href*="/versions/"], a[href*="/download"]')).toHaveLength(0)
      unmount()
    }
  })

  it('draws nothing for a PDF: the page canvas owns it', () => {
    const { container } = renderInViewer(<TypeCanvas />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('image', () => {
  it('hands the annotation layer the version and the download alias', () => {
    canvasOf('image/png')
    const layer = screen.getByTestId('stub-image-annotation')
    expect(layer).toHaveAttribute('data-document-id', 'd1')
    expect(layer).toHaveAttribute('data-version-id', 'v1')
    expect(layer).toHaveAttribute('data-image-url', ALIAS)
    expect(layer).toHaveAttribute('data-can-create', 'true')
  })

  it('asks the layer to fill the frame, so the zoom scales a small picture too', () => {
    canvasOf('image/png')
    expect(screen.getByTestId('stub-image-annotation')).toHaveAttribute('data-fill', 'true')
  })

  // The server allows a new annotation with `edit` or the separate `annotation.create` grant, which
  // `can_edit` does not show: the tools stay, as on the route before the switch (fix round 1, I1).
  it('offers the drawing tools to a reader too: the server decides', () => {
    canvasOf('image/png', { doc: { permissions: { can_edit: false } } })
    expect(screen.getByTestId('stub-image-annotation')).toHaveAttribute('data-can-create', 'true')
  })

  it('draws the frame 560 px wide at 100 %, scaled by the zoom, and never mirrors it', () => {
    const { unmount } = canvasOf('image/png')
    const frame = screen.getByTestId('image-frame')
    expect(frame).toHaveStyle({ width: '560px' })
    expect(frame).toHaveAttribute('dir', 'ltr')
    unmount()

    canvasOf('image/png', { state: { zoom: 150 } })
    expect(screen.getByTestId('image-frame')).toHaveStyle({ width: '840px' })
  })
})

describe('video', () => {
  // The player streams from the signed URL, as the audio card does: the alias would be fetched
  // whole into memory before the first frame (final review A-I4).
  it('hands the annotation layer the version and the signed URL, to stream from', async () => {
    canvasOf('video/mp4')
    const layer = await screen.findByTestId('stub-video-annotation')
    expect(layer).toHaveAttribute('data-document-id', 'd1')
    expect(layer).toHaveAttribute('data-version-id', 'v1')
    expect(layer).toHaveAttribute('data-video-url', 'https://s/signed')
    expect(layer).toHaveAttribute('data-can-create', 'true')
    expect(getDownloadURL).toHaveBeenCalledWith('d1', 'v1')
  })

  it('says it is preparing until the signed URL is there, and never hands the layer the alias', async () => {
    let resolve!: (v: { url: string; expires_at: string }) => void
    vi.mocked(getDownloadURL).mockReturnValue(new Promise((r) => (resolve = r)))
    canvasOf('video/mp4')
    expect(screen.queryByTestId('stub-video-annotation')).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('Preparing preview…')
    resolve({ url: 'https://s/late', expires_at: '' })
    expect(await screen.findByTestId('stub-video-annotation')).toHaveAttribute('data-video-url', 'https://s/late')
    expect(screen.getByTestId('stub-video-annotation')).not.toHaveAttribute('data-video-url', ALIAS)
  })

  it('says so when the signed URL cannot be fetched', async () => {
    vi.mocked(getDownloadURL).mockRejectedValue(new Error('boom'))
    canvasOf('video/mp4')
    expect(await screen.findByRole('alert')).toHaveTextContent("The video couldn't be loaded")
    expect(screen.queryByTestId('stub-video-annotation')).toBeNull()
  })

  it('offers the pin to a reader too: the server decides', async () => {
    canvasOf('video/mp4', { doc: { permissions: { can_edit: false } } })
    expect(await screen.findByTestId('stub-video-annotation')).toHaveAttribute('data-can-create', 'true')
  })
})

describe('audio', () => {
  it('is a card with the title and the player on the signed URL', async () => {
    canvasOf('audio/mpeg')
    const card = screen.getByTestId('preview-audio')
    expect(within(card).getByText(TITLE)).toBeInTheDocument()
    await waitFor(() => expect(card.querySelector('audio')).not.toBeNull())
    const audio = card.querySelector('audio')!
    expect(audio).toHaveAttribute('src', 'https://s/signed')
    expect(audio).toHaveAttribute('controls')
    expect(getDownloadURL).toHaveBeenCalledWith('d1', 'v1')
  })

  it('shows no player until the signed URL is there', async () => {
    let resolve!: (v: { url: string; expires_at: string }) => void
    vi.mocked(getDownloadURL).mockReturnValue(new Promise((r) => (resolve = r)))
    canvasOf('audio/mpeg')
    const card = screen.getByTestId('preview-audio')
    expect(card.querySelector('audio')).toBeNull()
    expect(within(card).getByText('Preparing preview…')).toBeInTheDocument()
    resolve({ url: 'https://s/late', expires_at: '' })
    await waitFor(() => expect(card.querySelector('audio')).toHaveAttribute('src', 'https://s/late'))
  })

  it('says so, and offers the file, when the player cannot play it', async () => {
    canvasOf('audio/mpeg')
    const card = screen.getByTestId('preview-audio')
    await waitFor(() => expect(card.querySelector('audio')).not.toBeNull())
    fireEvent.error(card.querySelector('audio')!)
    expect(screen.getByRole('alert')).toHaveTextContent("The audio couldn't be loaded")
    expect(card.querySelector('audio')).toBeNull()
    await userEvent.setup().click(within(card).getByRole('button', { name: 'Download' }))
    expect(saveVersionFile).toHaveBeenCalledTimes(1)
    expect(saveVersionFile).toHaveBeenCalledWith('d1', 'v1', TITLE)
  })

  it('says so when the signed URL cannot be fetched', async () => {
    vi.mocked(getDownloadURL).mockRejectedValue(new Error('boom'))
    canvasOf('audio/mpeg')
    expect(await screen.findByText("The audio couldn't be loaded")).toBeInTheDocument()
    const card = screen.getByTestId('preview-audio')
    expect(card.querySelector('audio')).toBeNull()
    expect(screen.getByRole('alert')).toHaveTextContent("The audio couldn't be loaded")
  })
})

describe('notes, wiki pages and text files', () => {
  it('is the collaborative editor, also before the first version exists', () => {
    renderInViewer(<TypeCanvas />, { caps: typeCapsOf('', 'note', false), doc: { doc_type: 'note', mime_type: '', current_version_id: undefined } })
    expect(screen.getByTestId('stub-collab-editor')).toHaveAttribute('data-document-id', 'd1')
  })

  it('is the same editor for someone who cannot edit: read-only is the editor\'s own', () => {
    renderInViewer(<TypeCanvas />, {
      caps: typeCapsOf('', 'note', true),
      doc: { doc_type: 'note', mime_type: '', permissions: { can_edit: false } },
    })
    expect(screen.getByTestId('stub-collab-editor')).toHaveAttribute('data-document-id', 'd1')
  })

  it('is the same editor for a text file', () => {
    canvasOf('text/markdown')
    expect(screen.getByTestId('stub-collab-editor')).toBeInTheDocument()
  })

  it('sits in a 760 px card', () => {
    canvasOf('text/plain')
    const card = screen.getByTestId('editor-card')
    expect(card).toContainElement(screen.getByTestId('stub-collab-editor'))
    expect(card.className).toContain('max-w-[760px]')
  })
})

describe('Office files', () => {
  it('say preview is not available, and offer the editor and the download', () => {
    canvasOf(DOCX)
    const card = screen.getByTestId('preview-fallback')
    expect(card).toHaveTextContent("Preview isn't available for this file type")
    expect(within(card).getByText(TITLE)).toBeInTheDocument()
    const editor = within(card).getByTestId('stub-coauthor')
    expect(editor).toHaveAttribute('data-version-id', 'v1')
    expect(editor).toHaveAttribute('data-mime-type', DOCX)
    expect(editor).toHaveAttribute('data-file-name', TITLE)
    expect(editor).toHaveAttribute('data-can-edit', 'true')
    expect(within(card).getByRole('button', { name: 'Download' })).toBeInTheDocument()
  })

  it('download the version through saveVersionFile, named by the title', async () => {
    canvasOf(DOCX)
    await userEvent.setup().click(screen.getByTestId('preview-download'))
    expect(saveVersionFile).toHaveBeenCalledTimes(1)
    expect(saveVersionFile).toHaveBeenCalledWith('d1', 'v1', TITLE)
  })

  it('open the editor read-only for someone who cannot edit', () => {
    canvasOf(DOCX, { doc: { permissions: { can_edit: false } } })
    expect(screen.getByTestId('stub-coauthor')).toHaveAttribute('data-can-edit', 'false')
  })

  it('draw only the card: no picture frame, and no signed URL is fetched for them', () => {
    canvasOf(DOCX)
    expect(screen.queryByTestId('image-frame')).toBeNull()
    expect(screen.queryByRole('img')).toBeNull()
    expect(getDownloadURL).not.toHaveBeenCalled()
  })
})

describe('other files', () => {
  it('get the same card without the editor', () => {
    canvasOf('application/zip')
    const card = screen.getByTestId('preview-fallback')
    expect(card).toHaveTextContent("Preview isn't available for this file type")
    expect(screen.queryByTestId('stub-coauthor')).toBeNull()
    expect(within(card).getByRole('button', { name: 'Download' })).toBeInTheDocument()
  })
})

describe('a document with no file', () => {
  it('invites the upload, with the way to the workspace', () => {
    renderInViewer(<TypeCanvas />, { caps: typeCapsOf('application/pdf', null, false), doc: { current_version_id: undefined } })
    expect(screen.getByText('No file uploaded yet')).toBeInTheDocument()
    expect(screen.getByText('Upload a file to enable preview, OCR and search.')).toBeInTheDocument()
    const cta = screen.getByTestId('no-content-upload-cta')
    expect(cta).toHaveAttribute('href', '/workspaces/ws-1')
    expect(cta).toHaveTextContent('Go to workspace to upload')
    expect(getDownloadURL).not.toHaveBeenCalled()
  })
})

describe('FileFallbackCard', () => {
  it('stands alone, outside the viewer: title, message, a Download that calls back, and a slot for the editor', async () => {
    const onDownload = vi.fn()
    render(
      <FileFallbackCard
        title="Archive.zip"
        mime="application/zip"
        onDownload={onDownload}
        edit={<button type="button">Slot</button>}
      />,
    )
    const card = screen.getByTestId('preview-fallback')
    expect(within(card).getByText('Archive.zip')).toHaveAttribute('dir', 'auto')
    expect(card).toHaveTextContent("Preview isn't available for this file type")
    expect(within(card).getByRole('button', { name: 'Slot' })).toBeInTheDocument()
    expect(screen.queryAllByRole('link')).toHaveLength(0)
    await userEvent.setup().click(within(card).getByRole('button', { name: 'Download' }))
    expect(onDownload).toHaveBeenCalledTimes(1)
  })

  it('has only the Download when no slot is given', () => {
    render(<FileFallbackCard title="Archive.zip" mime="application/zip" onDownload={vi.fn()} />)
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })
})

describe('Arabic', () => {
  beforeEach(async () => {
    i18n.addResourceBundle('ar', 'common', arCommon)
    i18n.addResourceBundle('ar', 'documents', arDocuments)
    await i18n.changeLanguage('ar')
  })
  afterEach(async () => {
    await i18n.changeLanguage('en')
  })

  it('names the region and the Office card in Arabic, and keeps the title as the user wrote it', () => {
    canvasOf(DOCX, { dir: 'rtl' })
    expect(screen.getByRole('region', { name: 'محتوى المستند' })).toBeInTheDocument()
    const card = screen.getByTestId('preview-fallback')
    expect(card).toHaveTextContent('المعاينة غير متاحة لهذا النوع من الملفات')
    expect(within(card).getByRole('button', { name: 'تنزيل' })).toBeInTheDocument()
    expect(within(card).getByText(TITLE)).toHaveAttribute('dir', 'auto')
  })

  it('invites the upload in Arabic', () => {
    renderInViewer(<TypeCanvas />, { caps: typeCapsOf('application/pdf', null, false), doc: { current_version_id: undefined }, dir: 'rtl' })
    expect(screen.getByText('لم يُرفع أي ملف بعد')).toBeInTheDocument()
    expect(screen.getByTestId('no-content-upload-cta')).toHaveTextContent('انتقل إلى مساحة العمل للرفع')
  })
})

describe('accessibility', () => {
  it('has no axe violations on the Office card, the empty state and the audio card, in light, dark and RTL', async () => {
    const cases: Array<[string, RenderInViewerOptions]> = [
      ['office', { doc: { mime_type: DOCX }, caps: typeCapsOf(DOCX) }],
      ['empty', { doc: { current_version_id: undefined }, caps: typeCapsOf('application/pdf', null, false) }],
      ['audio', { doc: { mime_type: 'audio/mpeg' }, caps: typeCapsOf('audio/mpeg') }],
    ]
    for (const [name, opts] of cases) {
      for (const mode of AXE_MODES) {
        const r = renderInViewer(inMode(<TypeCanvas />, mode), { ...opts, dir: mode === 'rtl' ? 'rtl' : 'ltr' })
        if (name === 'audio') await waitFor(() => expect(r.container.querySelector('audio')).not.toBeNull())
        await expectNoAxeViolations(r.container)
        r.unmount()
      }
    }
  })
})
