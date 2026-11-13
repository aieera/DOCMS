import { useState } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { Command } from 'cmdk'
import { useTranslation } from 'react-i18next'
import { Search } from 'lucide-react'

import { useSearchShortcut } from '@/hooks/useSearchShortcut'
import { cn } from '@/lib/cn'
import { useUIStore } from '@/store/uiStore'
import { SearchResults, SearchStatus } from '@/components/search/SearchResults'
import { useSearchModel } from '@/components/search/useSearchModel'
import { Dialog, DialogOverlay, DialogPortal, DialogTitle } from '@/components/ui/shadcn/dialog'
import { Kbd } from '@/components/ui/shadcn/kbd'
import { useReturnFocus } from '@/components/ui/shadcn/use-return-focus'

// The command palette (spec SP1 8.2): one Radix Dialog around cmdk. Since the
// header search became a real field with its own dropdown (components/search/
// SearchCombobox.tsx), this centred dialog is mounted only where there is no
// header to type in: the bare shell (the document viewer). There Ctrl/Cmd+K and `/`
// open it; its open flag lives in the UI store.
//
// What it lists and what each row does is shared with the header dropdown
// (components/search/useSearchModel.ts, SearchResults.tsx).

export function CommandPalette() {
  const open = useUIStore((s) => s.commandPaletteOpen)
  const setOpen = useUIStore((s) => s.setCommandPaletteOpen)
  const toggle = useUIStore((s) => s.toggleCommandPalette)

  // Ctrl/Cmd+K toggles from anywhere, inputs included; `/` opens it outside a field.
  useSearchShortcut(toggle, () => setOpen(true))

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
  const setOpen = useUIStore((s) => s.setCommandPaletteOpen)

  // Mounted only while the palette is open, so a reopen starts from an empty
  // query and freshly read recents.
  const [q, setQ] = useState('')
  const close = () => setOpen(false)
  const model = useSearchModel({ q, enabled: true, onDone: close })

  return (
    <Command
      shouldFilter={false}
      label={t('palette.title')}
      className="flex flex-col"
      value={model.active}
      onValueChange={model.setActive}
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
        model.noteKey(e)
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

      <Command.List className="max-h-96 scroll-pb-10 overflow-y-auto p-2" data-testid="command-palette-list">
        <SearchResults model={model} />
      </Command.List>

      <SearchStatus model={model} />

      <div className="flex h-10 items-center justify-between gap-3 border-t px-3 text-xs text-muted-foreground">
        {/* Key hints mean nothing on a phone: shown from the shell breakpoint. */}
        <div className="hidden items-center gap-3 shell:flex">
          <Hint keys="↑↓" label={t('palette.hint_navigate')} />
          <Hint keys="↵" label={t('palette.hint_select')} />
          <Hint keys="Esc" label={t('palette.hint_close')} />
        </div>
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
