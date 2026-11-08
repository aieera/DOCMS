import { useEffect, useRef, useState, type ReactNode } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { Command } from 'cmdk'
import { useNavigate } from '@tanstack/react-router'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Bookmark, Clock, FileText, Search, Star, Tag, User, X } from 'lucide-react'

import { suggest } from '@/api/search'
import { createSavedSearch, deleteSavedSearch, listSavedSearches } from '@/api/savedSearches'
import { useAppMutation } from '@/hooks/useAppMutation'
import { isolate } from '@/lib/bidi'
import { cn } from '@/lib/cn'
import { notify } from '@/lib/notify'
import { getRecentSearches, recordRecentSearch, removeRecentSearch } from '@/lib/recentSearches'
import { useAuthStore } from '@/store/authStore'
import { useUIStore } from '@/store/uiStore'
import { visibleNavGroups } from '@/components/layout/app-sidebar'
import { Dialog, DialogOverlay, DialogPortal, DialogTitle } from '@/components/ui/shadcn/dialog'
import { Kbd } from '@/components/ui/shadcn/kbd'
import { useReturnFocus } from '@/components/ui/shadcn/use-return-focus'

// The command palette (spec SP1 8.2): one Radix Dialog around cmdk, opened from
// the header trigger, Ctrl/Cmd+K and `/`. Mounted once in AppLayout (both shell
// modes); its open flag lives in the UI store so any of those can drive it.
//
// Without a query it lists the user's recent searches, saved searches and a
// Go to list built from the sidebar's nav; with one, a "Search all documents"
// option first, then the /search/suggest groups (ADR 0084).
//
// Every action is its own cmdk option (deviation 12): an option's children are
// presentational, so a Save or Remove <button> inside a run option would be a
// nested interactive control. The three options of a recent search sit in one
// grid row, so they read as one line and the arrow keys visit each in turn.
//
// cmdk 0.2.1 lowercases every option value and interpolates it into a
// `[data-value="…"]` selector (to point aria-activedescendant at the selected
// option). A value built from a search query would therefore both collide
// across case ("Contract" / "contract") and throw on a `"` - and a recent
// search with a quote is ordinary (`title:"annual report"`). So values here
// are positions or ids, never user text.

