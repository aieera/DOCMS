import { useId } from 'react'
import { Copy, Download } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/shadcn/button'
import { Checkbox } from '@/components/ui/shadcn/checkbox'
import { copyText } from '@/lib/clipboard'
import { downloadText } from '@/lib/download'
import { notify } from '@/lib/notify'

interface RecoveryCodesListProps {
  codes: string[]
  saved: boolean
  onSavedChange: (saved: boolean) => void
}

/** The codes, the two ways to keep them, and the box that says they were kept. */
export function RecoveryCodesList({ codes, saved, onSavedChange }: RecoveryCodesListProps) {
  const { t } = useTranslation('common')
  const savedId = useId()

  const copyAll = async () => {
    try {
      await copyText(codes.join('\n'))
      notify.success(t('settings.recovery.copied'))
    } catch {
      notify.error(t('ask.copy_failed'))
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <ul
        data-testid="recovery-codes-list"
        dir="ltr"
        className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-lg border bg-muted p-3 text-sm"
      >
        {codes.map((code) => (
          // On the item: the Arabic font rule in globals.css matches every element, so the list's would not reach it.
          <li key={code} className="select-all font-mono">
            {code}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => void copyAll()}>
          <Copy aria-hidden="true" />
          {t('settings.recovery.copy_all')}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => downloadText(`${codes.join('\n')}\n`, 'sedoc-recovery-codes.txt')}
        >
          <Download aria-hidden="true" />
          {t('settings.totp.download')}
        </Button>
      </div>
      <div className="flex items-center gap-2">
        <Checkbox id={savedId} checked={saved} onCheckedChange={(next) => onSavedChange(next === true)} />
        <Label htmlFor={savedId} className="leading-5">
          {t('settings.totp.saved')}
        </Label>
      </div>
    </div>
  )
}
