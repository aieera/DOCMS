import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import { TranslationPanel } from '@/components/intelligence/TranslationPanel'
import {
  getDocumentLanguage,
  getTranslationText,
  listTranslations,
  requestTranslation,
  type Translation,
} from '@/api/translation'
import { getAIDisclosure, type AIDisclosure } from '@/api/ai-disclosure'
import { renderWithProviders } from '@/test/renderWithProviders'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'
import arDocuments from '../../../../public/locales/ar/documents.json'

vi.mock('@/api/translation', () => ({
  getDocumentLanguage: vi.fn(),
  getTranslationText: vi.fn(),
  listTranslations: vi.fn(),
  requestTranslation: vi.fn(),
}))

vi.mock('@/api/ai-disclosure', () => ({ getAIDisclosure: vi.fn() }))

vi.mock('@/components/viewer/document/PreviewPane', () => ({
  PreviewPane: () => <div data-testid="stub-preview" />,
}))

const translation = (over: Partial<Translation> = {}): Translation => ({
  id: 'tr-1',
  version_id: 'ver-1',
  source_language: 'en',
  target_language: 'ar',
  status: 'completed',
  model_used: 'openai/gpt-4o-mini',
  word_count: 127,
  tokens_used: 900,
  error_message: '',
  created_at: '2026-08-01T10:00:00Z',
  completed_at: '2026-08-01T10:00:30Z',
  ...over,
})

function renderPanel() {
  return renderWithProviders(
    <TranslationPanel
      documentId="doc-1"
      versionId="ver-1"
      mimeType="application/pdf"
      title="invoice-2026-03.pdf"
    />,
  )
}

const DISCLOSURE: AIDisclosure = {
  air_gapped: false,
  automatic_llm_allowed: true,
  default: { provider: 'openai', model: 'openai/gpt-4o', external: true },
  translation: { enabled: true, provider: 'openai', model: 'openai/gpt-4o', external: true },
  ner_llm: { enabled: false, provider: 'anthropic', model: 'claude-haiku-4-5', external: true },
}

beforeEach(() => {
  vi.mocked(getAIDisclosure).mockResolvedValue(DISCLOSURE)
  vi.mocked(getDocumentLanguage).mockResolvedValue({ detected_language: 'en', confidence: 0.98 })
  vi.mocked(listTranslations).mockResolvedValue([translation()])
  vi.mocked(getTranslationText).mockResolvedValue({
    status: 'completed',
    source_language: 'en',
    target_language: 'ar',
    translated_text: 'الدفع عبر الإنترنت',
    model_used: 'openai/gpt-4o-mini',
    word_count: 127,
    error_message: '',
  })
  vi.mocked(requestTranslation).mockResolvedValue({
    translation_id: 'tr-2',
    status: 'pending',
    target_language: 'fr',
    deduplicated: false,
  })
})

