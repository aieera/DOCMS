import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import type { ReactElement } from 'react'

vi.mock('@/api/ocr', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/ocr')>()),
  getOCR: vi.fn(),
  rerunOCR: vi.fn(),
}))
vi.mock('@/api/ner', () => ({ listEntities: vi.fn() }))
vi.mock('@/api/ocr-quality', () => ({ getDocumentOcrQuality: vi.fn() }))
vi.mock('@/api/documents', () => ({ getDownloadURL: vi.fn() }))
vi.mock('@/lib/clipboard', () => ({ copyText: vi.fn() }))
vi.mock('@/lib/notify', () => ({ notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }))
vi.mock('../StoredTextView', async () => {
  const { createElement } = await import('react')
  return {
    StoredTextView: (p: { title: string; findMatches?: unknown[]; findCurrent?: unknown }) =>
      createElement(
        'div',
        { 'data-testid': 'stub-stored', 'data-matches': p.findMatches ? p.findMatches.length : 'none', 'data-current': p.findCurrent ? 'yes' : 'no' },
        p.title,
      ),
  }
})
// pdf.js cannot load in jsdom (PF-9), and the viewer is not what is under test here: a stand-in
// that shows the props Text mode hands it, and lets the test turn the page from inside.
vi.mock('@/components/viewer/PDFLayoutViewer', async () => {
  const { createElement } = await import('react')
  return {
    PDFLayoutViewer: (p: { page?: number; url: string; entities?: unknown[]; onPageChange?: (n: number) => void }) =>
      createElement(
        'div',
        { 'data-testid': 'stub-layout', 'data-page': p.page, 'data-url': p.url, 'data-entities': p.entities ? p.entities.length : 'none' },
        createElement('button', { onClick: () => p.onPageChange?.(3) }, 'stub-go-3'),
      ),
  }
})

import { getDownloadURL } from '@/api/documents'
import { listEntities, type Entity } from '@/api/ner'
import { getOCR, rerunOCR, type OCRPage, type OCRResult } from '@/api/ocr'
import { getDocumentOcrQuality } from '@/api/ocr-quality'
import { copyText } from '@/lib/clipboard'
import { notify } from '@/lib/notify'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../../public/locales/ar/common.json'
import arDocuments from '../../../../../public/locales/ar/documents.json'
import { TextModeView } from '../TextModeView'
import { renderInViewer, type RenderInViewerOptions } from './viewerTestUtils'
import { typeCapsOf } from '../typeCaps'

const BOX = { x1: 10, y1: 10, x2: 100, y2: 30, text: 'Bravo text', confidence: 0.9 }
const WORD_BOXES = { page_width: 612, page_height: 792, words: [{ start: 0, end: 5, x0: 72, y0: 90, x1: 110, y1: 102 }] }

function page(n: number, text: string, over: Partial<OCRPage> = {}): OCRPage {
  return {
    id: `p${n}`,
    version_id: 'v1',
    page_number: n,
    text_content: text,
    confidence: 0.9,
    bounding_boxes: [],
    created_at: '2026-01-05T09:00:00Z',
    ...over,
  }
}

function ocr(over: Partial<OCRResult> & Pick<OCRResult, 'status'>) {
  vi.mocked(getOCR).mockResolvedValue({ pages: [], total_pages: 0, avg_confidence: 0, ...over })
}

function entity(over: Partial<Entity> = {}): Entity {
  return {
    id: 'e1',
    entity_type: 'PERSON',
    entity_value: 'Alpha',
    start_offset: 0,
    end_offset: 5,
    confidence: 0.98,
    is_pii: false,
    source: 'spacy',
    detected_at: '2026-01-05T09:00:00Z',
    ...over,
  }
}

const COMPLETED = (): OCRPage[] => [
  page(1, 'Alpha text'),
  page(2, 'Bravo text', { word_boxes: WORD_BOXES, bounding_boxes: [BOX], engine: 'surya' }),
]

// A manager also gets the review panel, which prints every page's text again: the page text of the
// article is looked for in the article.
const inArticle = async (text: string) => within(await screen.findByRole('article')).findByText(text)

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString()

// Who may re-run (and correct) OCR: the server's gate (ocr_handler.go rerun and correct), all of
// it. The role owner, admin or compliance_officer (403 otherwise, checked first: re-OCR is
// expensive), edit on the document (403), and no legal hold (423). A compliance officer with edit
// can act; a member with edit, an admin without edit and an admin under a hold cannot, and read
// statements with no instruction in them.
const REVIEWER: RenderInViewerOptions = { role: 'compliance_officer' }
const MEMBER_WITH_EDIT: RenderInViewerOptions = { role: 'member' }
const NO_EDIT: RenderInViewerOptions = { role: 'admin', doc: { permissions: { can_edit: false } } }
const ON_HOLD: RenderInViewerOptions = { role: 'admin', doc: { lifecycle_state: 'legal_hold' } }
/** Managers the server still refuses: the review panel shows for them, its controls do not. */
const MANAGER_CANNOT_ACT = [['an admin without edit', NO_EDIT], ['an admin under a legal hold', ON_HOLD]] as const
const CANNOT_ACT = [['a member with edit', MEMBER_WITH_EDIT], ...MANAGER_CANNOT_ACT] as const

