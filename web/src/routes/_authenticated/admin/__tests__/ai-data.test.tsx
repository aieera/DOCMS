// QA wave 3 (hand-back decision 2) — Admin -> AI & Models -> Provider & keys says which features send
// what where, and carries two switches: "Automatic AI may send document text to the provider"
// (tenant_llm_config.automatic_llm_allowed) and Translation (translation_config.enabled).
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/api/llm-config', () => ({
  getTenantLLMConfig: vi.fn(),
  updateTenantLLMConfig: vi.fn(),
  testLLMCompletion: vi.fn(),
  getTranslationConfig: vi.fn(),
  updateTranslationConfig: vi.fn(),
}))
vi.mock('@/api/llm-usage', () => ({
  getLLMUsage: vi.fn(async () => ({ totals: { calls: 0, input_tokens: 0, output_tokens: 0, cost_usd: 0 } })),
}))
vi.mock('@/api/ai-disclosure', () => ({ getAIDisclosure: vi.fn() }))

import { getAIDisclosure, type AIDisclosure } from '@/api/ai-disclosure'
import {
  getTenantLLMConfig,
  getTranslationConfig,
  updateTenantLLMConfig,
  updateTranslationConfig,
  type TenantLLMConfig,
} from '@/api/llm-config'
import { TenantAIPage } from '@/routes/_authenticated/admin/tenant/ai'
import { renderWithProviders } from '@/test/renderWithProviders'

const CONFIG: TenantLLMConfig = {
  provider: 'openai',
  model: 'openai/gpt-4o',
  fallback_model: '',
  base_url: null,
  rate_limit_rpm: 60,
  daily_budget_usd: 0,
  air_gapped: false,
  automatic_llm_allowed: true,
  key_set: true,
  key_set_at: '2026-11-01T00:00:00Z',
  updated_at: null,
}

const DISCLOSURE: AIDisclosure = {
  air_gapped: false,
  automatic_llm_allowed: true,
  default: { provider: 'openai', model: 'openai/gpt-4o', external: true },
  translation: { enabled: true, provider: 'openai', model: 'openai/gpt-4o', external: true },
  ner_llm: { enabled: false, provider: 'anthropic', model: 'claude-haiku-4-5', external: true },
}

beforeEach(() => {
  vi.mocked(getTenantLLMConfig).mockResolvedValue(CONFIG)
  vi.mocked(getTranslationConfig).mockResolvedValue({ enabled: true })
  vi.mocked(getAIDisclosure).mockResolvedValue(DISCLOSURE)
  vi.mocked(updateTenantLLMConfig).mockReset()
  vi.mocked(updateTenantLLMConfig).mockImplementation(async (patch) => ({ ...CONFIG, ...patch }) as TenantLLMConfig)
  vi.mocked(updateTranslationConfig).mockReset()
  vi.mocked(updateTranslationConfig).mockImplementation(async (patch) => patch)
})

const summary = () => screen.findByTestId('ai-data-summary')
const dest = (key: string) => screen.getByTestId(`ai-dest-${key}`)

describe('AI settings: where document text goes', () => {
  it('lists what each feature sends and where', async () => {
    renderWithProviders(<TenantAIPage />)
    const box = await summary()
    for (const name of ['Classification', 'Field extraction', 'Entity detection (LLM tier)',
      'Ask', 'Document Q&A', 'Translate', 'Summarise']) {
      expect(within(box).getByText(name)).toBeInTheDocument()
    }
    expect(within(box).getByText('The first 2,000 characters, when the local result is below 80% confidence.'))
      .toBeInTheDocument()
    expect(within(box).getByText("The document's full text, up to 100,000 characters.")).toBeInTheDocument()
    expect(within(box).getByText(/Text recognition \(OCR\), search embeddings/)).toBeInTheDocument()
    expect(await screen.findByText('OpenAI (gpt-4o)', { selector: '[data-testid="ai-dest-classify"] bdi' }))
      .toBeInTheDocument()
    expect(dest('ask')).toHaveTextContent('OpenAI (gpt-4o)')
    // The NER tier is off; when on it would use its own model (Anthropic here).
    expect(dest('ner')).toHaveTextContent('Off')
  })

  it('names the NER tier model when the tier is on', async () => {
    vi.mocked(getAIDisclosure).mockResolvedValue({
      ...DISCLOSURE, ner_llm: { ...DISCLOSURE.ner_llm, enabled: true },
    })
    renderWithProviders(<TenantAIPage />)
    await summary()
    expect(await screen.findByText('Anthropic (claude-haiku-4-5)')).toBeInTheDocument()
  })

  it('says nothing leaves the server when air-gapped', async () => {
    vi.mocked(getTenantLLMConfig).mockResolvedValue({ ...CONFIG, air_gapped: true })
    vi.mocked(getAIDisclosure).mockResolvedValue({ ...DISCLOSURE, air_gapped: true })
    renderWithProviders(<TenantAIPage />)
    await summary()
    await screen.findAllByText('This server')
    expect(dest('classify')).toHaveTextContent('This server')
    expect(dest('ask')).toHaveTextContent('This server')
  })

  it('turns automatic sending off and saves it', async () => {
    const user = userEvent.setup()
    renderWithProviders(<TenantAIPage />)
    await summary()
    const sw = screen.getByRole('switch', { name: 'Automatic AI may send document text to the provider' })
    expect(sw).toBeChecked()
    await user.click(sw)
    expect(sw).not.toBeChecked()
    expect(dest('classify')).toHaveTextContent('Not sent (switch off)')
    expect(dest('ask')).toHaveTextContent('OpenAI (gpt-4o)')       // Ask is not affected
    await user.click(screen.getByTestId('llm-save'))
    expect(updateTenantLLMConfig).toHaveBeenCalledWith(expect.objectContaining({ automatic_llm_allowed: false }))
    expect(updateTranslationConfig).not.toHaveBeenCalled()          // unchanged, not sent
  })

  it('turns translation off and saves it', async () => {
    const user = userEvent.setup()
    renderWithProviders(<TenantAIPage />)
    await summary()
    const sw = await screen.findByRole('switch', { name: 'Translation' })
    expect(sw).toBeChecked()
    await user.click(sw)
    expect(dest('translate')).toHaveTextContent('Off')
    await user.click(screen.getByTestId('llm-save'))
    expect(updateTranslationConfig).toHaveBeenCalledWith({ enabled: false })
  })
})
