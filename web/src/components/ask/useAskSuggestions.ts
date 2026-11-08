import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { search } from '@/api/search'
import { buildSuggestions } from './suggestions'

export const askSuggestionsKey = ['ask', 'suggestions'] as const

// A match-all search is permission-filtered, so its facets describe exactly the documents the
// reader can see. `page_size` cannot be 0 (the service coerces it to its default), so ask for the
// smallest legal page and ignore `results`, as the dashboard metrics do.
const FACETS = ['classification', 'doc_type']

/**
 * The Ask page's suggested questions (QA #15), or undefined while the facets load. A failed search
 * (its own quiet failure: the suggestions are a convenience) falls back to questions that assume
 * nothing about the library.
 */
export function useAskSuggestions(): string[] | undefined {
  const { t, i18n } = useTranslation('common')
  const language = i18n.resolvedLanguage ?? i18n.language
  const query = useQuery({
    queryKey: askSuggestionsKey,
    queryFn: () => search(
      { query: '', facets: FACETS, page_size: 1, search_mode: 'lexical' },
      { suppressErrorToast: true },
    ),
    staleTime: 120_000,
  })
  // isLoading, not isPending: a query paused offline is pending forever, and then the fallback
  // questions are the right thing to show.
  const loading = query.isLoading
  const facets = query.data?.facets
  return useMemo(
    () => (loading ? undefined : buildSuggestions(facets, t)),
    // `language` is not read inside: it is the cache key for the translated questions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [loading, facets, t, language],
  )
}
