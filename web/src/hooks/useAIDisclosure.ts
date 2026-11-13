import { useQuery } from '@tanstack/react-query'

import { getAIDisclosure } from '@/api/ai-disclosure'

export const AI_DISCLOSURE_KEY = ['ai-disclosure'] as const

/** The tenant's AI routes and switches. Admin saves invalidate AI_DISCLOSURE_KEY. */
export function useAIDisclosure() {
  return useQuery({ queryKey: AI_DISCLOSURE_KEY, queryFn: getAIDisclosure, staleTime: 60_000 })
}
