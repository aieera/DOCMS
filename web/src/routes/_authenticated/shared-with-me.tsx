import { useMemo, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { AlertTriangle, Inbox, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { PageLayout } from '@/components/layout/page-layout'
import { PeopleCard } from '@/components/shared-with-me/PeopleCard'
import { SharedTable } from '@/components/shared-with-me/SharedTable'
import { PageHeader } from '@/components/shared/PageHeader'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/EmptyState'
import { ErrorState } from '@/components/ui/ErrorState'
import { ResultSummary } from '@/components/ui/ResultSummary'
import { SearchInput } from '@/components/ui/SearchInput'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { Button } from '@/components/ui/shadcn/button'
import { LabeledSelect } from '@/components/ui/shadcn/select'
import { useSharedItems } from '@/hooks/useSharedItems'
import { formatNumber } from '@/lib/formatters'
import {
  ALL_PEOPLE,
  SHARED_DOC_CAP,
  filterSharedItems,
  listSharers,
  type SharedTab,
} from '@/lib/sharedItems'

// The id the Clear filters button finds the field by, to hand focus back to it.
const SEARCH_ID = 'shared-search'
const PERSON_SELECT_ID = 'shared-by'

// /shared-with-me: documents and folders other people shared with the viewer, as one
// newest-first table. The sources (grants plus a document fetch, and the folder list) are
// `useSharedItems`' business; this page draws what it reports and narrows it by type,
// name or workspace, and person. A folder row opens its workspace on `?folder=`.
function SharedWithMePage() {
  const { t } = useTranslation('common')
  const { items, counts, capped, isLoading, docsFailed, foldersFailed, bothFailed, retry } = useSharedItems()

  const [tab, setTab] = useState<SharedTab>('all')
  const [query, setQuery] = useState('')
  // `all` or a user id. The People card and the "Shared by" select both read and write it.
  const [pickedPerson, setPerson] = useState(ALL_PEOPLE)

  const people = useMemo(() => listSharers(items), [items])
  // A person who has since left the list (a refetch) is no filter at all, rather than a
  // select with no matching option and an empty table.
  const person = people.some((p) => p.id === pickedPerson) ? pickedPerson : ALL_PEOPLE

  const filtered = tab !== 'all' || query.trim() !== '' || person !== ALL_PEOPLE
  const visible = useMemo(() => filterSharedItems(items, { tab, query, person }), [items, tab, query, person])

  const clearFilters = () => {
    setTab('all')
    setQuery('')
    setPerson(ALL_PEOPLE)
    document.getElementById(SEARCH_ID)?.focus()
  }

  // ---- States -------------------------------------------------------------------------
  // `isLoading` holds until BOTH sources have settled once, while rows fill in as each one
  // does: skeletons only while nothing has arrived, and "nothing shared" only when settled.
  const showSkeleton = isLoading && items.length === 0
  // A source that failed has told us nothing: with no rows to show, the other source being
  // empty does not mean nothing is shared, so that is an error with Retry, never "Nothing
  // shared yet". (Rows already held, e.g. from a refetch that failed, stay on screen.)
  const sourceFailed = docsFailed || foldersFailed
  const failedEmpty = items.length === 0 && (bothFailed || (!isLoading && sourceFailed))
  const trueEmpty = !isLoading && !sourceFailed && items.length === 0 && !filtered
  // The banner qualifies rows that are on screen (or on their way): one source down, or both
  // down on a failed refetch that left the last good rows. With no rows it would sit above
  // the error state saying the same thing.
  const bannerMessage = failedEmpty
    ? null
    : docsFailed && foldersFailed
      ? t('shared.error')
      : docsFailed
        ? t('shared.partial_documents')
        : foldersFailed
          ? t('shared.partial_folders')
          : null

  // ---- Pieces -------------------------------------------------------------------------
  const allCount =
    counts.documents !== undefined && counts.folders !== undefined ? counts.documents + counts.folders : undefined

  // The same figures as the People card: Everyone counts every item.
  const personOptions = [
    {
      value: ALL_PEOPLE,
      label: (
        <>
          {t('shared.everyone')} <span className="tabular-nums text-muted-foreground">{formatNumber(items.length)}</span>
        </>
      ),
    },
    ...people.map((p) => ({
      value: p.id,
      label: (
        <>
          <bdi>{p.name}</bdi> <span className="tabular-nums text-muted-foreground">{formatNumber(p.count)}</span>
        </>
      ),
    })),
  ]

  const summaryText = capped
    ? t('shared.summary_capped', { count: SHARED_DOC_CAP })
    : filtered
      ? t('filters.showing', {
          shown: formatNumber(visible.length),
          total: t('filters.n_items', { count: items.length }),
        })
      : t('filters.n_items', { count: items.length })

  const toolbar = (
    <div className="flex flex-wrap items-center gap-3">
      <SegmentedControl<SharedTab>
        aria-label={t('shared.seg_label')}
        value={tab}
        onValueChange={setTab}
        data-testid="shared-segments"
        options={[
          { value: 'all', label: t('shared.seg_all'), count: allCount, testId: 'shared-seg-all' },
          { value: 'documents', label: t('shared.seg_documents'), count: counts.documents, testId: 'shared-seg-documents' },
          { value: 'folders', label: t('shared.seg_folders'), count: counts.folders, testId: 'shared-seg-folders' },
        ]}
      />
      <SearchInput
        id={SEARCH_ID}
        label={t('shared.search_label')}
        placeholder={t('shared.search_placeholder')}
        value={query}
        onChange={setQuery}
        className="flex-[1_1_220px] max-w-none shell:max-w-[320px]"
      />
      {/* The People card's job below 1320px, where the card is not drawn. */}
      {people.length > 0 && (
        <div className="flex items-center gap-2 min-[1320px]:hidden">
          <label htmlFor={PERSON_SELECT_ID} className="whitespace-nowrap text-sm text-muted-foreground">
            {t('shared.col_by')}
          </label>
          <LabeledSelect
            id={PERSON_SELECT_ID}
            value={person}
            onValueChange={setPerson}
            options={personOptions}
            placeholder={t('shared.everyone')}
            triggerClassName="w-[200px]"
          />
        </div>
      )}
      {/* Pushes the summary to the end of the row; below the shell breakpoint the toolbar
          wraps and the search takes the whole row, so there is no spacer to share it. */}
      <div className="hidden flex-1 shell:block" aria-hidden="true" />
      {!isLoading && (
        <ResultSummary placement="inline" filtered={filtered} onClearFilters={clearFilters}>
          {summaryText}
        </ResultSummary>
      )}
    </div>
  )

  const noMatch = (
    <EmptyState
      size="md"
      variant="plain"
      headingLevel={2}
      icon={<Search />}
      title={t('shared.no_match_title')}
      description={t('shared.no_match_text')}
      action={
        <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
          {t('filters.clear')}
        </Button>
      }
      data-testid="shared-no-match"
    />
  )

  const banner = bannerMessage ? (
    <Card
      role="alert"
      data-testid="shared-partial-banner"
      className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3.5 text-sm"
    >
      <span className="flex items-center gap-2">
        <AlertTriangle aria-hidden="true" className="h-4 w-4 shrink-0 text-destructive" />
        {bannerMessage}
      </span>
      <Button type="button" variant="ghost" size="sm" onClick={retry}>
        {t('actions.retry')}
      </Button>
    </Card>
  ) : null

  let content
  if (failedEmpty) {
    content = <ErrorState message={t('shared.error')} onRetry={retry} />
  } else if (trueEmpty) {
    content = (
      <EmptyState
        size="lg"
        headingLevel={2}
        icon={<Inbox />}
        title={t('shared.empty_title')}
        description={t('shared.empty_text')}
        data-testid="shared-empty"
      />
    )
  } else {
    // The People card sits after the main column in the DOM, so it lands at the inline end
    // (the left in Arabic). From 1320px; below that the select above does its job.
    content = (
      <div className="flex items-start gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          {toolbar}
          <SharedTable items={visible} isLoading={showSkeleton} emptyState={noMatch} />
        </div>
        {people.length > 0 && (
          <div className="hidden w-[300px] shrink-0 min-[1320px]:block">
            <PeopleCard people={people} total={items.length} value={person} onValueChange={setPerson} />
          </div>
        )}
      </div>
    )
  }

  return (
    <PageLayout
      header={
        <>
          <PageHeader title={t('shared.title')} description={t('shared.description')} />
          {banner}
        </>
      }
    >
      {content}
    </PageLayout>
  )
}

export const Route = createFileRoute('/_authenticated/shared-with-me')({
  component: SharedWithMePage,
})
