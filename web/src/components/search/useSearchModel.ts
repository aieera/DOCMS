import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { suggest, type SuggestResult } from '@/api/search'
import { createSavedSearch, deleteSavedSearch, listSavedSearches, type SavedSearch } from '@/api/savedSearches'
import { useAppMutation } from '@/hooks/useAppMutation'
import { notify } from '@/lib/notify'
import { getRecentSearches, recordRecentSearch, removeRecentSearch } from '@/lib/recentSearches'
import { useAuthStore } from '@/store/authStore'
import { visibleNavGroups, type NavItem } from '@/components/layout/app-sidebar'

// The data and the actions behind the search surfaces: the header search bar's
// dropdown (SearchCombobox) and the bare-shell palette (CommandPalette). One hook,
// so both list the same rows in the same order and act the same way.
//
// Without a query it offers the user's recent searches, saved searches and a Go to
// list built from the sidebar's nav; with one, a "Search all documents" option
// first, then the /search/suggest groups (ADR 0084).
//
// cmdk 0.2.1 lowercases every option value and interpolates it into a
// `[data-value="…"]` selector (to point aria-activedescendant at the selected
// option). A value built from a search query would therefore both collide
// across case ("Contract" / "contract") and throw on a `"` - and a recent
// search with a quote is ordinary (`title:"annual report"`). So option values are
// positions and ids, never user text.

// A keystroke pause this long means the term has settled; one suggest request
// per pause, not per key.
const SUGGEST_DEBOUNCE_MS = 150

export interface SearchModel {
  /** The trimmed query. */
  term: string
  hasQuery: boolean
  recents: string[]
  saved: SavedSearch[]
  suggestRecent: SuggestResult['recent']
  docs: SuggestResult['documents']
  tags: SuggestResult['tags']
  people: SuggestResult['people']
  /** True once the suggest lookup for the term on screen has settled empty. */
  noMatches: boolean
  navItems: NavItem[]
  go: (to: string) => void
  goSearch: (search: { q: string; tag?: string[]; author?: string[] }) => void
  /** Records the query as a recent search and opens /search?q=. */
  runQuery: (query: string) => void
  removeRecent: (query: string) => void
  saveRecent: (query: string) => void
  unsave: (id: string) => void
  /** The controlled cmdk highlight (the `value` of the selected option). */
  active: string
  setActive: (value: string) => void
  /** Call from the host's keydown: arrow keys mean the user has taken the highlight. */
  noteKey: (e: KeyboardEvent) => void
}

interface Options {
  /** The text in the field. */
  q: string
  /** False while the surface is closed: nothing is fetched and the highlight is reset. */
  enabled: boolean
  /** Called before every navigation, so the host can close and clear itself. */
  onDone: () => void
}

