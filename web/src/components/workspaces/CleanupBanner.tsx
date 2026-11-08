import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/shadcn/button'
import { isolateCount } from '@/lib/bidi'
import { formatNumber } from '@/lib/formatters'

// CleanupBanner — the admin maintenance line above the workspaces: how many
// empty folders the dry-run scan found, and the button that opens the confirm.
// EmptyFolderCleanup shows it only when `count` is above zero (it sat above the
// Trash table until QA 2026-11-04 #20).
//
// `truncated` means the scan stopped at its limit, so the true number is higher
// and the count prints as "200+". The count and its "+" are one interpolated
// figure (`{{figure}}`, isolated as LTR by `isolateCount`), which keeps
// the "+" next to the number in every language, also in an RTL
// sentence, instead of trailing the full stop. `count` stays in the options for
// the plural form; the Arabic one and two forms do not print a figure and take
// `{{plus}}` after the noun.
export function CleanupBanner(p: {
  count: number
  truncated: boolean
  busy: boolean
  onClean: () => void
}) {
  const { t } = useTranslation()
  return (
    <div
      data-testid="empty-folder-cleanup"
      className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-[10px] border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
    >
      <span>
        {t('trash.empty_folders_note', {
          count: p.count,
          figure: isolateCount(formatNumber(p.count), p.truncated),
          plus: p.truncated ? '+' : '',
        })}
      </span>
      <Button
        size="sm"
        variant="ghost"
        disabled={p.busy}
        onClick={p.onClean}
        data-testid="cleanup-empty-folders"
      >
        {p.busy ? t('trash.cleaning') : t('trash.clean_up')}
      </Button>
    </div>
  )
}