function show(opts: RenderInViewerOptions = {}, pageCount = 2) {
  return renderInViewer(<TextModeView pageCount={pageCount} />, { state: { mode: 'text', page: 2 }, ...opts })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(listEntities).mockResolvedValue({ entities: [], total: 0, limit: 1000, offset: 0 })
  vi.mocked(getDocumentOcrQuality).mockResolvedValue({ summary: undefined, pages: [] })
  vi.mocked(getDownloadURL).mockResolvedValue({ url: 'https://files.test/signed', expires_at: '' } as never)
  vi.mocked(copyText).mockResolvedValue(undefined)
  vi.mocked(rerunOCR).mockResolvedValue({ status: 'queued', event_id: 'ev' })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('TextModeView, OCR text', () => {
  it("shows the current page's text, and only that page's", async () => {
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    show()
    const text = await screen.findByText('Bravo text')
    expect(text).toHaveAttribute('dir', 'auto')
    expect(screen.queryByText('Alpha text')).toBeNull()
    expect(screen.getByRole('heading', { level: 2, name: 'Extracted text' })).toBeInTheDocument()
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument()
    expect(screen.getByText(/ready to search, copy or translate/)).toBeInTheDocument()
  })

  it('follows the page in the view state', async () => {
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    show({ state: { mode: 'text', page: 1 } })
    expect(await screen.findByText('Alpha text')).toBeInTheDocument()
    expect(screen.queryByText('Bravo text')).toBeNull()
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument()
  })

  it('says so when OCR found nothing for the page', async () => {
    ocr({ status: 'completed', pages: [page(1, 'Alpha text'), page(2, '')], total_pages: 2 })
    show()
    expect(await screen.findByText('No text on this page')).toBeInTheDocument()
  })

  it('says so when the page is past the pages OCR read', async () => {
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    show({ state: { mode: 'text', page: 3 } }, 3)
    expect(await screen.findByText('No text on this page')).toBeInTheDocument()
  })

  it('copies the page text, and tells the user', async () => {
    const user = userEvent.setup()
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    show()
    await screen.findByText('Bravo text')
    await user.click(screen.getByRole('button', { name: 'Copy text' }))
    expect(copyText).toHaveBeenCalledWith('Bravo text')
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Text copied'))
  })

  it('shows and copies the correction a reviewer made, not the engine text it replaced', async () => {
    const user = userEvent.setup()
    ocr({ status: 'completed', pages: [page(2, 'Bravo txet', { corrected_text: 'Bravo text' })], total_pages: 1 })
    show()
    expect(await screen.findByText('Bravo text')).toBeInTheDocument()
    expect(screen.queryByText('Bravo txet')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Copy text' }))
    expect(copyText).toHaveBeenCalledWith('Bravo text')
  })

  it('reports a copy that fails', async () => {
    const user = userEvent.setup()
    vi.mocked(copyText).mockRejectedValue(new Error('denied'))
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    show()
    await screen.findByText('Bravo text')
    await user.click(screen.getByRole('button', { name: 'Copy text' }))
    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Could not copy the text'))
    expect(notify.success).not.toHaveBeenCalled()
  })

  it('has nothing to copy before there is text', async () => {
    ocr({ status: 'running' })
    show({ doc: { created_at: minutesAgo(5) } })
    await screen.findByText(/OCR is running/)
    expect(screen.getByRole('button', { name: 'Copy text' })).toBeDisabled()
  })

  it('lists what OCR found: status, pages, average confidence, engine', async () => {
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2, avg_confidence: 0.945 })
    show()
    await screen.findByText('Bravo text')
    expect(screen.getByText('OCR completed')).toBeInTheDocument()
    expect(screen.getByText('2 pages')).toBeInTheDocument()
    expect(screen.getByText('avg 94.5% char confidence')).toBeInTheDocument()
    expect(screen.getByText('surya')).toBeInTheDocument()
  })

  it('marks the entities on the page, until the switch is turned off', async () => {
    const user = userEvent.setup()
    vi.mocked(listEntities).mockResolvedValue({ entities: [entity()], total: 1, limit: 1000, offset: 0 })
    ocr({ status: 'completed', pages: [page(1, 'Alpha text')], total_pages: 1 })
    const { container } = show({ state: { mode: 'text', page: 1 } }, 1)
    await waitFor(() => expect(container.querySelector('mark')).not.toBeNull())
    expect(screen.getByTestId('entity-mark-PERSON')).toHaveTextContent('Alpha')

    const toggle = screen.getByRole('switch', { name: 'Highlight entities' })
    expect(toggle).toBeChecked()
    await user.click(toggle)
    expect(container.querySelector('mark')).toBeNull()
    expect(screen.getByText('Alpha text')).toBeInTheDocument()
  })

  it('re-bases an entity of a later page onto that page', async () => {
    vi.mocked(listEntities).mockResolvedValue({
      // "Alpha text\n\nBravo text": page 2 starts at 12.
      entities: [entity({ id: 'e2', entity_value: 'Bravo', start_offset: 12, end_offset: 17 })],
      total: 1,
      limit: 1000,
      offset: 0,
    })
    ocr({ status: 'completed', pages: [page(1, 'Alpha text'), page(2, 'Bravo text')], total_pages: 2 })
    show()
    expect(await screen.findByTestId('entity-mark-PERSON')).toHaveTextContent('Bravo')
  })
})