/** True when a keystroke at `target` belongs to a field the user is typing in. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') return true
  if ((target as HTMLElement).isContentEditable) return true
  return (
    target.closest(
      '[role="combobox"], [role="listbox"], [role="dialog"], [role="alertdialog"], [role="menu"], [contenteditable], .cm-editor',
    ) !== null
  )
}

// A keystroke pause this long means the term has settled; one suggest request
// per pause, not per key.
const SUGGEST_DEBOUNCE_MS = 150

const GROUP_CLASS = cn(
  '[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5',
  '[&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground',
)
const ITEM_CLASS = cn(
  'flex h-9 cursor-pointer items-center gap-2 rounded-[6px] px-2 text-sm',
  'aria-selected:bg-accent aria-selected:text-accent-foreground',
)
// Save / Remove: icon-only options at the end of a row.
const ACTION_CLASS = 'w-9 justify-center px-0 text-muted-foreground'
const ICON_CLASS = 'h-4 w-4 shrink-0 text-muted-foreground'

export function CommandPalette() {
  const open = useUIStore((s) => s.commandPaletteOpen)
  const setOpen = useUIStore((s) => s.setCommandPaletteOpen)
  const toggle = useUIStore((s) => s.toggleCommandPalette)

  // Ctrl/Cmd+K toggles from anywhere, inputs included. `/` opens it only when
  // the user is not typing in a field, a menu, a dialog or an editor, so a `/`
  // in a clause path, a query or a menu's typeahead is left alone. On a
  // non-Latin layout (Arabic) the K key reports another letter, so the physical
  // key stands in - but only then: on a Latin layout that moves K elsewhere
  // (Dvorak) it is not ours. The chord needs Alt up: AltGr is Ctrl+Alt on
  // Windows, and AltGr+K types a letter on some layouts (CZ, HU, HR). A held
  // chord auto-repeats; it is still claimed (so the browser's own Ctrl+K does
  // not fire) but must not flicker the palette open and shut.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const isK = e.key.toLowerCase() === 'k' || (e.code === 'KeyK' && !/^[a-z]$/i.test(e.key))
      if ((e.metaKey || e.ctrlKey) && !e.altKey && isK) {
        e.preventDefault()
        if (!e.repeat) toggle()
        return
      }
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !isEditableTarget(e.target)) {
        e.preventDefault()
        setOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setOpen, toggle])

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogPortal>
        <DialogOverlay />
        <PaletteContent />
      </DialogPortal>
    </Dialog>
  )
}

// The frame is the palette's own (a top-anchored panel, not DialogContent's
// centred card), so it builds on the Radix Content directly and takes the same
// return-focus behaviour DialogContent has: Radix only refocuses a Trigger, and
// the palette is opened from a store flag.
function PaletteContent() {
  const { t } = useTranslation('common')
  const returnFocus = useReturnFocus()
  return (
    <DialogPrimitive.Content
      data-testid="command-palette"
      aria-describedby={undefined}
      className={cn(
        // Centred with `inset-x-0 mx-auto` and no translate, so it centres the
        // same way under RTL; at phone width it spans the viewport minus 16px.
        'fixed inset-x-4 top-4 z-50 mx-auto max-w-[calc(100vw-32px)] overflow-hidden',
        'rounded-[14px] border bg-popover text-popover-foreground shadow-lg',
        'shell:inset-x-0 shell:top-[15vh] shell:w-[560px]',
      )}
      {...returnFocus}
    >
      <DialogTitle className="sr-only">{t('palette.title')}</DialogTitle>
      <PaletteBody />
    </DialogPrimitive.Content>
  )
}

function PaletteBody() {
  const { t } = useTranslation('common')
  const navigate = useNavigate()
  const qc = useQueryClient()
  const setOpen = useUIStore((s) => s.setCommandPaletteOpen)
  const role = useAuthStore((s) => s.user?.role ?? '')
  const isPlatformAdmin = useAuthStore((s) => s.user?.is_platform_admin === true)

  // Mounted only while the palette is open, so a reopen starts from an empty
  // query and freshly read recents.
  const [q, setQ] = useState('')
  const [recents, setRecents] = useState<string[]>(getRecentSearches)
  const term = q.trim()
  const hasQuery = term !== ''

  // `retry: false`: a failed list only leaves Saved out, and the recents wait
  // for the query to settle (below), so a retry would hold them back.
  const savedQ = useQuery({
    queryKey: ['saved-searches'],
    queryFn: listSavedSearches,
    staleTime: 60_000,
    retry: false,
  })
  const saved = savedQ.data ?? []
  const savedQueries = new Set(saved.map((s) => s.query))
  const freshRecents = recents.filter((r) => !savedQueries.has(r))
  // Recent searches are drawn only once the saved list has settled: one that
  // turns out to be saved would otherwise appear and vanish, and the rows below
  // it would shift under the highlight.
  const savedSettled = savedQ.isFetched
  const showRecents = savedSettled && freshRecents.length > 0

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
  const suggestEnabled = term.length >= 2 && debounced.length >= 2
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

  const close = () => setOpen(false)
  const go = (to: string) => {
    close()
    navigate({ to })
  }
  const goSearch = (search: { q: string; tag?: string[]; author?: string[] }) => {
    close()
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
  // options appear above it; the saved list is fetched after the palette opens,
  // so on a cold open the highlight would sit on Go to's first row below the
  // recents and saved searches that then arrive. When the list settles and the
  // user has not moved the highlight yet, it goes back to the top. (A typed
  // query is not affected: cmdk reselects the first option on every change.)
  const [active, setActive] = useState('')
  const movedRef = useRef(false)
  const settledAtMountRef = useRef(savedSettled)
  const firstValue = showRecents
    ? 'recent:0'
    : saved.length > 0
      ? `saved:${encodeURIComponent(saved[0].id)}`
      : navItems.length > 0
        ? `nav:${navItems[0].to}`
        : ''
  useEffect(() => {
    if (!savedSettled || settledAtMountRef.current) return
    settledAtMountRef.current = true
    if (!movedRef.current && !hasQuery) setActive(firstValue.toLowerCase())
  }, [savedSettled, hasQuery, firstValue])

  return (
    <Command
      shouldFilter={false}
      label={t('palette.title')}
      className="flex flex-col"
      value={active}
      onValueChange={setActive}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          // Focus is always inside this Command while the palette is open, so it
          // closes here rather than relying on Radix's dismissable layer alone:
          // that registers a render after the input takes focus, and an Escape
          // landing in that gap would be dropped.
          e.preventDefault()
          close()
          return
        }
        if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') movedRef.current = true
      }}
    >
      <div className="flex h-12 items-center gap-2 border-b px-3">
        <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <Command.Input
          value={q}
          onValueChange={setQ}
          // Auto direction follows what is typed (spec 9.6). While empty it must
          // not: an empty `dir=auto` field resolves to LTR, which would push the
          // Arabic placeholder away from the search icon on an RTL page.
          dir={q === '' ? undefined : 'auto'}
          placeholder={t('palette.placeholder')}
          className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          data-testid="command-palette-input"
        />
      </div>

      <Command.List className="max-h-96 overflow-y-auto p-2" data-testid="command-palette-list">
        {hasQuery ? (
          <>
            <Command.Group className={GROUP_CLASS}>
              <Item
                value="search-all"
                testId="palette-search-all"
                onSelect={() => runQuery(term)}
              >
                <Search className={ICON_CLASS} aria-hidden />
                <span className="min-w-0 flex-1 truncate">{t('palette.search_all', { q: isolate(term) })}</span>
              </Item>
            </Command.Group>

            {suggestRecent.length > 0 && (
              <Command.Group heading={t('palette.suggest_recent')} className={GROUP_CLASS} data-testid="suggest-group-recent">
                {suggestRecent.map((r, i) => (
                  <Item
                    key={`recent-${r.text}`}
                    value={`suggest-recent:${i}`}
                    testId={`suggest-recent-${r.text}`}
                    onSelect={() => goSearch({ q: r.text })}
                  >
                    <Clock className={ICON_CLASS} aria-hidden />
                    <Text>{r.text}</Text>
                  </Item>
                ))}
              </Command.Group>
            )}

            {docs.length > 0 && (
              <Command.Group heading={t('palette.documents')} className={GROUP_CLASS} data-testid="suggest-group-documents">
                {docs.map((d, i) => (
                  <Item
                    key={`doc-${d.document_id}`}
                    value={`doc:${i}`}
                    testId={`suggest-doc-${d.document_id}`}
                    // workspace_id is not on the suggest payload (kept terse),
                    // so a document routes to the search page filtered to its
                    // title; a hit there opens the document.
                    onSelect={() => goSearch({ q: d.text })}
                  >
                    <FileText className={ICON_CLASS} aria-hidden />
                    <Text>{d.text}</Text>
                  </Item>
                ))}
              </Command.Group>
            )}

            {tags.length > 0 && (
              <Command.Group heading={t('palette.tags')} className={GROUP_CLASS} data-testid="suggest-group-tags">
                {tags.map((tag, i) => (
                  <Item
                    key={`tag-${tag.text}`}
                    value={`tag:${i}`}
                    testId={`suggest-tag-${tag.text}`}
                    onSelect={() => goSearch({ q: '', tag: [tag.text] })}
                  >
                    <Tag className={ICON_CLASS} aria-hidden />
                    <Text>{tag.text}</Text>
                    <Count>{t('palette.doc_count', { count: tag.count })}</Count>
                  </Item>
                ))}
              </Command.Group>
            )}

            {people.length > 0 && (
              <Command.Group heading={t('palette.people')} className={GROUP_CLASS} data-testid="suggest-group-people">
                {people.map((p, i) => (
                  <Item
                    key={`person-${p.text}`}
                    value={`person:${i}`}
                    testId={`suggest-person-${p.text}`}
                    onSelect={() => goSearch({ q: '', author: [p.text] })}
                  >
                    <User className={ICON_CLASS} aria-hidden />
                    <Text>{p.text}</Text>
                    <Count>{t('palette.doc_count', { count: p.count })}</Count>
                  </Item>
                ))}
              </Command.Group>
            )}
          </>
        ) : (
          <>
            {showRecents && (
              <Command.Group heading={t('palette.recent')} className={GROUP_CLASS} data-testid="palette-group-recent">
                {freshRecents.map((r, i) => (
                  <div key={r} className="grid grid-cols-[1fr_auto_auto]">
                    <Item value={`recent:${i}`} testId={`palette-recent-${r}`} onSelect={() => runQuery(r)}>
                      <Clock className={ICON_CLASS} aria-hidden />
                      <Text>{r}</Text>
                    </Item>
                    <Item
                      value={`recent-save:${i}`}
                      testId={`palette-recent-save-${r}`}
                      className={ACTION_CLASS}
                      aria-label={t('palette.save_recent', { q: isolate(r) })}
                      onSelect={() => saveMut.mutate(r)}
                    >
                      <Star className="h-4 w-4" aria-hidden />
                    </Item>
                    <Item
                      value={`recent-remove:${i}`}
                      testId={`palette-recent-remove-${r}`}
                      className={ACTION_CLASS}
                      aria-label={t('palette.remove_recent', { q: isolate(r) })}
                      onSelect={() => removeRecent(r)}
                    >
                      <X className="h-4 w-4" aria-hidden />
                    </Item>
                  </div>
                ))}
              </Command.Group>
            )}

            {saved.length > 0 && (
              <Command.Group heading={t('palette.saved')} className={GROUP_CLASS} data-testid="palette-group-saved">
                {saved.map((s) => (
                  <div key={s.id} className="grid grid-cols-[1fr_auto]">
                    <Item
                      value={`saved:${encodeURIComponent(s.id)}`}
                      testId={`palette-saved-${s.id}`}
                      onSelect={() => runQuery(s.query)}
                    >
                      <Bookmark className={ICON_CLASS} aria-hidden />
                      <Text>{s.name}</Text>
                      {s.query !== s.name && (
                        <span className="min-w-0 max-w-[45%] shrink-0 truncate text-xs text-muted-foreground">
                          <bdi>{s.query}</bdi>
                        </span>
                      )}
                    </Item>
                    <Item
                      value={`saved-remove:${encodeURIComponent(s.id)}`}
                      testId={`palette-saved-remove-${s.id}`}
                      className={ACTION_CLASS}
                      aria-label={t('palette.remove_saved', { q: isolate(s.name) })}
                      onSelect={() => unsaveMut.mutate(s.id)}
                    >
                      <X className="h-4 w-4" aria-hidden />
                    </Item>
                  </div>
                ))}
              </Command.Group>
            )}

            <Command.Group heading={t('palette.go_to')} className={GROUP_CLASS} data-testid="suggest-group-nav">
              {navItems.map((item) => (
                <Item
                  key={item.to}
                  value={`nav:${item.to}`}
                  testId={`palette-nav-${item.to}`}
                  onSelect={() => go(item.to)}
                >
                  <item.icon className={ICON_CLASS} aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{t(item.labelKey)}</span>
                </Item>
              ))}
            </Command.Group>
          </>
        )}
      </Command.List>

      {/* Announced where it appears; always mounted so the live region exists
          before its text does. Outside the listbox, which may only hold options. */}
      <div role="status" className="px-4 py-3 text-center text-sm text-muted-foreground empty:hidden">
        {noMatches && t('palette.no_matches', { q: isolate(term) })}
      </div>

      <div className="flex h-10 items-center justify-between gap-3 border-t px-3 text-xs text-muted-foreground">
        {/* Key hints mean nothing on a phone: shown from the shell breakpoint. */}
        <div className="hidden items-center gap-3 shell:flex">
          <Hint keys="↑↓" label={t('palette.hint_navigate')} />
          <Hint keys="↵" label={t('palette.hint_select')} />
          <Hint keys="Esc" label={t('palette.hint_close')} />
        </div>
        {!hasQuery && (
          <button
            type="button"
            data-testid="palette-manage-saved"
            onClick={() => go('/saved-searches')}
            className={cn(
              'rounded-sm underline-offset-4 hover:text-foreground hover:underline',
              'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo',
            )}
          >
            {t('palette.manage')}
          </button>
        )}
      </div>
    </Command>
  )
}

function Hint({ keys, label }: { keys: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <Kbd dir="ltr">{keys}</Kbd>
      {label}
    </span>
  )
}

// A user value (query, document title, tag, person) in running UI: its own
// direction, isolated from the row around it (spec 9.6). The value sits in a
// <bdi> inside a span that keeps the row's direction, so it hugs the row's
// icon whichever script it is in (a `dir=auto` span would flush an Arabic
// value to the far end of an English row, and the reverse).
function Text({ children }: { children: ReactNode }) {
  return (
    <span className="min-w-0 flex-1 truncate">
      <bdi>{children}</bdi>
    </span>
  )
}

function Count({ children }: { children: ReactNode }) {
  return <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{children}</span>
}

function Item({
  value,
  testId,
  onSelect,
  className,
  children,
  ...rest
}: {
  value: string
  testId: string
  onSelect: () => void
  className?: string
  children: ReactNode
  'aria-label'?: string
}) {
  return (
    <Command.Item
      value={value}
      onSelect={onSelect}
      className={cn(ITEM_CLASS, className)}
      data-testid={testId}
      {...rest}
    >
      {children}
    </Command.Item>
  )
}
