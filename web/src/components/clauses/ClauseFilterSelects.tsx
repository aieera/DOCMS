import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import type { Clause } from '@/api/clauses'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/shadcn/select'
import { cn } from '@/lib/cn'
import { NO_JURISDICTION, navCounts } from './clauseFilters'
import type { ClauseNavFilter } from './ClauseFilterNav'

// Radix can't hold an empty option value, so the "All …" clear row uses this sentinel, which is
// mapped back to "no filter" on change and never leaves this file.
const ALL_FILTER = '__all__'

interface ClauseFilterSelectsProps extends Pick<ClauseNavFilter, 'jurisdiction' | 'tag'> {
  /** The whole loaded library: the options are the values in it. */
  clauses: Clause[]
  /** The complete filter after a change; the other select's value is kept. */
  onChange: (next: ClauseNavFilter) => void
  className?: string
}

/**
 * The jurisdiction and tag filters as two selects, for the screens that have no filter column. Each
 * is named for what it filters ("Jurisdiction", "Tag") and shows its value; "All …" is the clear row.
 */
export function ClauseFilterSelects({ clauses, jurisdiction, tag, onChange, className }: ClauseFilterSelectsProps) {
  const { t } = useTranslation('common')
  const counts = useMemo(() => navCounts(clauses), [clauses])

  const change = (next: ClauseNavFilter) => {
    const out: ClauseNavFilter = {}
    if (next.jurisdiction) out.jurisdiction = next.jurisdiction
    if (next.tag) out.tag = next.tag
    onChange(out)
  }

  return (
    <div data-testid="clause-filter-selects" className={cn('flex flex-wrap gap-2.5', className)}>
      <FilterSelect
        value={jurisdiction}
        onChange={(v) => change({ jurisdiction: v, tag })}
        options={counts.jurisdictions.map((j) => j.value)}
        placeholder={t('clauses.all_jurisdictions')}
        label={t('clauses.jurisdiction')}
        optionLabel={(v) => (v === NO_JURISDICTION ? t('clauses.no_jurisdiction') : <span dir="auto">{v}</span>)}
      />
      <FilterSelect
        value={tag}
        onChange={(v) => change({ jurisdiction, tag: v })}
        options={counts.tags.map((x) => x.value)}
        placeholder={t('clauses.all_tags')}
        label={t('clauses.tag_filter')}
        optionLabel={(v) => <span dir="auto">{v}</span>}
      />
    </div>
  )
}

function FilterSelect({
  value,
  onChange,
  options,
  placeholder,
  label,
  optionLabel,
}: {
  value: string | undefined
  onChange: (v: string | undefined) => void
  options: string[]
  placeholder: string
  /** The filter's name (the trigger shows its value): "Jurisdiction", "Tag". */
  label: string
  optionLabel: (v: string) => React.ReactNode
}) {
  // A filter from an old link can name a value no clause has now; Radix shows an empty trigger for a
  // value it has no item for, so the value gets an item of its own.
  const all = value && !options.includes(value) ? [...options, value] : options
  return (
    <Select value={value || ALL_FILTER} onValueChange={(v) => onChange(v === ALL_FILTER ? undefined : v)}>
      <SelectTrigger aria-label={label} className="w-auto min-w-[150px] flex-1">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_FILTER}>{placeholder}</SelectItem>
        {all.map((o) => (
          <SelectItem key={o} value={o}>
            {optionLabel(o)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
