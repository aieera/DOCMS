import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import type { Clause } from '@/api/clauses'
import { Skeleton } from '@/components/ui/Skeleton'
import { SubNav, type SubNavItem } from '@/components/ui/SubNav'
import { Capable } from '@/lib/capabilities'
import { NO_JURISDICTION, navCounts, type NavCount } from './clauseFilters'

/** The filters the nav sets. A key is absent, never empty, when its filter is off. */
export type ClauseNavFilter = { jurisdiction?: string; tag?: string; category?: string }

const KEYS = ['category', 'jurisdiction', 'tag'] as const satisfies readonly (keyof ClauseNavFilter)[]

// SubNav wraps into a row below 800px for page-level filters; this column is a pane at every width.
const COLUMN = 'flex-col flex-nowrap'

const FRAME = 'flex w-[220px] shrink-0 flex-col gap-3 overflow-y-auto p-2'
const SKELETON_ITEMS = 5

interface ClauseFilterNavProps extends ClauseNavFilter {
  /** The whole loaded library: the counts beside each value are over all of it. */
  clauses: Clause[]
  /** The library has not loaded: five skeleton items stand in for the groups. */
  isLoading?: boolean
  /** The complete filter after a press: the other groups are kept, so filters combine (AND). */
  onChange: (next: ClauseNavFilter) => void
}

/**
 * The wide-screen filter column: "All clauses", then a group per kind (Categories while the backend
 * serves them, Jurisdictions, Tags). Pressing a value sets that group, pressing the pressed value
 * clears just that group, and "All clauses" clears everything.
 */
export function ClauseFilterNav({ clauses, isLoading = false, jurisdiction, tag, category, onChange }: ClauseFilterNavProps) {
  const { t } = useTranslation('common')
  const counts = useMemo(() => navCounts(clauses), [clauses])
  const current: ClauseNavFilter = { jurisdiction, tag, category }

  // The next filter with one group replaced (`undefined` clears it); the rest is kept, minus empties.
  const press = (key: keyof ClauseNavFilter, value: string | undefined) => {
    const next: ClauseNavFilter = {}
    for (const k of KEYS) {
      const v = k === key ? value : current[k]
      if (v) next[k] = v
    }
    onChange(next)
  }

  const group = (key: keyof ClauseNavFilter, heading: string, list: NavCount[]) => {
    if (list.length === 0) return null
    const items: SubNavItem[] = list.map(({ value, count }) => ({
      id: value,
      label: value === NO_JURISDICTION ? t('clauses.no_jurisdiction') : value,
      count,
      // A jurisdiction code, tag or category is what a person typed; "No jurisdiction" is ours.
      dir: value === NO_JURISDICTION ? undefined : 'auto',
      testId: `clause-nav-${key}-${value}`,
    }))
    return (
      <SubNav
        mode="filter"
        size="sm"
        idleTone="foreground"
        allowReselect
        aria-label={heading}
        heading={heading}
        className={COLUMN}
        data-testid={`clause-nav-${key}`}
        value={current[key] ?? null}
        onValueChange={(id) => press(key, id === current[key] ? undefined : id)}
        items={items}
      />
    )
  }

  const unfiltered = !jurisdiction && !tag && !category

  if (isLoading) {
    return (
      <nav aria-label={t('clauses.nav_label')} aria-busy="true" data-testid="clause-filter-nav" className={FRAME}>
        {Array.from({ length: SKELETON_ITEMS }, (_, i) => (
          <div key={i} aria-hidden="true" data-testid="clause-nav-skeleton">
            <Skeleton className="h-[34px] w-full" />
          </div>
        ))}
      </nav>
    )
  }

  return (
    <nav aria-label={t('clauses.nav_label')} data-testid="clause-filter-nav" className={FRAME}>
      <SubNav
        mode="filter"
        size="sm"
        idleTone="foreground"
        aria-label={t('clauses.nav_all')}
        className={COLUMN}
        data-testid="clause-nav-all"
        value={unfiltered ? 'all' : null}
        onValueChange={() => onChange({})}
        items={[{ id: 'all', label: t('clauses.nav_all'), testId: 'clause-nav-all-item' }]}
      />
      <Capable cap="clauses.category">{group('category', t('clauses.nav_categories'), counts.categories)}</Capable>
      {group('jurisdiction', t('clauses.nav_jurisdictions'), counts.jurisdictions)}
      {group('tag', t('clauses.nav_tags'), counts.tags)}
    </nav>
  )
}
