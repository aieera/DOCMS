import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { FileText } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { ClauseMatchedDocument, ClauseVariation } from '@/api/clauses'
import { ErrorState } from '@/components/ui/ErrorState'
import { Button } from '@/components/ui/shadcn/button'
import { Skeleton } from '@/components/ui/Skeleton'
import { formatNumber } from '@/lib/formatters'
import { useClauseVariations } from './useClauseVariations'

/** How many documents "Used in" lists before "Show N more". */
const SHOWN = 5

function DocLink({ doc }: { doc: ClauseMatchedDocument }) {
  return (
    <Button asChild variant="ghost" size="sm" className="w-full justify-start px-2 font-normal">
      <Link
        to="/workspaces/$workspaceId/documents/$documentId"
        params={{ workspaceId: doc.workspace_id, documentId: doc.id }}
        title={doc.title}
      >
        <FileText aria-hidden className="text-chart-1" />
        <span dir="auto" className="min-w-0 truncate">
          {doc.title}
        </span>
      </Link>
    </Button>
  )
}

/** One wording found in documents: how many times, how close to the clause, a sample, and where. */
function VariationRow({ variation, docById }: { variation: ClauseVariation; docById: Map<string, ClauseMatchedDocument> }) {
  // The service lists a document id for every use, but only the documents that still exist have a page.
  const docs = variation.document_ids.flatMap((id) => docById.get(id) ?? [])
  const low = formatNumber(Math.round(variation.min_similarity * 100))
  const high = formatNumber(Math.round(variation.max_similarity * 100))
  return (
    <li className="rounded-lg border border-border/60 p-2.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{`${formatNumber(variation.occurrences)}×`}</span>
        {/* A range of figures reads left to right in either language. */}
        <span dir="ltr" className="text-muted-foreground">{`${low}–${high}%`}</span>
      </div>
      <p dir="auto" className="mt-1 line-clamp-2 text-muted-foreground">
        {variation.sample_text}
      </p>
      {docs.length > 0 && (
        <ul className="mt-1.5 flex flex-col gap-0.5">
          {docs.map((d) => (
            <li key={d.id}>
              <DocLink doc={d} />
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

/**
 * The documents a clause is used in and the wordings those uses took (ADR 0104 phase 4). It asks the
 * service itself, through the same query as the detail's meta line, and reports a failed read inline.
 * Mounted per clause (see `ClauseDetail`), so choosing another one folds the list again.
 */
export function ClauseUsage({ clauseId }: { clauseId: string }) {
  const { t } = useTranslation('common')
  const [revealed, setRevealed] = useState(false)
  const listRef = useRef<HTMLUListElement>(null)
  const { data, isError, isFetching, refetch } = useClauseVariations(clauseId)

  const docs = data?.documents
  const docById = useMemo(() => new Map((docs ?? []).map((d) => [d.id, d])), [docs])

  const failed = !data && isError && !isFetching
  const loading = !data && !failed
  const listed = docs ?? []
  // Gateway counts can arrive as strings.
  const total = Number(data?.total_documents) || 0
  const groups = data?.variations ?? []
  const shown = revealed ? listed : listed.slice(0, SHOWN)
  const hidden = listed.length - shown.length

  // The button that held focus has just gone: focus moves to the first document it brought in, or
  // it falls to the body and the next Tab skips the documents the reader asked for.
  useEffect(() => {
    if (revealed) listRef.current?.querySelectorAll('a')[SHOWN]?.focus()
  }, [revealed])

  let used: ReactNode
  if (loading) {
    used = (
      <div data-testid="clause-usage-loading" className="flex flex-col gap-2">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-4/5" />
      </div>
    )
  } else if (failed) {
    used = <ErrorState size="sm" message={t('clauses.used_in_error')} onRetry={() => void refetch()} />
  } else if (listed.length > 0) {
    used = (
      <>
        <ul ref={listRef} className="flex flex-col gap-0.5">
          {shown.map((d) => (
            <li key={d.id}>
              <DocLink doc={d} />
            </li>
          ))}
        </ul>
        {hidden > 0 && (
          <Button variant="ghost" size="sm" className="self-start px-2 font-normal" onClick={() => setRevealed(true)}>
            {t('clauses.used_in_more', { count: hidden })}
          </Button>
        )}
      </>
    )
  } else if (total > 0) {
    // An older service counts the documents but does not list them.
    used = <p className="text-sm text-muted-foreground">{t('clauses.used_in_count', { count: total })}</p>
  } else {
    used = <p className="text-sm text-muted-foreground">{t('clauses.no_uses')}</p>
  }

  return (
    <>
      <section aria-busy={loading || undefined} className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold leading-5">{t('clauses.used_in')}</h3>
        {used}
      </section>
      {groups.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold leading-5">{t('clauses.variations')}</h3>
          <ul className="flex flex-col gap-2">
            {groups.map((v) => (
              <VariationRow key={v.normalized_hash} variation={v} docById={docById} />
            ))}
          </ul>
        </section>
      )}
    </>
  )
}