describe('TextModeView, layout boxes', () => {
  it('draws the layout viewer on the current page when the switch is on, and follows its page changes', async () => {
    const user = userEvent.setup()
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    const { set } = show()
    await screen.findByText('Bravo text')
    expect(screen.queryByTestId('stub-layout')).toBeNull()

    await user.click(screen.getByRole('switch', { name: 'Layout boxes' }))
    const layout = await screen.findByTestId('stub-layout')
    expect(layout).toHaveAttribute('data-page', '2')
    expect(layout).toHaveAttribute('data-url', 'https://files.test/signed')
    // The page text gives way to the page image.
    expect(screen.queryByText('Bravo text')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'stub-go-3' }))
    expect(set).toHaveBeenCalledWith({ page: 3 })

    await user.click(screen.getByRole('switch', { name: 'Layout boxes' }))
    expect(await screen.findByText('Bravo text')).toBeInTheDocument()
  })

  it('has the switch carry the old test id, and fetches the file only once it is on', async () => {
    const user = userEvent.setup()
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    show()
    await screen.findByText('Bravo text')
    const toggle = screen.getByTestId('ocr-show-layout')
    expect(toggle).toHaveAttribute('role', 'switch')
    expect(getDownloadURL).not.toHaveBeenCalled()
    await user.click(toggle)
    await screen.findByTestId('stub-layout')
    expect(getDownloadURL).toHaveBeenCalledWith('d1', 'v1')
  })

  it('waits on the signed URL under the old loading id', async () => {
    const user = userEvent.setup()
    vi.mocked(getDownloadURL).mockReturnValue(new Promise(() => {}))
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    show()
    await screen.findByText('Bravo text')
    await user.click(screen.getByRole('switch', { name: 'Layout boxes' }))
    expect(await screen.findByTestId('ocr-layout-loading')).toBeInTheDocument()
  })

  it('hands the layout viewer the entities only while they are highlighted', async () => {
    const user = userEvent.setup()
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    show()
    await screen.findByText('Bravo text')
    await user.click(screen.getByRole('switch', { name: 'Layout boxes' }))
    await waitFor(() => expect(screen.getByTestId('stub-layout')).toHaveAttribute('data-entities', '0'))
    await user.click(screen.getByRole('switch', { name: 'Highlight entities' }))
    expect(screen.getByTestId('stub-layout')).toHaveAttribute('data-entities', 'none')
  })

  it('says when the file address cannot be loaded', async () => {
    const user = userEvent.setup()
    vi.mocked(getDownloadURL).mockRejectedValue(new Error('nope'))
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    show()
    await screen.findByText('Bravo text')
    await user.click(screen.getByRole('switch', { name: 'Layout boxes' }))
    expect(await screen.findByText('Could not load document URL — switch back to text or retry.')).toBeInTheDocument()
  })

  it('disables the switch, with the reason, when the PDF has no boxes, and offers a full layout analysis to managers', async () => {
    const user = userEvent.setup()
    ocr({ status: 'completed', pages: [page(1, 'x', { bounding_boxes: [] })], total_pages: 1 })
    show({ role: 'admin', state: { mode: 'text', page: 1 } }, 1)
    const toggle = await screen.findByRole('switch', { name: 'Layout boxes' })
    expect(toggle).toBeDisabled()
    expect(toggle.closest('label')).toHaveAttribute(
      'title',
      'No layout boxes available — run full layout analysis to generate them',
    )
    const notice = screen.getByTestId('layout-skipped-notice')
    expect(notice).toHaveTextContent('Layout analysis was skipped')
    expect(within(notice).getByText('Run full layout analysis', { selector: 'strong' })).toBeInTheDocument()

    await user.click(within(notice).getByRole('button', { name: 'Run full layout analysis' }))
    await waitFor(() => expect(rerunOCR).toHaveBeenCalledWith('d1', 'v1', { forceEngine: 'surya', suppressErrorToast: true }))
    await waitFor(() =>
      expect(notify.success).toHaveBeenCalledWith('Running full layout analysis — boxes will appear when complete'),
    )
  })

  // QA review X Important 2: the notice told everyone to "Click Run full layout analysis". Whoever
  // cannot run it reads what happened, not what to click.
  it('offers the full layout analysis, and the sentence that names it, to a compliance officer with edit', async () => {
    ocr({ status: 'completed', pages: [page(1, 'x', { bounding_boxes: [] })], total_pages: 1 })
    show({ ...REVIEWER, state: { mode: 'text', page: 1 } }, 1)
    const notice = await screen.findByTestId('layout-skipped-notice')
    expect(within(notice).getByRole('button', { name: 'Run full layout analysis' })).toBeInTheDocument()
    expect(within(notice).getByText('Run full layout analysis', { selector: 'strong' })).toBeInTheDocument()
  })

  // R1 re-review M-2: the disabled switch's reason told everyone to "run full layout analysis".
  it.each(CANNOT_ACT)('gives the disabled layout switch a reason with no instruction, for whoever cannot run it (%s)', async (_, who) => {
    ocr({ status: 'completed', pages: [page(1, 'x', { bounding_boxes: [] })], total_pages: 1 })
    show({ ...who, state: { mode: 'text', page: 1 } }, 1)
    const toggle = await screen.findByRole('switch', { name: 'Layout boxes' })
    expect(toggle).toBeDisabled()
    expect(toggle.closest('label')).toHaveAttribute('title', 'No layout boxes are available for this document.')
    expect(toggle).toHaveAccessibleDescription('No layout boxes are available for this document.')
  })

  it.each(CANNOT_ACT)('keeps the full layout analysis, and the sentence that names it, from whoever cannot run it (%s)', async (_, who) => {
    ocr({ status: 'completed', pages: [page(1, 'x', { bounding_boxes: [] })], total_pages: 1 })
    show({ ...who, state: { mode: 'text', page: 1 } }, 1)
    const notice = await screen.findByTestId('layout-skipped-notice')
    expect(screen.queryByRole('button', { name: 'Run full layout analysis' })).toBeNull()
    expect(notice).toHaveTextContent('Layout analysis was skipped')
    expect(notice).not.toHaveTextContent(/Click|Run full layout analysis/)
  })

  it('has no layout switch for a file that is not a PDF', async () => {
    ocr({ status: 'completed', pages: [page(1, 'scanned')], total_pages: 1 })
    show({ doc: { mime_type: 'image/png', title: 'scan.png' }, state: { mode: 'text', page: 1 } }, 1)
    await screen.findByText('scanned')
    expect(screen.queryByRole('switch', { name: 'Layout boxes' })).toBeNull()
    expect(screen.queryByTestId('layout-skipped-notice')).toBeNull()
  })
})

