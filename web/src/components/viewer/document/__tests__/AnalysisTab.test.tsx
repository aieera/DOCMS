// The Analysis tab (Task 11): the language and the translations, the question box and the matched
// clauses. The question box is a stand-in that exposes what the tab hands it (`onJumpToCitation`);
// the translation panel is the real one over a mocked API, with the translation viewer's original
// pane stubbed (it reaches pdf.js, which jsdom cannot import).
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Citation } from '@/api/doc-qa'

vi.mock('@/api/translation', () => ({
  getDocumentLanguage: vi.fn(),
  getTranslationText: vi.fn(),
  listTranslations: vi.fn(),
  requestTranslation: vi.fn(),
}))
vi.mock('@/api/clauses', () => ({ getDocumentClauseMatches: vi.fn() }))
vi.mock('../PreviewPane', () => ({
  PreviewPane: (p: { versionId: string }) => <div data-testid="stub-preview" data-version-id={p.versionId} />,
}))
vi.mock('@/components/intelligence/DocQAChat', () => ({
  DocQAChat: (p: { documentId: string; onJumpToCitation?: (c: Citation) => void }) => (
    <div data-testid="stub-qa" data-document-id={p.documentId}>
      <button type="button" onClick={() => p.onJumpToCitation?.({ page: 4 } as Citation)}>
        stub-citation-p4
      </button>
      <button type="button" onClick={() => p.onJumpToCitation?.({} as Citation)}>
        stub-citation-nopage
      </button>
    </div>
  ),
}))

import { getDocumentClauseMatches } from '@/api/clauses'
import { getDocumentLanguage, getTranslationText, listTranslations, requestTranslation, type Translation } from '@/api/translation'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../../public/locales/ar/common.json'
import arDocuments from '../../../../../public/locales/ar/documents.json'
import { AnalysisTab } from '../tabs/AnalysisTab'
import { renderInViewer, type RenderInViewerOptions } from './viewerTestUtils'

const renderTab = (opts: RenderInViewerOptions = {}) => renderInViewer(<AnalysisTab />, opts)

beforeEach(() => {
  vi.mocked(getDocumentLanguage).mockReset()
  vi.mocked(getDocumentLanguage).mockResolvedValue({ detected_language: 'fr', confidence: 0.9 })
  vi.mocked(listTranslations).mockReset()
  vi.mocked(listTranslations).mockResolvedValue([])
  vi.mocked(getTranslationText).mockReset()
  vi.mocked(getTranslationText).mockResolvedValue({
    status: 'completed',
    source_language: 'fr',
    target_language: 'ar',
    translated_text: 'نص',
    model_used: 'm',
    word_count: 1,
    error_message: '',
  })
  vi.mocked(getDocumentClauseMatches).mockReset()
  vi.mocked(getDocumentClauseMatches).mockResolvedValue([])
})

afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('<AnalysisTab> language and translation', () => {
  it('names the detected language and how sure the detection is', async () => {
    renderTab()
    expect(await screen.findByText('French')).toBeInTheDocument()
    expect(screen.getByText('90% confident')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Language & translation' })).toBeInTheDocument()
  })

  it('says "Detection pending" until a language is detected', async () => {
    vi.mocked(getDocumentLanguage).mockResolvedValue({} as never)
    renderTab()
    expect(await screen.findByText('Detection pending')).toBeInTheDocument()
  })

  it('keeps Translate off until a new language is picked', async () => {
    renderTab()
    await screen.findByText('French')
    expect(screen.getByRole('button', { name: 'Translate' })).toBeDisabled()
  })

  it('lists the translations of the version being shown, opens one beside that version, and translates it', async () => {
    const tr = (over: Partial<Translation>): Translation => ({
      id: 't1',
      version_id: 'v9',
      source_language: 'fr',
      target_language: 'ar',
      status: 'completed',
      model_used: 'm',
      word_count: 10,
      tokens_used: 1,
      error_message: '',
      created_at: '2026-01-05T09:00:00Z',
      completed_at: '2026-01-05T09:00:30Z',
      ...over,
    })
    vi.mocked(listTranslations).mockResolvedValue([
      tr({ id: 't9', version_id: 'v9', target_language: 'ar' }),
      tr({ id: 't1', version_id: 'v1', target_language: 'es' }),
    ])
    vi.mocked(requestTranslation).mockResolvedValue({ translation_id: 't2', status: 'pending', target_language: 'de', deduplicated: false })
    const user = userEvent.setup()
    renderTab({ doc: { current_version_id: 'v9' } })

    // Only the row of version v9 (the version of an older upload is not offered as this one's).
    const list = await screen.findByTestId('translation-list')
    expect(await within(list).findByText('Arabic')).toBeInTheDocument()
    expect(within(list).queryByText('Spanish')).not.toBeInTheDocument()
    expect(listTranslations).toHaveBeenCalledWith('d1')

    await user.click(within(list).getByRole('button', { name: 'Open' }))
    expect(await screen.findByTestId('stub-preview')).toHaveAttribute('data-version-id', 'v9')
    await user.click(screen.getByTestId('translation-viewer-close'))

    await user.click(screen.getByRole('combobox'))
    await user.click(await screen.findByRole('option', { name: 'German' }))
    await user.click(screen.getByRole('button', { name: 'Translate' }))
    expect(requestTranslation).toHaveBeenCalledWith(
      { document_id: 'd1', version_id: 'v9', target_language: 'de' },
      { suppressErrorToast: true },
    )
  })

  it('has nothing to detect or translate for a document with no file, and says so', () => {
    renderTab({ doc: { current_version_id: undefined } })
    expect(screen.getByText('Upload a file to detect its language and translate it.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Translate' })).not.toBeInTheDocument()
    expect(getDocumentLanguage).not.toHaveBeenCalled()
  })
})

