import { api } from './client'

/** One feature's route, resolved by the intelligence service the way its gateway will call it. */
export interface AIRoute {
  /** Provider bucket: openai | anthropic | gemini | bedrock | vllm_local | custom. */
  provider: string
  /** litellm model id, e.g. "openai/gpt-4o". */
  model: string
  /** True when the provider is outside this server (everything but vllm_local). */
  external: boolean
}

/**
 * Where each AI feature sends document text (QA wave 3, hand-back decision 2). Readable by every
 * signed-in user: provider, model, whether it leaves the server, and the switch states. It never
 * carries a key, a key status or a base URL.
 */
export interface AIDisclosure {
  /** Tenant air-gapped, or the whole deploy (SEDOC_AIR_GAPPED): no external call is made. */
  air_gapped: boolean
  /** "Automatic AI may send document text to the provider". */
  automatic_llm_allowed: boolean
  /** Ask, document Q&A, Summarise, classification and the extraction fallback. */
  default: AIRoute
  translation: AIRoute & { enabled: boolean }
  /** The opt-in NER LLM tier, which has a model of its own. */
  ner_llm: AIRoute & { enabled: boolean }
}

// A background read under a feature: its failure shows as a generic notice, never a toast.
export async function getAIDisclosure() {
  const { data } = await api.get<AIDisclosure>('/intelligence/ai-disclosure', {
    suppressErrorToast: true,
  } as Parameters<typeof api.get>[1])
  return data
}
