import type { TFunction } from 'i18next'

import type { AIDisclosure, AIRoute } from '@/api/ai-disclosure'

// Brand names are not translated. A provider the app has no name for ("custom") reads as
// "an external AI service" in the reader's language.
const PROVIDER_NAMES: Record<string, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  gemini: 'Google Gemini',
  bedrock: 'AWS Bedrock',
  vllm_local: 'vLLM',
}

export function providerName(provider: string, t: TFunction): string {
  return PROVIDER_NAMES[provider] ?? t('ai_notice.custom_provider', { ns: 'common' })
}

/** "openai/gpt-4o" reads as "gpt-4o": the provider is already named beside it. */
export function modelName(model: string): string {
  const slash = model.indexOf('/')
  return slash >= 0 ? model.slice(slash + 1) : model
}

/** "OpenAI (gpt-4o)". */
export function routeLabel(route: AIRoute, t: TFunction): string {
  return `${providerName(route.provider, t)} (${modelName(route.model)})`
}

/** True when a call on this route sends text off this server. */
export function leavesServer(disclosure: Pick<AIDisclosure, 'air_gapped'>, route: AIRoute): boolean {
  return !disclosure.air_gapped && route.external
}
