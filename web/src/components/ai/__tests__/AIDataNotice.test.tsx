// QA wave 3 (hand-back decision 2): before a user starts Ask, document Q&A, Translate or Summarise,
// one quiet line says where the text goes — the provider and model from the tenant's config, or
// that it stays on this server (air-gapped or a local model).
import { act, screen } from '@testing-library/react'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/ai-disclosure', () => ({ getAIDisclosure: vi.fn() }))

import { getAIDisclosure, type AIDisclosure } from '@/api/ai-disclosure'
import { AIDataNotice } from '@/components/ai/AIDataNotice'
import { renderWithProviders } from '@/test/renderWithProviders'
import arCommon from '../../../../public/locales/ar/common.json'

const OPENAI: AIDisclosure = {
  air_gapped: false,
  automatic_llm_allowed: true,
  default: { provider: 'openai', model: 'openai/gpt-4o', external: true },
  translation: { enabled: true, provider: 'openai', model: 'openai/gpt-4o', external: true },
  ner_llm: { enabled: false, provider: 'anthropic', model: 'claude-haiku-4-5', external: true },
}

const notice = () => screen.findByTestId('ai-data-notice')

beforeEach(() => {
  vi.mocked(getAIDisclosure).mockReset()
  vi.mocked(getAIDisclosure).mockResolvedValue(OPENAI)
})

afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('en') })
})

describe('<AIDataNotice>', () => {
  it('names the provider and model Ask sends to', async () => {
    renderWithProviders(<AIDataNotice feature="ask" />)
    expect(await notice()).toHaveTextContent(
      'Your question, matching excerpts and document titles are sent to OpenAI (gpt-4o) to answer.')
  })

  it('says what document Q&A, Translate and Summarise send', async () => {
    const { unmount } = renderWithProviders(<AIDataNotice feature="qa" />)
    expect(await notice()).toHaveTextContent(
      'Your question and excerpts from this document are sent to OpenAI (gpt-4o) to answer.')
    unmount()
    const t = renderWithProviders(<AIDataNotice feature="translate" />)
    expect(await notice()).toHaveTextContent(
      "The document's full text is sent to OpenAI (gpt-4o) to translate.")
    t.unmount()
    renderWithProviders(<AIDataNotice feature="summarize" />)
    expect(await notice()).toHaveTextContent("The document's text is sent to OpenAI (gpt-4o) to summarise.")
  })

  it('names the translation model when translation routes elsewhere', async () => {
    vi.mocked(getAIDisclosure).mockResolvedValue({
      ...OPENAI,
      translation: { enabled: true, provider: 'anthropic', model: 'anthropic/claude-sonnet-4-6', external: true },
    })
    renderWithProviders(<AIDataNotice feature="translate" />)
    expect(await notice()).toHaveTextContent('sent to Anthropic (claude-sonnet-4-6) to translate')
  })

  it('says the text stays on this server when air-gapped', async () => {
    vi.mocked(getAIDisclosure).mockResolvedValue({ ...OPENAI, air_gapped: true })
    renderWithProviders(<AIDataNotice feature="ask" />)
    expect(await notice()).toHaveTextContent('Document text stays on this server.')
    expect(screen.getByTestId('ai-data-notice')).not.toHaveTextContent('OpenAI')
  })

  it('says the text stays on this server on a local model', async () => {
    vi.mocked(getAIDisclosure).mockResolvedValue({
      ...OPENAI,
      default: { provider: 'vllm_local', model: 'vllm/llama-3.1', external: false },
    })
    renderWithProviders(<AIDataNotice feature="qa" />)
    expect(await notice()).toHaveTextContent('Document text stays on this server.')
  })

  it('names an unknown provider plainly', async () => {
    vi.mocked(getAIDisclosure).mockResolvedValue({
      ...OPENAI,
      default: { provider: 'custom', model: 'acme-llm', external: true },
    })
    renderWithProviders(<AIDataNotice feature="ask" />)
    expect(await notice()).toHaveTextContent('are sent to an external AI service (acme-llm) to answer.')
  })

  it('still warns when the settings cannot be read', async () => {
    vi.mocked(getAIDisclosure).mockRejectedValue(new Error('boom'))
    renderWithProviders(<AIDataNotice feature="ask" />)
    expect(await notice()).toHaveTextContent(
      'Document text may be sent to the AI provider your administrator set up.')
  })

  it('reads in Arabic with the provider kept left-to-right', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    renderWithProviders(<AIDataNotice feature="ask" />)
    const el = await notice()
    expect(el).not.toHaveTextContent('Your question')
    const name = el.querySelector('bdi')
    expect(name).toHaveTextContent('OpenAI (gpt-4o)')
    expect(name).toHaveAttribute('dir', 'ltr')
  })
})
