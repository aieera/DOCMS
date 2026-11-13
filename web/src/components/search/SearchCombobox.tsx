import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react'
import { Command } from 'cmdk'
import { useRouterState } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { Search, X } from 'lucide-react'

import { useSearchShortcut } from '@/hooks/useSearchShortcut'
import { shortcutLabel } from '@/lib/platform'
import { cn } from '@/lib/cn'
import { Button } from '@/components/ui/shadcn/button'
import { Kbd } from '@/components/ui/shadcn/kbd'
import { SearchResults, SearchStatus } from './SearchResults'
import { useSearchModel } from './useSearchModel'

// The header's search: a real text field with its suggestions in a dropdown right
// under it (not a dialog: no backdrop, no focus trap, the page stays usable).
//
//   from `wide` (1181px)   the field sits in the header: 200px, 260px from `xl`, the
//                          Ctrl/Cmd+K hint at its end. The dropdown opens under it, its
//                          start edge on the field's, as wide as the field at least and
//                          up to 560px: the end cluster beside it (tasks, bell, language,
//                          theme, account) is about 290px, which the panel may overlap, so
//                          it never reaches past the content's end edge.
//   below `wide`           a 36px icon button. Pressing it (or Ctrl/Cmd+K, `/`) turns the
//                          header row into the field with a close button; the dropdown
//                          opens under the header at full width. Close, Esc twice, or
//                          leaving the field puts the header back.
//
// One DOM for both: Tailwind's `wide:` classes switch the layout, so there is no
// resize listener. A cmdk <Command> wraps field and list: it owns the highlight, the
// arrow keys and Enter, and points `aria-activedescendant` at the highlighted option.
//
// Keys: the field opens the dropdown on focus, click, typing and Arrow Up/Down. Esc
// closes it and keeps focus; Esc again leaves the field. Tab leaves and closes. Enter
// runs the highlighted row, or searches the typed text when none is highlighted (the
// dropdown was closed with Esc). Ctrl/Cmd+K and `/` focus the field from anywhere,
// select its text and open it.
//
// After a row is chosen the dropdown closes and the text is cleared, as the palette
// it replaces did; focus stays in the field (wide) or the header row returns (below).
export function SearchCombobox() {
  const { t } = useTranslation('common')
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  // Below `wide`: the field has taken over the header row.
  const [expanded, setExpanded] = useState(false)
  const [focusTick, setFocusTick] = useState(0)
  const wrapRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const iconRef = useRef<HTMLButtonElement>(null)

  const finish = () => {
    setOpen(false)
    setExpanded(false)
    setQ('')
  }
  const model = useSearchModel({ q, enabled: open, onDone: finish })

  // Ctrl/Cmd+K and `/` bring the field into use. Not while a modal dialog is open: it
  // makes the page behind it inert (aria-hidden), and focus would be pulled back.
  const activate = () => {
    const wrap = wrapRef.current
    if (!wrap || wrap.closest('[aria-hidden="true"], [inert]')) return
    setExpanded(true)
    setOpen(true)
    setFocusTick((n) => n + 1)
  }
  useSearchShortcut(activate, activate)

  // After the render that shows the field (below `wide` it is hidden until then).
  useEffect(() => {
    if (focusTick === 0) return
    const input = inputRef.current
    input?.focus()
    input?.select()
  }, [focusTick])

  // A route change closes the dropdown (the page it was opened over is gone).
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const [seenPath, setSeenPath] = useState(pathname)
  if (seenPath !== pathname) {
    setSeenPath(pathname)
    setOpen(false)
  }

  // cmdk's input is always `aria-expanded="true"` (it assumes it lives in an open
  // dialog) and its props cannot override that, so the attribute is kept in step here.
  // React never touches it again: the prop it renders does not change.
  useLayoutEffect(() => {
    inputRef.current?.setAttribute('aria-expanded', String(open))
  }, [open])

  // Focus leaving the field and its dropdown - a click elsewhere, Tab, a dialog taking
  // focus - closes the dropdown; leaving the header row's field altogether (the close
  // button is part of it) also hands the header row back. Clicks inside the dropdown never
  // move focus (see its onMouseDown), so choosing a row does not trip either.
  const leaves = (e: FocusEvent<HTMLDivElement>, within: HTMLElement | null) =>
    !(e.relatedTarget instanceof Node && within?.contains(e.relatedTarget))
  const onFieldBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (leaves(e, e.currentTarget)) setOpen(false)
  }
  const onWrapBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (leaves(e, wrapRef.current)) {
      setOpen(false)
      setExpanded(false)
    }
  }

  const hasHighlight = () => wrapRef.current?.querySelector('[cmdk-item][aria-selected="true"]') != null

  // Runs before cmdk's own handler (it calls this first and skips its keys when the
  // event is defaulted).
  const onCommandKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== inputRef.current) return
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault()
      setOpen(true)
      return
    }
    if (e.key === 'Enter' && !e.nativeEvent.isComposing && model.hasQuery && !hasHighlight()) {
      e.preventDefault()
      model.runQuery(model.term)
      return
    }
    model.noteKey(e)
  }

  const onWrapKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape') return
    e.preventDefault()
    if (open) setOpen(false)
    else if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  }

  const closeField = () => {
    setOpen(false)
    setExpanded(false)
    iconRef.current?.focus()
  }

  return (
    <>
      <Button
        ref={iconRef}
        type="button"
        variant="ghost"
        size="icon"
        onClick={activate}
        aria-label={t('header.search_documents')}
        aria-expanded={expanded}
        data-testid="header-search-open"
        className="wide:hidden"
      >
        <Search className="h-4 w-4 text-muted-foreground rtl:-scale-x-100" aria-hidden />
      </Button>

      <div
        ref={wrapRef}
        data-testid="header-search"
        data-expanded={expanded || undefined}
        onBlur={onWrapBlur}
        onKeyDown={onWrapKeyDown}
        className={cn(
          // Below `wide` it exists only while in use, laid over the whole header row.
          expanded ? 'absolute inset-0 z-10 flex items-center gap-2 bg-background px-4 shell:px-6' : 'hidden',
          'wide:relative wide:inset-auto wide:z-auto wide:flex wide:w-[200px] wide:bg-transparent wide:p-0 xl:w-[260px]',
        )}
      >
        <Command
          shouldFilter={false}
          // Ctrl+K is ours (it focuses the field); cmdk would also read it as "up".
          vimBindings={false}
          label={t('header.search_documents')}
          className="flex min-w-0 flex-1"
          value={model.active}
          onValueChange={model.setActive}
          onKeyDown={onCommandKeyDown}
          onBlur={onFieldBlur}
        >
          <div
            data-testid="header-search-bar"
            // A click on the icon or the hint still lands in the field.
            onMouseDown={(e) => {
              if (e.target === inputRef.current) return
              e.preventDefault()
              inputRef.current?.focus()
            }}
            className={cn(
              'flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md border border-input bg-outline-bg ps-3 pe-3 shadow-xs transition-shadow',
              'focus-within:border-ring focus-within:ring-1 focus-within:ring-ring focus-within:shadow-focus-halo',
              'wide:pe-1.5',
            )}
          >
            <Search className="h-4 w-4 shrink-0 text-muted-foreground rtl:-scale-x-100" aria-hidden />
            <Command.Input
              ref={inputRef}
              value={q}
              onValueChange={(v) => {
                setQ(v)
                setOpen(true)
              }}
              onFocus={() => setOpen(true)}
              onClick={() => setOpen(true)}
              // Home and End move the caret in a text field; cmdk would read them as
              // "first / last option". Stopping them here keeps both its handler and
              // the default.
              onKeyDown={(e) => {
                if (e.key === 'Home' || e.key === 'End') e.stopPropagation()
              }}
              // Auto direction follows what is typed (spec 9.6). While empty it must
              // not: an empty `dir=auto` field resolves to LTR, which would push the
              // Arabic placeholder away from the search icon on an RTL page.
              dir={q === '' ? undefined : 'auto'}
              placeholder={t('header.search_documents')}
              className="h-full min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
              data-testid="header-search-input"
            />
            {/* dir=ltr: the chord re-ordered under RTL (QA SD-07); a keyboard
                shortcut is always LTR. Announced by nothing: the field's name is
                enough, and a hint to a shortcut means nothing on a phone. */}
            <Kbd aria-hidden="true" dir="ltr" className="hidden select-none wide:inline-flex">
              {shortcutLabel('K')}
            </Kbd>
          </div>

          {open && (
            <div
              data-testid="search-dropdown"
              // Keeps focus in the field while the pointer works the list (a click on
              // a non-focusable row would otherwise blur it and close the dropdown).
              onMouseDown={(e) => e.preventDefault()}
              className={cn(
                'absolute inset-x-0 top-full z-10 overflow-hidden border-y bg-popover text-popover-foreground shadow-lg',
                'wide:inset-x-auto wide:start-0 wide:mt-1.5 wide:min-w-full wide:w-[min(560px,calc(100%_+_290px))]',
                'wide:rounded-[12px] wide:border',
              )}
            >
              <Command.List
                // A scrolling box with no tabbable child is itself a tab stop in current
                // Chromium: Tab from the field would land on the list and keep the dropdown
                // open. The field drives the list (aria-activedescendant); the list is not a stop.
                tabIndex={-1}
                className="max-h-[calc(100dvh-5rem)] scroll-pb-10 overflow-y-auto p-2 wide:max-h-96"
                data-testid="search-dropdown-list"
              >
                <SearchResults model={model} />
              </Command.List>
              <SearchStatus model={model} />
            </div>
          )}
        </Command>

        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={closeField}
          aria-label={t('actions.close')}
          data-testid="header-search-close"
          className="shrink-0 wide:hidden"
        >
          <X className="h-4 w-4" aria-hidden />
        </Button>
      </div>
    </>
  )
}