describe('<AnalysisTab> ask about this document', () => {
  it('hands the question box the document', () => {
    renderTab()
    expect(screen.getByTestId('stub-qa')).toHaveAttribute('data-document-id', 'd1')
  })

  it('turns to the cited page in Preview when a citation is clicked', async () => {
    const user = userEvent.setup()
    const { set, requestMode } = renderTab()
    await user.click(screen.getByRole('button', { name: 'stub-citation-p4' }))
    expect(set).toHaveBeenCalledWith({ page: 4, mode: 'preview' })
    expect(requestMode).not.toHaveBeenCalled()
  })

  it('goes to page 1 for a citation with no page', async () => {
    const user = userEvent.setup()
    const { set } = renderTab({ state: { mode: 'text' } })
    await user.click(screen.getByRole('button', { name: 'stub-citation-nopage' }))
    expect(set).toHaveBeenCalledWith({ page: 1, mode: 'preview' })
  })

  it('leaves redaction through the mode guard, so drawn regions are not dropped silently (PF-10)', async () => {
    const user = userEvent.setup()
    const { set, requestMode } = renderTab({ state: { mode: 'redact' } })
    await user.click(screen.getByRole('button', { name: 'stub-citation-p4' }))
    expect(set).toHaveBeenCalledWith({ page: 4 })
    expect(requestMode).toHaveBeenCalledWith('preview')
  })
})

describe('<AnalysisTab> matched clauses', () => {
  it('shows the clauses found in the document', async () => {
    vi.mocked(getDocumentClauseMatches).mockResolvedValue([
      {
        clause_id: 'c1',
        clause_name: 'Confidentiality',
        chunk_index: 0,
        similarity: 0.91,
        approved: true,
        jurisdiction: 'UK',
        matched_text: 'The parties shall keep…',
      },
    ] as never)
    renderTab()
    expect(await screen.findByTestId('matched-clauses-panel')).toHaveTextContent('Confidentiality')
  })

  it('leaves no gap behind when the document matches no clause', async () => {
    renderTab()
    await waitFor(() => expect(getDocumentClauseMatches).toHaveBeenCalled())
    expect(screen.queryByTestId('matched-clauses-panel')).not.toBeInTheDocument()
    expect(screen.getByTestId('analysis-clauses')).toBeEmptyDOMElement()
  })

  it('draws the line between "Ask" and the clauses as the clauses\' own, so none trails when there are none', () => {
    renderTab()
    // jsdom computes no styles: this pins which element owns the separator (the wrapper hides when empty).
    expect(screen.getByTestId('analysis-ask')).toHaveClass('border-b-0')
    expect(screen.getByTestId('analysis-clauses')).toHaveClass('border-t', 'empty:hidden')
  })
})

describe('<AnalysisTab> in Arabic', () => {
  it('speaks Arabic and names the detected language in Arabic', async () => {
    await i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    renderTab({ dir: 'rtl' })

    expect(screen.getByRole('heading', { level: 2, name: 'اللغة والترجمة' })).toBeInTheDocument()
    expect(await screen.findByText(new Intl.DisplayNames(['ar'], { type: 'language' }).of('fr') as string)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'ترجمة' })).toBeDisabled()
    expect(screen.queryByText('French')).not.toBeInTheDocument()
  })
})

describe('<AnalysisTab> accessibility', () => {
  it('has no axe violations in light, dark and RTL', async () => {
    await i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    for (const mode of AXE_MODES) {
      if (mode === 'rtl') await i18n.changeLanguage('ar')
      const r = renderInViewer(inMode(<AnalysisTab />, mode), { dir: mode === 'rtl' ? 'rtl' : 'ltr' })
      await waitFor(() => expect(getDocumentLanguage).toHaveBeenCalled())
      await screen.findByTestId('translation-panel')
      await expectNoAxeViolations(r.container)
      r.unmount()
      await i18n.changeLanguage('en')
    }
  })
})
