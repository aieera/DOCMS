import { Trans, useTranslation } from 'react-i18next'
import { Info } from 'lucide-react'

import { useAIDisclosure } from '@/hooks/useAIDisclosure'
import { cn } from '@/lib/cn'
import { leavesServer, modelName, providerName } from './aiRoute'

export type AIFeature = 'ask' | 'qa' | 'translate' | 'summarize'

/**
 * One quiet line, where a user starts an AI action, naming where the text goes: "Your question …
 * are sent to OpenAI (gpt-4o) to answer.", or that it stays on this server (air-gapped, or a
 * local model). Nothing renders while the settings load; if they cannot be read the line still
 * warns, without a provider.
 */
export function AIDataNotice({ feature, className }: { feature: AIFeature; className?: string }) {
  const { t } = useTranslation('common')
  const { data, isError } = useAIDisclosure()
  if (!data && !isError) return null

  let body: React.ReactNode
  if (!data) {
    body = t('ai_notice.unknown')
  } else {
    const route = feature === 'translate' ? data.translation : data.default
    body = leavesServer(data, route) ? (
      <Trans
        i18nKey={`ai_notice.${feature}`}
        ns="common"
        values={{ provider: providerName(route.provider, t), model: modelName(route.model) }}
        components={{ name: <bdi dir="ltr" /> }}
      />
    ) : (
      t('ai_notice.local')
    )
  }

  return (
    <p className={cn('flex items-start gap-1.5 text-caption text-muted-foreground', className)} data-testid="ai-data-notice">
      <Info aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span className="min-w-0">{body}</span>
    </p>
  )
}