// A-M5: the layout viewer is the page image with boxes; it has no text to mark. Find still counts and
// turns pages there, so the view says why nothing is marked.
describe('TextModeView, find over the layout boxes (A-M5)', () => {
  const NOTE = 'Matches aren\'t marked in the layout view. Turn off “Layout boxes” to see them.'

  it('says matches are not marked, while find has matches and the layout boxes are on', async () => {
    const user = userEvent.setup()
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    renderInViewer(<TextModeView pageCount={2} findMatches={[{ page: 2, start: 0, end: 5 }]} />, { state: { mode: 'text', page: 2 } })
    await screen.findByRole('article')
    expect(screen.queryByText(NOTE)).toBeNull()
    await user.click(await screen.findByRole('switch', { name: 'Layout boxes' }))
    await screen.findByTestId('stub-layout')
    expect(screen.getByText(NOTE)).toBeInTheDocument()
    // and the note goes with the boxes
    await user.click(screen.getByRole('switch', { name: 'Layout boxes' }))
    expect(await screen.findByText('Bravo')).toBeInTheDocument()
    expect(screen.queryByText(NOTE)).toBeNull()
  })

  it('says it also when the matches are on other pages: find turns the page there', async () => {
    const user = userEvent.setup()
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    renderInViewer(<TextModeView pageCount={2} findMatches={[{ page: 1, start: 0, end: 5 }]} />, { state: { mode: 'text', page: 2 } })
    await screen.findByText('Bravo text')
    await user.click(screen.getByRole('switch', { name: 'Layout boxes' }))
    await screen.findByTestId('stub-layout')
    expect(screen.getByText(NOTE)).toBeInTheDocument()
  })

  it('says nothing without matches, or with find closed', async () => {
    const user = userEvent.setup()
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    const r = renderInViewer(<TextModeView pageCount={2} findMatches={[]} />, { state: { mode: 'text', page: 2 } })
    await screen.findByText('Bravo text')
    await user.click(screen.getByRole('switch', { name: 'Layout boxes' }))
    await screen.findByTestId('stub-layout')
    expect(screen.queryByText(NOTE)).toBeNull()
    r.rerender(<TextModeView pageCount={2} />)
    expect(screen.queryByText(NOTE)).toBeNull()
  })

  it('reads in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    try {
      const user = userEvent.setup()
      ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
      renderInViewer(<TextModeView pageCount={2} findMatches={[{ page: 2, start: 0, end: 5 }]} />, { state: { mode: 'text', page: 2 }, dir: 'rtl' })
      await user.click(await screen.findByRole('switch', { name: 'مربعات التخطيط' }))
      await screen.findByTestId('stub-layout')
      expect(screen.getByText('لا تُظلَّل النتائج في عرض التخطيط. أوقف «مربعات التخطيط» لرؤيتها.')).toBeInTheDocument()
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})

describe('TextModeView, layout boxes that come and go', () => {
  it('turns the switch off when the boxes vanish, and does not turn the view back on when they return', async () => {
    const user = userEvent.setup()
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    const { client } = show()
    await screen.findByText('Bravo text')
    await user.click(screen.getByRole('switch', { name: 'Layout boxes' }))
    await screen.findByTestId('stub-layout')

    // A re-run swaps the engine and the new result has no boxes.
    ocr({ status: 'completed', pages: [page(1, 'Alpha text'), page(2, 'Bravo text')], total_pages: 2 })
    await act(() => client.invalidateQueries({ queryKey: ['ocr', 'd1', 'v1'] }))
    expect(await screen.findByText('Bravo text')).toBeInTheDocument()
    expect(screen.queryByTestId('stub-layout')).toBeNull()
    const toggle = screen.getByRole('switch', { name: 'Layout boxes' })
    expect(toggle).toBeDisabled()
    expect(toggle).not.toBeChecked()

    // The boxes come back: the choice was undone, so the text stays until it is asked for again.
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    await act(() => client.invalidateQueries({ queryKey: ['ocr', 'd1', 'v1'] }))
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Layout boxes' })).toBeEnabled())
    expect(screen.getByRole('switch', { name: 'Layout boxes' })).not.toBeChecked()
    expect(screen.queryByTestId('stub-layout')).toBeNull()
    expect(screen.getByText('Bravo text')).toBeInTheDocument()
  })

  it('gives the reason the switch is off to a screen reader, not only as a tooltip', async () => {
    ocr({ status: 'completed', pages: [page(1, 'x', { bounding_boxes: [] })], total_pages: 1 })
    // Someone who can run the full layout analysis is told about it (M-2: nobody else is).
    const first = show({ role: 'admin', state: { mode: 'text', page: 1 } }, 1)
    expect(await screen.findByRole('switch', { name: 'Layout boxes' })).toHaveAccessibleDescription(
      'No layout boxes available — run full layout analysis to generate them',
    )
    first.unmount()

    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    show()
    expect(await screen.findByRole('switch', { name: 'Layout boxes' })).toHaveAccessibleDescription(
      'Overlay layout bounding boxes on the page image',
    )
  })
})

describe('TextModeView, waiting states', () => {
  it('says OCR has not started', async () => {
    ocr({ status: 'pending' })
    show()
    expect(await screen.findByText('OCR has not started yet.')).toBeInTheDocument()
    expect(screen.getByText('OCR pending')).toBeInTheDocument()
  })

  it('says OCR is running, and since when', async () => {
    ocr({ status: 'running' })
    show({ doc: { created_at: minutesAgo(5) } })
    expect(await screen.findByText('OCR is running — text will appear here when complete.')).toBeInTheDocument()
    expect(screen.getByText('Started 5 minutes ago')).toBeInTheDocument()
    expect(screen.queryByTestId('ocr-stuck')).toBeNull()
  })

  it('says OCR looks stuck after 30 minutes, and tells a manager how to requeue it', async () => {
    ocr({ status: 'running' })
    show({ role: 'admin', doc: { created_at: minutesAgo(45) } })
    const stuck = await screen.findByTestId('ocr-stuck')
    expect(stuck).toHaveTextContent('OCR appears to be stuck')
    expect(stuck).toHaveTextContent(/OCR started .+ and hasn't reported back\./)
    // The sentence names the button by the name it has.
    expect(within(stuck).getByText('Re-run text recognition', { selector: 'strong' })).toBeInTheDocument()
    expect(within(screen.getByTestId('ocr-panel-rerun')).getByRole('button', { name: 'Re-run text recognition' })).toBeInTheDocument()
  })

  it('tells a compliance officer with edit how to requeue it too', async () => {
    ocr({ status: 'running' })
    show({ ...REVIEWER, doc: { created_at: minutesAgo(45) } })
    const stuck = await screen.findByTestId('ocr-stuck')
    expect(within(stuck).getByText('Re-run text recognition', { selector: 'strong' })).toBeInTheDocument()
    expect(within(screen.getByTestId('ocr-panel-rerun')).getByRole('button', { name: 'Re-run text recognition' })).toBeInTheDocument()
  })

  // QA review X Important 2: readers were told to use a re-run they do not have.
  it.each(CANNOT_ACT)('says OCR looks stuck, with no re-run to point at, to whoever cannot re-run (%s)', async (_, who) => {
    ocr({ status: 'running' })
    show({ ...who, doc: { ...('doc' in who ? who.doc : {}), created_at: minutesAgo(45) } })
    const stuck = await screen.findByTestId('ocr-stuck')
    expect(stuck).toHaveTextContent('OCR appears to be stuck')
    expect(stuck).toHaveTextContent(/^OCR appears to be stuckOCR started .+ and hasn't reported back\.$/)
    expect(stuck).not.toHaveTextContent(/Re-run|requeue/)
    expect(screen.queryByTestId('ocr-panel-rerun')).toBeNull()
  })

  it('shows the re-queue for a minute after a re-run, in place of the stuck notice', async () => {
    const user = userEvent.setup()
    ocr({ status: 'running' })
    show({ role: 'admin', doc: { created_at: minutesAgo(45) } })
    await screen.findByTestId('ocr-stuck')
    await user.click(within(screen.getByTestId('ocr-panel-rerun')).getByRole('button', { name: 'Re-run text recognition' }))
    const queued = await screen.findByTestId('ocr-rerun-queued')
    expect(queued).toHaveTextContent('Re-queued. Worker is processing — text will appear here when complete.')
    expect(screen.queryByTestId('ocr-stuck')).toBeNull()
  })

  it('says OCR failed, and tells a manager to try again, with no internal word for where to look', async () => {
    ocr({ status: 'failed' })
    show({ role: 'owner' })
    expect(await screen.findByText('OCR failed. Try re-running it.')).toBeInTheDocument()
    expect(screen.queryByText(/runbook/i)).toBeNull()
  })

  it('tells a compliance officer with edit to try again too', async () => {
    ocr({ status: 'failed' })
    show(REVIEWER)
    expect(await screen.findByText('OCR failed. Try re-running it.')).toBeInTheDocument()
  })

  it.each(CANNOT_ACT)('says OCR failed, without telling them to re-run it, to whoever cannot (%s)', async (_, who) => {
    ocr({ status: 'failed' })
    show(who)
    expect(await screen.findByText('OCR failed. No text was extracted.')).toBeInTheDocument()
    expect(screen.queryByText(/re-run/i)).toBeNull()
  })

  // QA 2026-11-04, finding 15: said "OCR completed but no text was extracted."
  it('says no text was extracted, and tells a manager what to do about it', async () => {
    ocr({ status: 'completed' })
    show({ role: 'admin' })
    expect(await screen.findByText('No text extracted yet. Re-run text recognition (choose Handwriting for handwritten pages).')).toBeInTheDocument()
    // The words in the sentence are the words on the controls: the button and its engine menu.
    expect(within(screen.getByTestId('ocr-panel-rerun')).getByRole('button', { name: 'Re-run text recognition' })).toBeInTheDocument()
  })

  it('says the same to a manager when there are no results at all (status unknown)', async () => {
    ocr({ status: 'unknown' })
    show({ role: 'admin' })
    expect(await screen.findByText('No text extracted yet. Re-run text recognition (choose Handwriting for handwritten pages).')).toBeInTheDocument()
    expect(screen.queryByText('No OCR results available.')).toBeNull()
  })

  it.each(['completed', 'unknown'] as const)('tells a compliance officer with edit what to do about it too (%s)', async (status) => {
    ocr({ status })
    show(REVIEWER)
    expect(await screen.findByText('No text extracted yet. Re-run text recognition (choose Handwriting for handwritten pages).')).toBeInTheDocument()
  })

  // QA review X Important 2: the reader got the instruction and no control anywhere.
  it.each([
    ['completed', ...CANNOT_ACT[0]],
    ['unknown', ...CANNOT_ACT[0]],
    ['completed', ...CANNOT_ACT[1]],
    ['unknown', ...CANNOT_ACT[2]],
  ] as const)('tells whoever cannot re-run only that no text was found (%s, %s)', async (status, _, who) => {
    ocr({ status })
    show(who)
    expect(await screen.findByText('No text was found in this document yet.')).toBeInTheDocument()
    expect(screen.queryByText(/Re-run|Handwriting/)).toBeNull()
  })

  it('gives a manager the same words once above and a short line in the review panel, not the sentence twice', async () => {
    ocr({ status: 'completed' })
    show({ role: 'owner' })
    expect(await screen.findAllByText('No text extracted yet. Re-run text recognition (choose Handwriting for handwritten pages).')).toHaveLength(1)
    const review = await screen.findByTestId('ocr-text-review')
    expect(within(review).getByText('No text extracted yet.')).toBeInTheDocument()
    expect(within(review).queryByText(/Re-run text recognition/)).toBeNull()
  })

  it('notices on its own that a running job has passed 30 minutes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    ocr({ status: 'running' })
    // 29 minutes 55 seconds: the polls carry the clock past the line, no click or remount needed.
    show({ doc: { created_at: new Date(Date.now() - (29 * 60 + 55) * 1000).toISOString() } })
    await screen.findByText(/OCR is running/)
    expect(screen.queryByTestId('ocr-stuck')).toBeNull()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11_000)
    })
    expect(await screen.findByTestId('ocr-stuck')).toBeInTheDocument()
    expect(screen.queryByText(/OCR is running/)).toBeNull()
  })

  it('says the result could not be loaded, rather than that there is none, and loads it again on request', async () => {
    const user = userEvent.setup()
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    vi.mocked(getOCR).mockRejectedValueOnce(new Error('boom'))
    show()
    expect(await screen.findByText('Could not load the OCR result.')).toBeInTheDocument()
    expect(screen.queryByText('No text extracted yet. Re-run text recognition (choose Handwriting for handwritten pages).')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Bravo text')).toBeInTheDocument()
    expect(screen.queryByText('Could not load the OCR result.')).toBeNull()
  })

  it('waits for the first answer', () => {
    vi.mocked(getOCR).mockReturnValue(new Promise(() => {}))
    show()
    expect(screen.getByText('Loading extracted text…')).toBeInTheDocument()
  })

  it('cannot read OCR for a document with no version', () => {
    show({ doc: { current_version_id: undefined } })
    expect(screen.getByText('No version available — upload a file to enable OCR.')).toBeInTheDocument()
    expect(getOCR).not.toHaveBeenCalled()
  })
})

