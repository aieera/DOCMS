import { Check } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { extOf, type ExplorerItem } from '@/components/explorer/explorerItem'
import { useExplorer } from '@/components/explorer/ExplorerProvider'
import { ItemContextMenu } from '@/components/explorer/ItemContextMenu'
import { ItemTypeTile, SuggestionFlag, WormFlag } from '@/components/explorer/ItemParts'
import { useItemInteractions } from '@/components/explorer/useItemInteractions'
import { isolate } from '@/lib/bidi'
import { cn } from '@/lib/cn'
import { formatFileSize } from '@/lib/formatters'

/**
 * A tile of the Tiles view: one `role="option"` of FileTiles' listbox, the same item a row of
 * Details is. It selects, opens, drags, takes drops (a folder) and anchors the context menu through
 * the one `useItemInteractions` hook. It owns its roving tab stop (`active`) and tells the selection
 * when it takes focus, which is what a closed context menu, or a dialog opened from it, hands focus
 * back to.
 *
 * The checkbox in the corner is a picture of one (deviation 11): a focusable control inside an
 * option fails axe `nested-interactive`. A pointer click on it toggles the item (Shift: the range);
 * Ctrl/⌘+Space is the keyboard's way. `data-item-control` keeps its clicks from being item clicks.
 *
 * `posInSet` and `setSize` number the option inside a windowed list, where most tiles are not in the
 * DOM to be counted.
 */
export function FileTile({
  item,
  active,
  selected,
  posInSet,
  setSize,
}: {
  item: ExplorerItem
  active: boolean
  selected: boolean
  posInSet?: number
  setSize?: number
}) {
  const { t } = useTranslation('common')
  const { selection } = useExplorer()
  const { setNodeRef, props, className } = useItemInteractions(item)
  const ext = extOf(item)
  // With anything selected, every checkbox shows, so the next click can add to the selection.
  const showBox = selected || selection.selected.size > 0

  return (
    <ItemContextMenu item={item}>
      <div
        {...props}
        ref={setNodeRef}
        role="option"
        aria-selected={selected}
        aria-posinset={posInSet}
        aria-setsize={setSize}
        tabIndex={active ? 0 : -1}
        onFocus={() => selection.setActive(item.key)}
        className={cn(
          'group/tile relative flex min-w-0 flex-col items-center gap-2 rounded-[10px] border border-transparent px-2.5 pt-[18px] pb-3 text-center transition-colors',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
          selected ? 'border-foreground/[0.22] bg-selected' : 'hover:bg-muted/60',
          className,
        )}
      >
        <span
          aria-hidden="true"
          data-item-control=""
          onClick={(e) => {
            e.stopPropagation()
            selection.toggle(item.key, e.shiftKey)
          }}
          className={cn(
            'absolute start-2 top-2 flex h-4 w-4 items-center justify-center rounded-[4px] border shadow-xs transition-opacity duration-150 motion-reduce:transition-none',
            selected ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-outline-bg',
            showBox ? 'opacity-100' : 'opacity-0 group-hover/tile:opacity-100 group-focus-visible/tile:opacity-100',
          )}
        >
          {selected && <Check className="h-3 w-3" />}
        </span>

        <ItemTypeTile item={item} size={52} />

        <span className="flex max-w-full items-center justify-center gap-1">
          <span dir="auto" title={isolate(item.name)} className={cn('min-w-0 truncate text-sm leading-5', selected && 'font-medium')}>
            {item.name}
          </span>
          <WormFlag item={item} />
          <SuggestionFlag item={item} />
        </span>

        <span dir="auto" className="max-w-full truncate text-xs leading-4 text-muted-foreground">
          {item.kind === 'folder' ? (
            t('explorer.status.items', { count: item.itemCount })
          ) : (
            <>
              {ext && (
                <>
                  <span dir="ltr">{ext}</span>
                  {' · '}
                </>
              )}
              {formatFileSize(item.size)}
            </>
          )}
        </span>
      </div>
    </ItemContextMenu>
  )
}
