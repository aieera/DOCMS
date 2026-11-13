import type { ReactNode } from 'react'
import { Command } from 'cmdk'
import { useTranslation } from 'react-i18next'
import { Bookmark, ChevronRight, Clock, FileText, Search, Star, Tag, User, X } from 'lucide-react'

import { BidiText } from '@/components/shared/BidiText'
import { isolate } from '@/lib/bidi'
import { cn } from '@/lib/cn'
import type { SearchModel } from './useSearchModel'

// The rows of the search surfaces (header dropdown, bare-shell palette): one cmdk
// option per action (deviation 12). An option's children are presentational, so a
// Save or Remove <button> inside a run option would be a nested interactive
// control; the three options of a recent search sit in one grid row instead, so
// they read as one line and the arrow keys visit each in turn.
//
// Render <SearchResults> inside a cmdk <Command.List> and <SearchStatus> after it
// (a live region may not sit inside a listbox, which may only hold options).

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

export function SearchResults({ model }: { model: SearchModel }) {
  const { t } = useTranslation('common')
  const { term, hasQuery, recents, saved, suggestRecent, docs, tags, people, navItems } = model

  if (hasQuery) {
    return (
      <>
        <Command.Group className={GROUP_CLASS}>
          <Item value="search-all" testId="palette-search-all" onSelect={() => model.runQuery(term)}>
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
                onSelect={() => model.goSearch({ q: r.text })}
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
                onSelect={() => model.goSearch({ q: d.text })}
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
                onSelect={() => model.goSearch({ q: '', tag: [tag.text] })}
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
                onSelect={() => model.goSearch({ q: '', author: [p.text] })}
              >
                <User className={ICON_CLASS} aria-hidden />
                <Text>{p.text}</Text>
                <Count>{t('palette.doc_count', { count: p.count })}</Count>
              </Item>
            ))}
          </Command.Group>
        )}
      </>
    )
  }

  return (
    <>
      {recents.length > 0 && (
        <Command.Group heading={t('palette.recent')} className={GROUP_CLASS} data-testid="palette-group-recent">
          {recents.map((r, i) => (
            <div key={r} className="grid grid-cols-[1fr_auto_auto]">
              <Item value={`recent:${i}`} testId={`palette-recent-${r}`} onSelect={() => model.runQuery(r)}>
                <Clock className={ICON_CLASS} aria-hidden />
                <Text>{r}</Text>
              </Item>
              <Item
                value={`recent-save:${i}`}
                testId={`palette-recent-save-${r}`}
                className={ACTION_CLASS}
                aria-label={t('palette.save_recent', { q: isolate(r) })}
                onSelect={() => model.saveRecent(r)}
              >
                <Star className="h-4 w-4" aria-hidden />
              </Item>
              <Item
                value={`recent-remove:${i}`}
                testId={`palette-recent-remove-${r}`}
                className={ACTION_CLASS}
                aria-label={t('palette.remove_recent', { q: isolate(r) })}
                onSelect={() => model.removeRecent(r)}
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
                onSelect={() => model.runQuery(s.query)}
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
                onSelect={() => model.unsave(s.id)}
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
            onSelect={() => model.go(item.to)}
          >
            <item.icon className={ICON_CLASS} aria-hidden />
            <span className="min-w-0 flex-1 truncate">{t(item.labelKey)}</span>
          </Item>
        ))}
      </Command.Group>

      {/* The way to the saved-searches page is the list's last option, so the arrow
          keys reach it (a Tab-reachable button would pull focus out of the field). It
          stays in view at the foot of a scrolling list (`-bottom-2` cancels the list's
          8px padding, or rows would show through under it; the list's `scroll-pb-10`
          keeps the highlighted row from hiding behind it). */}
      <Command.Group className="sticky -bottom-2 -mx-2 -mb-2 mt-1 border-t bg-popover px-2 pb-2 pt-1">
        <Item
          value="manage-saved"
          testId="palette-manage-saved"
          className="text-xs text-muted-foreground"
          onSelect={() => model.go('/saved-searches')}
        >
          <span className="min-w-0 flex-1 truncate">{t('palette.manage')}</span>
          <ChevronRight className="h-3.5 w-3.5 shrink-0 rtl:-scale-x-100" aria-hidden />
        </Item>
      </Command.Group>
    </>
  )
}

/** Announced where it appears; always mounted so the live region exists before its text does. */
export function SearchStatus({ model }: { model: SearchModel }) {
  const { t } = useTranslation('common')
  return (
    <div role="status" className="px-4 py-3 text-center text-sm text-muted-foreground empty:hidden">
      {model.noMatches && t('palette.no_matches', { q: isolate(model.term) })}
    </div>
  )
}

// A user value (query, document title, tag, person) in running UI: its own
// direction, isolated from the row around it (spec 9.6). The value sits in a
// <bdi> inside a span that keeps the row's direction, so it hugs the row's
// icon whichever script it is in (a `dir=auto` span would flush an Arabic
// value to the far end of an English row, and the reverse). A file name or
// number inside an Arabic title keeps its own reading order (BidiText).
function Text({ children }: { children: string }) {
  return (
    <span className="min-w-0 flex-1 truncate">
      <bdi>
        <BidiText text={children} />
      </bdi>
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