describe('TextModeView, managers and the panels under the article', () => {
  it('offers the re-run to an owner, admin or compliance officer with edit, outside a hold, in the catalogue\'s words', async () => {
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    for (const who of [{ role: 'owner' }, { role: 'admin' }, REVIEWER]) {
      const r = show(who)
      await inArticle('Bravo text')
      const rerun = screen.getByTestId('ocr-panel-rerun')
      expect(within(rerun).getByRole('button', { name: 'Re-run text recognition' })).toBeInTheDocument()
      r.unmount()
    }
    for (const [why, who] of CANNOT_ACT) {
      const r = show(who)
      await inArticle('Bravo text')
      expect(screen.queryByTestId('ocr-panel-rerun'), why).toBeNull()
      r.unmount()
    }
  })

  it('confirms a re-run in its own words', async () => {
    const user = userEvent.setup()
    const { toast } = await import('sonner')
    const success = vi.spyOn(toast, 'success').mockReturnValue('t')
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    show({ role: 'owner' })
    await inArticle('Bravo text')
    await user.click(within(screen.getByTestId('ocr-panel-rerun')).getByRole('button', { name: 'Re-run text recognition' }))
    await waitFor(() => expect(success).toHaveBeenCalledWith('OCR re-queued'))
    success.mockRestore()
  })

  it('names the engines in its menu, and the engine in the toast, from the catalogue', async () => {
    const user = userEvent.setup()
    const { toast } = await import('sonner')
    const success = vi.spyOn(toast, 'success').mockReturnValue('t')
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    show({ role: 'owner' })
    await inArticle('Bravo text')
    await user.click(within(screen.getByTestId('ocr-panel-rerun')).getByRole('button', { name: 'Choose OCR engine' }))
    const menu = await screen.findByRole('menu')
    for (const name of [/^Auto \(default\)/, /^Printed \(force\)/, /^Handwriting \(ICR\)/]) {
      expect(within(menu).getByRole('menuitem', { name })).toBeInTheDocument()
    }
    await user.click(within(menu).getByRole('menuitem', { name: /^Handwriting/ }))
    await waitFor(() => expect(success).toHaveBeenCalledWith('OCR re-queued (engine: handwriting (ICR))'))
    expect(rerunOCR).toHaveBeenCalledWith('d1', 'v1', { forceEngine: 'handwriting' })
    success.mockRestore()
  })

  it('shows the recognition heat-map and correction to managers who have a version', async () => {
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    const first = show({ role: 'compliance_officer' })
    await inArticle('Bravo text')
    expect(screen.getByRole('heading', { level: 3, name: 'Recognition heat-map & correction' })).toBeInTheDocument()
    const review = await screen.findByTestId('ocr-text-review')
    // It can correct: the edit button is on every page. Its re-run is named from the catalogue.
    expect(await screen.findByTestId('ocr-correct-edit-2')).toBeInTheDocument()
    expect(within(review).getByRole('button', { name: 'Re-run' })).toBeInTheDocument()
    first.unmount()

    show({ role: 'member' })
    await inArticle('Bravo text')
    expect(screen.queryByRole('heading', { name: 'Recognition heat-map & correction' })).toBeNull()
    expect(screen.queryByTestId('ocr-text-review')).toBeNull()
  })

  // The server refuses correction and re-run without edit (403) and under a hold (423), so the
  // panel keeps the heat-map for its managers and drops the controls that would fail.
  it.each(MANAGER_CANNOT_ACT)('keeps the heat-map but drops correction and re-run for a manager who cannot act (%s)', async (_, who) => {
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    show(who)
    await inArticle('Bravo text')
    const review = await screen.findByTestId('ocr-text-review')
    expect(within(review).queryByRole('button', { name: 'Re-run' })).toBeNull()
    expect(screen.queryByTestId('ocr-correct-edit-2')).toBeNull()
  })

  it('turns to the page of a row in the OCR quality panel', async () => {
    const user = userEvent.setup()
    vi.mocked(getDocumentOcrQuality).mockResolvedValue({
      summary: {
        avg_score: 0.8, min_score: 0.5, max_score: 0.9, total_pages: 2, pages_needing_review: 0,
        quality_grade: 'good', auto_retried: false, version_id: 'v1', scored_at: '2026-01-05T09:00:00Z',
      },
      pages: [
        { id: 'q1', page_number: 1, overall_score: 0.9, issues: [], word_count: 2, char_count: 10, needs_review: false, reviewed: false, created_at: '' },
        { id: 'q2', page_number: 2, overall_score: 0.7, issues: [], word_count: 2, char_count: 10, needs_review: false, reviewed: false, created_at: '' },
      ],
    })
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    const { set } = show()
    await inArticle('Bravo text')
    const quality = await screen.findByText('OCR quality')
    const row = within(quality.closest('div[class*="shadow"]') as HTMLElement).getAllByRole('row')[1]
    await user.click(row)
    expect(set).toHaveBeenCalledWith({ page: 1 })
  })
})

