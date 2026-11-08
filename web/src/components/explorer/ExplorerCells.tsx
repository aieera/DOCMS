import type { CellContext } from '@tanstack/react-table'
import { useTranslation } from 'react-i18next'

import { LifecycleBadge } from '@/components/documents/LifecycleBadge'
import { extOf, type ExplorerItem } from '@/components/explorer/explorerItem'
import { useExplorer } from '@/components/explorer/ExplorerProvider'
import { ItemTypeTile, SuggestionFlag, WormFlag } from '@/components/explorer/ItemParts'
import { isolate } from '@/lib/bidi'
import { cn } from '@/lib/cn'
import { formatDate, formatFileSize } from '@/lib/formatters'

// The cells of the Details view's columns (`explorerColumns`). DataTable calls a column's `cell` as
// a component, so a cell function made on every render is a new component type each time and every
// cell would remount (losing focus, closing a menu). They are module-level components for that
// reason, and whatever they need that changes (the selection) they read from `useExplorer()`.

type Cell = CellContext<ExplorerItem, unknown>

/** The muted dash of a cell with nothing to say. */
function Dash() {
  return <span className="text-muted-foreground">—</span>
}

export function NameCell({ row }: Cell) {
  const { selection } = useExplorer()
  const item = row.original
  const selected = selection.selected.has(item.key)

  return (
    // w-0 min-w-full: a table cell is as wide as its widest unbroken content, so a long name would
    // push the other columns out of the list. A zero-width box that stretches to the cell adds
    // nothing to that measure, and `truncate` then has a width to cut at.
    <div className="flex w-0 min-w-full items-center gap-2.5">
      <ItemTypeTile item={item} size={28} />
      <span dir="auto" title={isolate(item.name)} className={cn('min-w-0 truncate text-sm leading-5', selected && 'font-medium')}>
        {item.name}
      </span>
      <WormFlag item={item} />
      <SuggestionFlag item={item} />
    </div>
  )
}

export function StatusCell({ row }: Cell) {
  const item = row.original
  return item.kind === 'file' ? <LifecycleBadge state={item.doc.lifecycle_state} size="sm" /> : <Dash />
}

export function ModifiedCell({ row }: Cell) {
  return <bdi className="whitespace-nowrap text-muted-foreground">{formatDate(row.original.modified)}</bdi>
}

export function TypeCell({ row }: Cell) {
  const { t } = useTranslation('common')
  const item = row.original
  const label = item.kind === 'folder' ? t('explorer.type_folder') : extOf(item) || '—'
  return (
    <span dir="ltr" className="text-xs text-muted-foreground">
      {label}
    </span>
  )
}

export function SizeCell({ row }: Cell) {
  const { t } = useTranslation('common')
  const item = row.original
  return (
    <span className="whitespace-nowrap text-muted-foreground">
      {item.kind === 'folder' ? t('explorer.status.items', { count: item.itemCount }) : formatFileSize(item.size)}
    </span>
  )
}
