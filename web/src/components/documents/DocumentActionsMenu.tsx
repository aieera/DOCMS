import { Fragment, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { MoreVertical, MoreHorizontal } from 'lucide-react'

import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/shadcn/dropdown-menu'
import {
  ContextMenu, ContextMenuTrigger, ContextMenuContent, ContextMenuItem,
  ContextMenuSeparator,
} from '@/components/ui/shadcn/context-menu'
import { Button } from '@/components/ui/shadcn/button'

import { useDocumentActions, type DocumentActionItem, type DocumentMenuCommand } from './useDocumentActions'

import type { Document } from '@/types/api'

export type { DocumentMenuCommand }

/**
 * A surface-specific action appended after the shared core actions
 * (e.g. "Compare with…", which only makes sense on the detail page).
 * Kept as data so both the dropdown and the context menu render it
 * through the same path as everything else.
 *
 * It runs once the menu has finished closing (see `afterMenuClose`), so it
 * may open a dialog or an overlay of its own and focus comes back to where
 * the menu was opened from. An action that opens neither sets `opensDialog: false`.
 */
export interface ExtraAction {
  key: string
  label: string
  icon: ReactNode
  onSelect: () => void
  /**
   * The action opens a dialog or an overlay (the default). It then runs through `afterMenuClose`.
   * Pass `false` for an action that does not (it runs at once, like a navigation or a toggle).
   */
  opensDialog?: boolean
}

interface BaseProps {
  doc: Document
  /**
   * Opens the document viewer. When provided, an "Open" item is added
   * to the top of the menu so users have a discoverable single-action
   * way to open a file (the card itself only opens on double-click).
   */
  onOpen?: () => void
  /**
   * Positions the ⋯ trigger wrapper. Default suits grid tiles
   * (top-end corner); list rows pass a vertically-centered anchor so
   * the trigger lands in the row's trailing gutter. Only used by
   * variant="card".
   */
  triggerClassName?: string
  /**
   * Hands the items that stand for a host command (`DocumentMenuCommand`: rename, move, download,
   * share, delete) to the host instead of opening this menu's own dialog or running its own call.
   * The host decides what runs, on which items, and whether a rule blocks it, so a legal-hold hint
   * is the host's to give (these items carry none of their own). Left out, every item runs on its
   * own, as it does on a card and on the document page. The other items (copy, protect, task,
   * manage access, and the extras) keep their dialogs either way.
   */
  onCommand?: (cmd: DocumentMenuCommand) => void
  /** Items to append after the core actions, before the delete group. */
  extraActions?: ExtraAction[]
  /**
   * Core action keys to omit. Used by surfaces that already offer the
   * action as a dedicated control (the detail header has a labelled
   * Download button, so it hides the menu's duplicate).
   */
  hideActions?: string[]
}

/**
 * Where the menu shows up:
 * - 'card' (default) wraps `children` with a secondary-click context
 *   menu and floats the ⋯ trigger over the tile.
 * - 'inline' renders the trigger on its own, in flow — for toolbars like
 *   the document detail header and the explorer's command bar, which have
 *   no card surface to wrap. It renders nothing when no action is left.
 * - 'context' renders only the secondary-click menu around `children`, which
 *   must be one element that forwards its props and ref (a `<tr>`, a tile):
 *   no trigger, no wrapper element of its own, so it can sit inside a table body.
 *
 * BUG-15: the detail header used to hand-roll its own four-item menu
 * (Share / Compare / Manage access / Create task) with no rename,
 * move, copy or delete. Reusing this component there is what keeps
 * the two surfaces from drifting apart again. The item list and
 * every dialog it opens live in exactly one place, `useDocumentActions`,
 * which the viewer's More menu reads too; this component only draws the
 * items as a card, an inline kebab or a secondary-click menu.
 */
type Props = BaseProps & (
  | { variant?: 'card'; children?: ReactNode }
  | { variant: 'context'; children: ReactNode }
  | { variant: 'inline'; children?: undefined }
)

export function DocumentActionsMenu({
  doc,
  children,
  onOpen,
  triggerClassName,
  variant = 'card',
  onCommand,
  extraActions,
  hideActions,
}: Props) {
  const { t } = useTranslation('common')
  const { items, dialogs } = useDocumentActions(doc, {
    onOpen,
    onCommand,
    hideActions,
    extraActions: extraActions?.map(({ key, icon, ...rest }): DocumentActionItem => ({ id: key, iconNode: icon, ...rest })),
  })

  // A held item is `disabled` and carries its reason in `description`. It does not use Radix's
  // `disabled` prop: disabled items lose pointer-events, so the user couldn't click to discover
  // WHY. Instead we keep it clickable and toast the reason. It is visually dimmed so the
  // affordance still reads as "inert". An item that opens a dialog was already wrapped by the hook
  // to wait for the menu to close (so the dialog gives focus back to the kebab, or to the row a
  // context menu was opened on, instead of dropping it on <body>).
  const handleSelect = (it: DocumentActionItem) => {
    if (it.disabled) {
      if (it.description) toast.message(it.description)
      return
    }
    it.onSelect?.()
  }

  const itemClass = (it: DocumentActionItem) =>
    [it.destructive ? 'text-destructive focus:text-destructive' : '', it.disabled ? 'opacity-60' : '']
      .filter(Boolean)
      .join(' ')

  const renderIcon = (it: DocumentActionItem) => {
    const Icon = it.icon
    return Icon ? <Icon className="h-4 w-4" /> : it.iconNode
  }

  const renderDropdownItems = () => items.map((it) => (
    <Fragment key={it.id}>
      {it.separatorBefore && <DropdownMenuSeparator />}
      <DropdownMenuItem
        onSelect={() => handleSelect(it)}
        className={itemClass(it)}
        aria-disabled={!!it.disabled}
        data-testid={`document-action-${it.id}`}
      >
        {renderIcon(it)}<span>{it.label}</span>
      </DropdownMenuItem>
    </Fragment>
  ))

  const renderContextItems = () => items.map((it) => (
    <Fragment key={it.id}>
      {it.separatorBefore && <ContextMenuSeparator />}
      <ContextMenuItem
        onSelect={() => handleSelect(it)}
        className={itemClass(it)}
        aria-disabled={!!it.disabled}
        data-testid={`document-context-action-${it.id}`}
      >
        {renderIcon(it)}<span>{it.label}</span>
      </ContextMenuItem>
    </Fragment>
  ))

  const dropdown = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          // inline: the KebabMenu look (32px, muted horizontal ellipsis) for rows and the command
          // bar. card: the vertical ellipsis over a tile.
          size={variant === 'inline' ? 'icon-sm' : 'icon'}
          className={
            variant === 'inline'
              ? 'text-muted-foreground'
              // 40% opacity always, 100% on hover/focus — gives the
              // affordance a discoverable visual anchor even before
              // hover, instead of the previous hover-only reveal.
              : 'h-7 w-7 opacity-40 transition-opacity hover:opacity-100 focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100'
          }
          // The card body is itself a navigable link. Stop bubbling
          // so opening the menu doesn't also navigate. NO
          // preventDefault here: Radix composes the trigger's click
          // handler with checkForDefaultPrevented, so preventing
          // default killed keyboard (Enter/Space) opening — pointer
          // still worked via pointerdown, masking the bug.
          onClick={(e) => e.stopPropagation()}
          aria-label={t('explorer.menu.doc_actions')}
          data-testid={`document-actions-trigger-${doc.id}`}
        >
          {variant === 'inline'
            ? <MoreHorizontal aria-hidden="true" />
            : <MoreVertical className="h-4 w-4" />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56" data-testid="document-actions-menu">
        {renderDropdownItems()}
      </DropdownMenuContent>
    </DropdownMenu>
  )

  // Every action hidden: nothing to open, so nothing to draw.
  if (items.length === 0) return variant === 'inline' ? null : <>{children}</>

  if (variant === 'inline') {
    return (
      <>
        {dropdown}
        {dialogs}
      </>
    )
  }

  const contextMenu = (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent data-testid="document-context-menu">
        {renderContextItems()}
      </ContextMenuContent>
    </ContextMenu>
  )

  // The explorer's rows and tiles: the context menu around the element it was given, and the
  // dialogs beside it. No wrapper element, so a <tr> can sit directly in a <tbody>.
  if (variant === 'context') {
    return (
      <>
        {contextMenu}
        {dialogs}
      </>
    )
  }

  return (
    <div className="group relative">
      {contextMenu}

      <div className={triggerClassName ?? 'absolute end-2 top-2'}>{dropdown}</div>

      {dialogs}
    </div>
  )
}