describe('TextModeView, a stored text file', () => {
  it('says there is no version, as the OCR path does', () => {
    show({ doc: { mime_type: 'text/plain', current_version_id: undefined }, caps: typeCapsOf('text/plain') }, 1)
    expect(screen.getByText('No version available — upload a file to enable OCR.')).toBeInTheDocument()
    expect(screen.queryByTestId('stub-stored')).toBeNull()
  })

  it('shows the stored file in place of OCR', () => {
    show({ doc: { mime_type: 'text/markdown', title: 'notes.md' }, caps: typeCapsOf('text/markdown') }, 1)
    expect(screen.getByTestId('stub-stored')).toHaveTextContent('notes.md')
    expect(getOCR).not.toHaveBeenCalled()
    expect(screen.queryByTestId('ocr-panel-rerun')).toBeNull()
  })
})

describe('TextModeView, find marks', () => {
  const scrollIntoView = vi.fn()
  beforeEach(() => {
    // jsdom has no scrollIntoView.
    Element.prototype.scrollIntoView = scrollIntoView
  })
  afterEach(() => {
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
  })

  const inArticleEl = async () => within(await screen.findByRole('article'))

  it("marks the find matches in the page's text", async () => {
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    const { container } = renderInViewer(<TextModeView pageCount={2} findMatches={[{ page: 2, start: 0, end: 5 }]} />, {
      state: { mode: 'text', page: 2 },
    })
    await waitFor(() => expect(container.querySelector('mark')).not.toBeNull())
    expect(container.querySelector('mark')?.textContent).toBe('Bravo')
    expect(container.querySelector('mark')).toHaveClass('bg-chart-5/35', 'text-inherit')
    const article = await inArticleEl()
    expect(article.getByText((_, el) => el?.tagName === 'PRE' && el.textContent === 'Bravo text')).toHaveAttribute('dir', 'auto')
  })

  it("marks only the matches of the page being viewed, and none when there are none on it", async () => {
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    const { container } = renderInViewer(
      <TextModeView pageCount={2} findMatches={[{ page: 1, start: 0, end: 5 }, { page: 2, start: 6, end: 10 }]} />,
      { state: { mode: 'text', page: 2 } },
    )
    await waitFor(() => expect(container.querySelector('mark')).not.toBeNull())
    expect(Array.from(container.querySelectorAll('mark')).map((m) => m.textContent)).toEqual(['text'])

    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    const other = renderInViewer(<TextModeView pageCount={2} findMatches={[{ page: 1, start: 0, end: 5 }]} />, {
      state: { mode: 'text', page: 2 },
    })
    await other.findByText('Bravo text')
    expect(other.container.querySelector('mark')).toBeNull()
  })

  it('marks several matches, and builds the marks as elements, never from the text as HTML', async () => {
    ocr({ status: 'completed', pages: [page(1, '<b>one</b> and <b>one</b>')], total_pages: 1 })
    const { container } = renderInViewer(
      <TextModeView pageCount={1} findMatches={[{ page: 1, start: 3, end: 6 }, { page: 1, start: 16, end: 19 }]} />,
      { state: { mode: 'text', page: 1 } },
    )
    await waitFor(() => expect(container.querySelectorAll('mark')).toHaveLength(2))
    expect(container.querySelector('b')).toBeNull()
    expect(container.querySelector('article pre')?.textContent).toBe('<b>one</b> and <b>one</b>')
  })

  it('pauses the entity highlights on a page that has matches, and keeps them on one that has none', async () => {
    vi.mocked(listEntities).mockResolvedValue({
      // "Alpha text\n\nBravo text": page 2 starts at 12.
      entities: [entity({ id: 'e2', entity_value: 'Bravo', start_offset: 12, end_offset: 17 })],
      total: 1,
      limit: 1000,
      offset: 0,
    })
    ocr({ status: 'completed', pages: [page(1, 'Alpha text'), page(2, 'Bravo text')], total_pages: 2 })
    const matches = [{ page: 2, start: 6, end: 10 }]
    const { container, rerender } = renderInViewer(<TextModeView pageCount={2} findMatches={matches} />, {
      state: { mode: 'text', page: 2 },
    })
    await waitFor(() => expect(container.querySelector('mark')).not.toBeNull())
    expect(screen.queryByTestId('entity-mark-PERSON')).toBeNull()
    expect(container.querySelector('mark')?.textContent).toBe('text')

    rerender(<TextModeView pageCount={2} findMatches={[]} />)
    expect(await screen.findByTestId('entity-mark-PERSON')).toHaveTextContent('Bravo')
  })

  it('scrolls the current match into view, and draws it apart from the others', async () => {
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    const matches = [{ page: 2, start: 0, end: 5 }, { page: 2, start: 6, end: 10 }]
    const { container } = renderInViewer(<TextModeView pageCount={2} findMatches={matches} findCurrent={matches[1]} />, {
      state: { mode: 'text', page: 2 },
    })
    await waitFor(() => expect(container.querySelectorAll('mark')).toHaveLength(2))
    const [first, second] = Array.from(container.querySelectorAll('mark'))
    expect(second).toHaveAttribute('data-current', 'true')
    expect(first).not.toHaveAttribute('data-current')
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled())
    expect(scrollIntoView.mock.contexts[scrollIntoView.mock.contexts.length - 1]).toBe(second)
  })

  it('scrolls to the first match of the page when the current one is on another page, without drawing one apart', async () => {
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    const matches = [{ page: 2, start: 6, end: 10 }]
    const { container } = renderInViewer(
      <TextModeView pageCount={2} findMatches={matches} findCurrent={{ page: 1, start: 0, end: 3 }} />,
      { state: { mode: 'text', page: 2 } },
    )
    await waitFor(() => expect(container.querySelector('mark')).not.toBeNull())
    expect(container.querySelector('mark')).not.toHaveAttribute('data-current')
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled())
    expect(scrollIntoView.mock.contexts[scrollIntoView.mock.contexts.length - 1]).toBe(container.querySelector('mark'))
  })

  it('draws the current match apart only on its own page, though another page has a match at the same offsets', async () => {
    ocr({ status: 'completed', pages: [page(1, 'Alpha text'), page(2, 'Bravo text')], total_pages: 2 })
    // "Confidential" at 0-5 on both pages; the bar is on page 1's, the viewer was paged to 2 by hand.
    const matches = [{ page: 1, start: 0, end: 5 }, { page: 2, start: 0, end: 5 }]
    const { container } = renderInViewer(<TextModeView pageCount={2} findMatches={matches} findCurrent={matches[0]} />, {
      state: { mode: 'text', page: 2 },
    })
    await waitFor(() => expect(container.querySelector('mark')).not.toBeNull())
    expect(container.querySelector('mark')).not.toHaveAttribute('data-current')
    expect(container.querySelector('mark')?.className).not.toContain('ring-2')
  })

  it('scrolls to the current match again when the bar goes to it again, and not when nothing changed', async () => {
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    const match = { page: 2, start: 0, end: 5 }
    const view = (current: typeof match) => <TextModeView pageCount={2} findMatches={[match]} findCurrent={current} />
    const { container, rerender } = renderInViewer(view(match), { state: { mode: 'text', page: 2 } })
    await waitFor(() => expect(container.querySelector('mark')).not.toBeNull())
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1))

    rerender(view(match))
    await new Promise((r) => setTimeout(r, 20))
    expect(scrollIntoView).toHaveBeenCalledTimes(1)

    rerender(view({ ...match })) // the bar stepped onto the same match
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(2))
  })

  it('hands the matches of a stored text file to the view that draws it', () => {
    const matches = [{ page: 1, start: 0, end: 1 }]
    renderInViewer(<TextModeView pageCount={1} findMatches={matches} findCurrent={matches[0]} />, {
      caps: typeCapsOf('text/plain'),
      doc: { mime_type: 'text/plain' },
    })
    expect(screen.getByTestId('stub-stored')).toHaveAttribute('data-matches', '1')
    expect(screen.getByTestId('stub-stored')).toHaveAttribute('data-current', 'yes')
  })

  it('has no violations with marks in light, dark and RTL', async () => {
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    for (const mode of AXE_MODES) {
      const r = renderInViewer(
        inMode(<TextModeView pageCount={2} findMatches={[{ page: 2, start: 0, end: 5 }]} findCurrent={{ page: 2, start: 0, end: 5 }} />, mode),
        { role: 'admin', state: { mode: 'text', page: 2 }, dir: mode === 'rtl' ? 'rtl' : 'ltr' },
      )
      await waitFor(() => expect(r.container.querySelector('mark')).not.toBeNull())
      await expectNoAxeViolations(r.container)
      r.unmount()
    }
  })
})

