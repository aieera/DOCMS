import { useTranslation } from 'react-i18next'

import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/shadcn/select'
import { cn } from '@/lib/cn'

interface AskScopeSelectProps {
  value: string
  /** What the trigger shows for `value` (the workspace name, or "All workspaces"). */
  label: string
  /** The value that means "every workspace" (Radix cannot hold an empty value). */
  allValue: string
  workspaces: ReadonlyArray<{ id: string; name: string }>
  onChange: (value: string) => void
  disabled: boolean
  /** The trigger's width and place in its row. */
  className?: string
  /** Id of the line that says why the select is locked. */
  describedBy?: string
}

/** Where a new Ask chat searches: every workspace, or one. Labelled "Search in". */
export function AskScopeSelect({
  value, label, allValue, workspaces, onChange, disabled, className, describedBy,
}: AskScopeSelectProps) {
  const { t } = useTranslation('common')
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger
        className={cn('w-auto min-w-0', className)}
        aria-label={t('ask.scope_label')}
        aria-describedby={describedBy}
        data-testid="ask-scope"
      >
        {/* The label, not Radix's item lookup: a locked scope can name a workspace not in the list.
            A box of its own, so a Latin name in an Arabic UI is cut at its end, not at its start. */}
        <SelectValue><bdi className="block truncate">{label}</bdi></SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={allValue}>{t('ask.all_workspaces')}</SelectItem>
        {workspaces.map((w) => (
          <SelectItem key={w.id} value={w.id}><bdi>{w.name}</bdi></SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
