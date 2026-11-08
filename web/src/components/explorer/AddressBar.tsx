import { Fragment, useState, type ReactNode } from 'react'
import { ArrowUp, ChevronRight, Folder, FolderTree as FolderTreeIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { DroppableFolder, type DropData } from '@/components/explorer/dnd'
import { useExplorer } from '@/components/explorer/ExplorerProvider'
import { FolderTree } from '@/components/explorer/FolderTree'
import { DirectionalIcon } from '@/components/shared/DirectionalIcon'
import { KebabMenu } from '@/components/ui/KebabMenu'
import { SearchInput } from '@/components/ui/SearchInput'
import { Button } from '@/components/ui/shadcn/button'
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/shadcn/sheet'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/shadcn/tooltip'
import { isolate } from '@/lib/bidi'

// The explorer card's first band (spec §3.2): Back, Forward and Up, the folder path (its crumbs
// are drop targets), and the folder search. It reads everything through `useExplorer()`. Up to
// 1280px the folder tree is not beside the list: a "Show folders" button comes first and opens the
// same tree in a sheet (the sheet is not a drop target; the crumbs are the way up by drag).

/** The search field's id: the provider's last place to put focus (it holds the same literal). */
export const EXPLORER_SEARCH_ID = 'explorer-search'

/**
 * A path folded to fit: up to four segments stay as they are (`hidden` empty, `tail` the rest);
 * longer ones keep the first (the workspace) and the last two, and the middle goes to `hidden`.
 * `segments` holds at least one.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function foldPath<T>(segments: T[]): { head: T; hidden: T[]; tail: T[] } {
  if (segments.length <= 4) return { head: segments[0], hidden: [], tail: segments.slice(1) }
  return { head: segments[0], hidden: segments.slice(1, -2), tail: segments.slice(-2) }
}

/** One step of the path: `id` is null for the workspace root. */
type Segment = { id: string | null; name: string }

function Separator() {
  return <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground rtl:-scale-x-100" />
}

/**
 * Back, Forward and Up. A button that cannot act is `aria-disabled` and ignores activation, never
 * natively `disabled`: the one a click has just made unavailable (Up, once it has taken you to the
 * workspace root) keeps keyboard focus instead of dropping it on <body>. The dim look is opacity and
 * cursor only, so the focus ring stays visible (the Trash and Tasks controls do the same).
 */
function NavButton({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick(): void; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="rounded-lg aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-transparent"
          aria-label={label}
          aria-disabled={disabled || undefined}
          onClick={() => {
            if (!disabled) onClick()
          }}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

export function AddressBar() {
  const { t } = useTranslation('common')
  const { search, data, history, view, listRef } = useExplorer()
  const [foldersOpen, setFoldersOpen] = useState(false)

  // The crumbs and Up wait for what they are built from: the folder lists, and the chain of
  // ancestors (a walk up the parents today, the server's field once it sends one). Until then the
  // path is the open folder alone, rather than a path that skips folders.
  const ready = !data.isFoldersLoading && !data.isAncestorsLoading
  const inFolder = search.folder !== undefined || data.folder !== undefined
  const root: Segment = { id: null, name: data.workspace?.name || t('explorer.files') }
  const segments: Segment[] = !inFolder
    ? [root]
    : (() => {
        // A folder that cannot be opened has no name to show.
        const current: Segment = { id: data.folder?.id ?? search.folder ?? '', name: data.folder?.name ?? (data.folderFailure ? '—' : '') }
        return ready ? [root, ...data.ancestors.map((a) => ({ id: a.id, name: a.name })), current] : [current]
      })()

  const { head, hidden, tail } = foldPath(segments)
  const shown = [head, ...tail]
  // The workspace root stands for its root folder, whose id the drop needs.
  const targetOf = (seg: Segment): DropData => (seg.id === null ? { root: true, folderId: data.rootFolder?.id ?? null } : { folderId: seg.id })
  const keyOf = (seg: Segment) => seg.id ?? ':root'

  const folderName = data.cwdName || t('explorer.files')
  const searchLabel = t('explorer.nav.search', { folder: isolate(folderName) })

  return (
    <div className="flex min-h-[52px] flex-wrap items-center gap-2 border-b px-3">
      <Sheet open={foldersOpen} onOpenChange={setFoldersOpen}>
        <Tooltip>
          <TooltipTrigger asChild>
            <SheetTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="rounded-lg min-[1281px]:hidden"
                aria-label={t('explorer.nav.folders')}
              >
                <FolderTreeIcon aria-hidden="true" />
              </Button>
            </SheetTrigger>
          </TooltipTrigger>
          <TooltipContent>{t('explorer.nav.folders')}</TooltipContent>
        </Tooltip>
        {/* The tree owns its padding; its top clears the sheet's close button. */}
        <SheetContent side="start" width={300} padded={false} aria-describedby={undefined}>
          <SheetTitle className="sr-only">{t('explorer.tree.folders')}</SheetTitle>
          <FolderTree className="h-full w-full border-e-0 pt-12" onPicked={() => setFoldersOpen(false)} />
        </SheetContent>
      </Sheet>

      <div className="flex shrink-0 items-center gap-0.5">
        <NavButton label={t('explorer.nav.back')} disabled={!history.canBack} onClick={history.back}>
          <DirectionalIcon name="ArrowLeft" />
        </NavButton>
        <NavButton label={t('explorer.nav.forward')} disabled={!history.canForward} onClick={history.forward}>
          <DirectionalIcon name="ArrowRight" />
        </NavButton>
        <NavButton label={t('explorer.nav.up')} disabled={!history.canUp || data.isAncestorsLoading} onClick={history.up}>
          {/* Up is vertical: it never mirrors. */}
          <ArrowUp aria-hidden="true" />
        </NavButton>
      </div>

      <nav
        aria-label={t('explorer.nav.path')}
        className="flex h-9 min-w-0 flex-1 items-center gap-0.5 overflow-hidden whitespace-nowrap rounded-lg border border-input bg-outline-bg ps-2.5 pe-1 shadow-xs"
      >
        <Folder aria-hidden="true" className="me-1 size-4 shrink-0 text-muted-foreground" />
        {shown.map((seg, i) => {
          const last = i === shown.length - 1
          // A long name is cut by the field: the full one stays reachable.
          const title = seg.name ? isolate(seg.name) : undefined
          const crumb = (
            <Button
              type="button"
              variant="ghost"
              dir="auto"
              title={title}
              className="h-[26px] min-w-0 max-w-[12rem] rounded-md px-1.5 text-sm font-normal text-muted-foreground hover:text-foreground"
              onClick={(e) => {
                // The crumb that was pressed becomes the open folder's name (no longer a button), and
                // a focused element that leaves the page drops focus on <body>: hand it to the list.
                const hadFocus = document.activeElement === e.currentTarget
                history.go(seg.id)
                if (hadFocus) listRef.current?.focus()
              }}
            >
              <span className="truncate">{seg.name}</span>
            </Button>
          )
          return (
            <Fragment key={keyOf(seg)}>
              {last ? (
                <span aria-current="location" dir="auto" title={title} className="min-w-0 truncate px-1.5 text-sm font-medium">
                  {seg.name}
                </span>
              ) : seg.id === null && !data.rootFolder ? (
                // The root folder is not known (its list failed): a drop has nowhere to land, and a ring would say it has.
                crumb
              ) : (
                <DroppableFolder target={targetOf(seg)} className="flex min-w-0">
                  {crumb}
                </DroppableFolder>
              )}
              {!last && <Separator />}
              {i === 0 && hidden.length > 0 && (
                <>
                  <KebabMenu
                    size="sm"
                    label={t('explorer.nav.path_more')}
                    items={hidden.map((h) => ({ id: `path-${keyOf(h)}`, label: isolate(h.name), onSelect: () => history.go(h.id) }))}
                  />
                  <Separator />
                </>
              )}
            </Fragment>
          )
        })}
      </nav>

      {/* Its own row from 800px down; the padding sits out here so the icon centres on the field. */}
      <div className="w-[260px] flex-none max-[800px]:order-last max-[800px]:w-full max-[800px]:max-w-none max-[800px]:pb-2">
        <SearchInput
          id={EXPLORER_SEARCH_ID}
          label={searchLabel}
          placeholder={searchLabel}
          value={search.q ?? ''}
          onChange={view.setQuery}
          debounceMs={300}
          className="w-full max-[800px]:max-w-none"
        />
      </div>
    </div>
  )
}