describe('TextModeView, Arabic', () => {
  beforeEach(async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
  })
  afterEach(async () => {
    await i18n.changeLanguage('en')
  })

  it('reads in Arabic, down to the re-run button and its toast', async () => {
    const user = userEvent.setup()
    const { toast } = await import('sonner')
    const success = vi.spyOn(toast, 'success').mockReturnValue('t')
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2, avg_confidence: 0.945 })
    show({ role: 'owner', dir: 'rtl' })
    expect(await inArticle('Bravo text')).toHaveAttribute('dir', 'auto')
    expect(screen.getByRole('heading', { level: 2, name: 'النص المستخرج' })).toBeInTheDocument()
    expect(screen.getByText('الصفحة 2 من 2')).toBeInTheDocument()
    expect(screen.getByText('اكتمل التعرّف الضوئي')).toBeInTheDocument()
    expect(screen.getByText('صفحتان')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'نسخ النص' })).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'إبراز الكيانات' })).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'مربعات التخطيط' })).toBeInTheDocument()
    await user.click(within(screen.getByTestId('ocr-panel-rerun')).getByRole('button', { name: 'إعادة التعرّف الضوئي' }))
    await waitFor(() => expect(success).toHaveBeenCalledWith('أُعيد إدراج التعرّف الضوئي في قائمة الانتظار'))
    success.mockRestore()
  })
})