export function useSearchModel({ q, enabled, onDone }: Options): SearchModel {
  const { t } = useTranslation('common')
  const navigate = useNavigate()
  const qc = useQueryClient()
  const role = useAuthStore((s) => s.user?.role ?? '')
  const isPlatformAdmin = useAuthStore((s) => s.user?.is_platform_admin === true)

  const term = q.trim()
  const hasQuery = term !== ''

  // Read afresh each time the surface opens, so a search run elsewhere since shows up.
  const [recents, setRecents] = useState<string[]>(getRecentSearches)
  useEffect(() => {
    if (!enabled) return
    const next = getRecentSearches()
    setRecents((prev) => (prev.length === next.length && prev.every((r, i) => r === next[i]) ? prev : next))
  }, [enabled])

  // `retry: false`: a failed list only leaves Saved out, and the recents wait
  // for the query to settle (below), so a retry would hold them back.
  const savedQ = useQuery({
    queryKey: ['saved-searches'],
    queryFn: listSavedSearches,
    staleTime: 60_000,
    retry: false,
    enabled,
  })
  const saved = savedQ.data ?? []
  const savedQueries = new Set(saved.map((s) => s.query))
  const freshRecents = recents.filter((r) => !savedQueries.has(r))
  // Recent searches are drawn only once the saved list has settled: one that
  // turns out to be saved would otherwise appear and vanish, and the rows below
  // it would shift under the highlight.
  const savedSettled = savedQ.isFetched
  const shownRecents = savedSettled ? freshRecents : []

  // The query key follows the term after a pause (SUGGEST_DEBOUNCE_MS), so a
  // burst of keystrokes makes one request, for the final term. Only from two
  // characters - one letter would match half the tenant. While the next term
  // loads the previous groups stay (keepPreviousData), so the list does not
  // blink between keystrokes, and React Query's `signal` aborts the superseded
  // request.
  const [debounced, setDebounced] = useState(term)
  useEffect(() => {
    const id = setTimeout(() => setDebounced(term), SUGGEST_DEBOUNCE_MS)
    return () => clearTimeout(id)
  }, [term])
  const suggestEnabled = enabled && term.length >= 2 && debounced.length >= 2
  const suggestQ = useQuery({
    queryKey: ['suggest', debounced],
    queryFn: ({ signal }) => suggest(debounced, 5, signal),
    enabled: suggestEnabled,
    placeholderData: suggestEnabled ? keepPreviousData : undefined,
    staleTime: 10_000,
  })
  const suggestData = suggestEnabled ? suggestQ.data : undefined
  const suggestRecent = (suggestData?.recent ?? []).slice(0, 5)
  const docs = suggestData?.documents ?? []
  const tags = suggestData?.tags ?? []
  const people = suggestData?.people ?? []
  // Only once the fetch for the term on screen has settled, or the row would
  // flash while typing (and a failed lookup is not "no matches").
  const noMatches =
    suggestEnabled &&
    debounced === term &&
    suggestQ.isFetched &&
    !suggestQ.isFetching &&
    !suggestQ.isPlaceholderData &&
    !suggestQ.isError &&
    suggestRecent.length + docs.length + tags.length + people.length === 0

  const saveMut = useAppMutation({
    mutationFn: (query: string) => createSavedSearch({ name: query, query }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['saved-searches'] })
      notify.success(t('saved_search.saved'))
    },
    onError: () => notify.error(t('saved_search.save_error')),
  })
  const unsaveMut = useAppMutation({
    mutationFn: (id: string) => deleteSavedSearch(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['saved-searches'] }),
    onError: () => notify.error(t('saved_search.unsave_error')),
  })

  const go = (to: string) => {
    onDone()
    navigate({ to })
  }
  const goSearch = (search: { q: string; tag?: string[]; author?: string[] }) => {
    onDone()
    navigate({ to: '/search', search })
  }
  const runQuery = (query: string) => {
    recordRecentSearch(query)
    goSearch({ q: query })
  }
  const removeRecent = (query: string) => {
    removeRecentSearch(query)
    setRecents(getRecentSearches())
  }

  const navItems = visibleNavGroups(role, isPlatformAdmin).flatMap((g) => g.items)

  // The highlight is controlled so it can be put back on the first option. cmdk
  // selects the first option when it mounts and keeps that selection when more
  // options appear above it; the saved list is fetched after the surface opens,
  // so on a cold open the highlight would sit on Go to's first row below the
  // recents and saved searches that then arrive. Whenever the first row changes
  // and the user has not moved the highlight yet, it goes back to the top. (A typed
  // query is not affected: cmdk reselects the first option on every change.)
  const [active, setActive] = useState('')
  const movedRef = useRef(false)
  const firstValue =
    shownRecents.length > 0
      ? 'recent:0'
      : saved.length > 0
        ? `saved:${encodeURIComponent(saved[0].id)}`
        : navItems.length > 0
          ? `nav:${navItems[0].to}`
          : ''
  useEffect(() => {
    if (!enabled) {
      // Closed: the next opening starts from the top again.
      movedRef.current = false
      setActive('')
      return
    }
    if (!movedRef.current && !hasQuery) setActive(firstValue.toLowerCase())
  }, [enabled, hasQuery, firstValue])

  const noteKey = (e: KeyboardEvent) => {
    if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') movedRef.current = true
  }

  return {
    term,
    hasQuery,
    recents: shownRecents,
    saved,
    suggestRecent,
    docs,
    tags,
    people,
    noMatches,
    navItems,
    go,
    goSearch,
    runQuery,
    removeRecent,
    saveRecent: (query) => saveMut.mutate(query),
    unsave: (id) => unsaveMut.mutate(id),
    active,
    setActive,
    noteKey,
  }
}
