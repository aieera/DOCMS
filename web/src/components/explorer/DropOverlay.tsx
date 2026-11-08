import { Upload } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { isolate } from '@/lib/bidi'

/**
 * Covers the explorer card while files from the desktop are over it (`useDesktopDrop`). It is
 * decoration for the pointer: `aria-hidden` and never in the way of the drop itself. Keyboard users
 * add files with Upload.
 */
export function DropOverlay({ folderName }: { folderName: string }) {
  const { t } = useTranslation()
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-40 grid place-items-center bg-background/80 backdrop-blur-sm">
      <div className="flex flex-col items-center gap-3 rounded-[14px] border-2 border-dashed border-primary bg-card px-10 py-8 text-center">
        <span className="grid size-12 place-items-center rounded-full bg-primary text-primary-foreground">
          <Upload className="size-6" aria-hidden="true" />
        </span>
        <p className="text-base font-semibold text-foreground">{t('explorer.drop.title')}</p>
        <p className="max-w-xs text-sm text-muted-foreground">{t('explorer.drop.text', { folder: isolate(folderName) })}</p>
      </div>
    </div>
  )
}