describe('TextModeView, Arabic empty and failed states', () => {
  beforeEach(async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
  })
  afterEach(async () => {
    await i18n.changeLanguage('en')
  })

  it('says no text was extracted, and tells a manager what to do, in Arabic', async () => {
    ocr({ status: 'completed' })
    show({ role: 'admin', dir: 'rtl' })
    expect(await screen.findByText(arDocuments.viewer.ocr.empty)).toBeInTheDocument()
    expect(arDocuments.viewer.ocr.unknown).toBe(arDocuments.viewer.ocr.empty)
    // The engine is named as the (translated) menu names it, not by its English name.
    expect(arDocuments.viewer.ocr.empty).not.toContain('Handwriting')
    expect(arDocuments.viewer.ocr.empty).toContain(arDocuments.viewer.ocr.engine.handwriting.replace(/\s*\(ICR\)$/, ''))
  })

  it('tells whoever cannot re-run, in Arabic, only that no text was found', async () => {
    ocr({ status: 'completed' })
    show({ ...NO_EDIT, dir: 'rtl' })
    expect(await screen.findByText(arDocuments.viewer.ocr.empty_readonly)).toBeInTheDocument()
    expect(screen.queryByText(arDocuments.viewer.ocr.empty)).toBeNull()
  })

  it('says the recognition failed without sending anyone to a runbook', async () => {
    ocr({ status: 'failed' })
    show({ role: 'admin', dir: 'rtl' })
    expect(await screen.findByText(arDocuments.viewer.ocr.failed)).toBeInTheDocument()
    expect(arDocuments.viewer.ocr.failed).not.toContain('دليل التشغيل')
    expect(arDocuments.viewer.ocr.toast_failed).not.toContain('دليل التشغيل')
  })

  it('says to whoever cannot re-run, in Arabic, that the recognition failed, with no instruction', async () => {
    ocr({ status: 'failed' })
    show({ ...ON_HOLD, dir: 'rtl' })
    expect(await screen.findByText(arDocuments.viewer.ocr.failed_readonly)).toBeInTheDocument()
  })

  it("names the review panel's re-run in Arabic", async () => {
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    show({ role: 'owner', dir: 'rtl' })
    await inArticle('Bravo text')
    const review = await screen.findByTestId('ocr-text-review')
    expect(within(review).getByRole('button', { name: arDocuments.viewer.ocr.rerun_short })).toBeInTheDocument()
  })

  it('names the engines in Arabic', async () => {
    const user = userEvent.setup()
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2 })
    show({ role: 'owner', dir: 'rtl' })
    await inArticle('Bravo text')
    const engine = within(screen.getByTestId('ocr-panel-rerun')).getByRole('button', { name: arDocuments.viewer.ocr.engine.choose })
    await user.click(engine)
    const menu = await screen.findByRole('menu')
    for (const key of ['auto', 'printed', 'handwriting'] as const) {
      expect(within(menu).getByText(arDocuments.viewer.ocr.engine[key])).toBeInTheDocument()
      expect(within(menu).getByText(arDocuments.viewer.ocr.engine[`${key}_desc`])).toBeInTheDocument()
    }
  })
})

describe('TextModeView, Arabic failure', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en')
  })

  it('says in Arabic that the result could not be loaded, with the shared retry', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    vi.mocked(getOCR).mockRejectedValue(new Error('boom'))
    show({ dir: 'rtl' })
    expect(await screen.findByText('تعذّر تحميل نتيجة التعرّف الضوئي.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'إعادة المحاولة' })).toBeInTheDocument()
  })
})

describe('TextModeView, accessibility', () => {
  function inViewer(ui: ReactElement, mode: (typeof AXE_MODES)[number], opts: RenderInViewerOptions) {
    return renderInViewer(inMode(ui, mode), opts)
  }

  it('has no violations in light, dark and RTL', async () => {
    ocr({ status: 'completed', pages: COMPLETED(), total_pages: 2, avg_confidence: 0.9 })
    for (const mode of AXE_MODES) {
      const r = inViewer(<TextModeView pageCount={2} />, mode, { role: 'admin', state: { mode: 'text', page: 2 }, dir: mode === 'rtl' ? 'rtl' : 'ltr' })
      await inArticle('Bravo text')
      await expectNoAxeViolations(r.container)
      r.unmount()
    }
  })

  it('has no violations while OCR is running, and for a stored text file', async () => {
    ocr({ status: 'running' })
    const waiting = renderInViewer(<TextModeView pageCount={2} />, { state: { mode: 'text', page: 2 }, doc: { created_at: minutesAgo(5) } })
    await screen.findByText(/OCR is running/)
    await expectNoAxeViolations(waiting.container)
    waiting.unmount()

    const stored = renderInViewer(<TextModeView pageCount={1} />, { caps: typeCapsOf('text/plain'), doc: { mime_type: 'text/plain' } })
    await expectNoAxeViolations(stored.container)
  })
})