describe('<TranslationPanel>', () => {
  it('shows the detected language with its confidence', async () => {
    renderPanel()
    expect(await screen.findByText('English')).toBeInTheDocument()
    expect(screen.getByText('98% confident')).toBeInTheDocument()
  })

  it('lists completed translations as "{language} · {status}" rows with word count and an Open action', async () => {
    renderPanel()
    expect(await screen.findByText('Arabic')).toBeInTheDocument()
    expect(screen.getByText('Completed')).toBeInTheDocument()
    expect(screen.getByRole('listitem')).toHaveTextContent('Arabic · Completed')
    expect(screen.getByText('127 words')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open' })).toBeInTheDocument()
  })

  it('counts a single word in the singular', async () => {
    vi.mocked(listTranslations).mockResolvedValue([translation({ word_count: 1 })])
    renderPanel()
    expect(await screen.findByText('1 word')).toBeInTheDocument()
  })

  it('shows a translation that is still running without an Open action', async () => {
    vi.mocked(listTranslations).mockResolvedValue([translation({ status: 'processing', completed_at: null })])
    renderPanel()
    expect(await screen.findByText('Processing…')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open' })).not.toBeInTheDocument()
  })

  it('opens the side-by-side viewer from a row', async () => {
    const user = userEvent.setup()
    renderPanel()
    await user.click(await screen.findByRole('button', { name: 'Open' }))
    expect(await screen.findByTestId('translation-viewer')).toBeInTheDocument()
    expect(screen.getByTestId('stub-preview')).toBeInTheDocument()
  })

  it('offers Retry instead of View when a translation failed', async () => {
    vi.mocked(listTranslations).mockResolvedValue([
      translation({ status: 'failed', error_message: 'model quota exceeded' }),
    ])
    const user = userEvent.setup()
    renderPanel()
    expect(await screen.findByText('model quota exceeded')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Retry/ }))
    expect(requestTranslation).toHaveBeenCalledWith(
      { document_id: 'doc-1', version_id: 'ver-1', target_language: 'ar' },
      { suppressErrorToast: true },
    )
  })

  it('keeps Translate off until a language is picked', async () => {
    renderPanel()
    await screen.findByText('English')
    expect(screen.getByRole('combobox', { name: 'Translate to' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Translate' })).toBeDisabled()
  })

  it('names a coin-flip detection for what it is', async () => {
    vi.mocked(getDocumentLanguage).mockResolvedValue({ detected_language: 'et', confidence: 0.5 })
    renderPanel()
    expect(await screen.findByText('uncertain — 50% confidence')).toBeInTheDocument()
  })

  it('requests a new translation for the picked language', async () => {
    const user = userEvent.setup()
    renderPanel()
    await user.click(await screen.findByRole('combobox'))
    await user.click(await screen.findByRole('option', { name: 'French' }))
    expect(screen.getByRole('button', { name: 'Translate' })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: 'Translate' }))
    expect(requestTranslation).toHaveBeenCalledWith(
      { document_id: 'doc-1', version_id: 'ver-1', target_language: 'fr' },
      { suppressErrorToast: true },
    )
  })

  it('excludes the detected language and already-translated ones from the picker', async () => {
    const user = userEvent.setup()
    renderPanel()
    await user.click(await screen.findByRole('combobox'))
    // 'en' is the detected language, 'ar' already has a translation.
    expect(screen.queryByRole('option', { name: 'English' })).not.toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Arabic' })).not.toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'German' })).toBeInTheDocument()
  })

  it('ignores translations belonging to another version', async () => {
    vi.mocked(listTranslations).mockResolvedValue([
      translation({ id: 'tr-old', version_id: 'ver-0', target_language: 'fr' }),
    ])
    renderPanel()
    expect(await screen.findByText('No translations yet.')).toBeInTheDocument()
  })

  it('says where the text goes before a translation is asked for', async () => {
    renderPanel()
    expect(await screen.findByTestId('ai-data-notice')).toHaveTextContent(
      "The document's full text is sent to OpenAI (gpt-4o) to translate.")
  })

  it('turns Translate off, and says so, when the organisation turned translation off', async () => {
    vi.mocked(getAIDisclosure).mockResolvedValue({
      ...DISCLOSURE, translation: { ...DISCLOSURE.translation, enabled: false },
    })
    renderPanel()
    expect(await screen.findByText('Translation is turned off for your organisation.')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Translate to' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Translate' })).toBeDisabled()
    expect(screen.queryByTestId('ai-data-notice')).not.toBeInTheDocument()
    // Existing translations stay readable.
    expect(screen.getByRole('button', { name: 'Open' })).toBeInTheDocument()
  })

  it('has nothing left to offer once every language is translated', async () => {
    vi.mocked(listTranslations).mockResolvedValue(
      ['ar', 'fr', 'es', 'de', 'zh', 'ja', 'ko', 'hi', 'pt'].map((l) => translation({ id: `tr-${l}`, target_language: l })),
    )
    renderPanel()
    await screen.findAllByRole('button', { name: 'Open' })
    expect(screen.getByRole('combobox')).toBeDisabled()
    expect(screen.getByText('All languages translated')).toBeInTheDocument()
  })
})

describe('<TranslationPanel> in Arabic', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en')
  })

  it('speaks Arabic: the words, the language names and the pending chip', async () => {
    await i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    vi.mocked(getDocumentLanguage).mockResolvedValue({ detected_language: null } as never)
    renderPanel()

    const list = await screen.findByTestId('translation-list')
    expect(within(list).getByText('الاكتشاف قيد الانتظار')).toBeInTheDocument()
    expect(await within(list).findByText('مكتملة')).toBeInTheDocument()
    // The language name comes from Intl in the UI language, not from the English label table.
    const arabicName = new Intl.DisplayNames(['ar'], { type: 'language' }).of('ar') as string
    expect(within(list).getByText(arabicName)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'ترجمة' })).toBeDisabled()
    expect(screen.queryByText('Translate')).not.toBeInTheDocument()
  })
})

describe('<TranslationPanel> accessibility', () => {
  it('has no axe violations in light, dark and RTL', async () => {
    await i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    for (const mode of AXE_MODES) {
      if (mode === 'rtl') await i18n.changeLanguage('ar')
      const r = renderWithProviders(
        inMode(<TranslationPanel documentId="doc-1" versionId="ver-1" mimeType="application/pdf" title="invoice.pdf" />, mode),
      )
      await screen.findByTestId('translation-list')
      await screen.findByRole('button', { name: mode === 'rtl' ? 'فتح' : 'Open' })
      await expectNoAxeViolations(r.container)
      r.unmount()
      await i18n.changeLanguage('en')
    }
  })
})
