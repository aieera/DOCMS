// The note editor's save state and its Save button (owner decision 5): Saved, Saving…, Unsaved
// changes, Saved automatically at 10:42. The state is a live region, so a screen reader hears it
// change; the button is held (aria-disabled, never `disabled`, which would drop focus) while there
// is nothing new to save.
import { Save } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/shadcn/button'
import { cn } from '@/lib/cn'
import type { NoteSave } from './useNoteSave'

const HELD = 'aria-disabled:pointer-events-none aria-disabled:opacity-50 aria-disabled:shadow-none'

export function NoteSaveBar({ save, canEdit }: { save: NoteSave; canEdit: boolean }) {
  const { t } = useTranslation('documents')
  return (
    <div className="flex items-center gap-2">
      <span
        role="status"
        data-testid="note-save-status"
        data-state={save.view}
        className={cn('text-muted-foreground', save.view === 'unsaved' && 'text-warning-strong')}
      >
        {save.label}
      </span>
      {canEdit && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className={HELD}
          aria-disabled={!save.canSave || undefined}
          aria-keyshortcuts="Control+S Meta+S"
          onClick={() => {
            if (save.canSave) void save.save()
          }}
        >
          <Save aria-hidden />
          {t('viewer.note_save.save')}
        </Button>
      )}
    </div>
  )
}
