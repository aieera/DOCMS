import { useId } from 'react'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { FileText } from 'lucide-react'

import { fileKindColor } from '@/components/ui/FileIcon'
import { isolate } from '@/lib/bidi'
import { cn } from '@/lib/cn'
import { formatPageRefs, lastSection, type SourceGroup } from './citations'
import { kindFromTitle } from './kindFromTitle'

const CHIP_CLASS =
  'inline-flex h-7 max-w-full items-center gap-1.5 overflow-hidden rounded-md border border-border bg-outline-bg px-2.5 text-xs font-medium text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
const LIT_CLASS = 'border-primary bg-primary/10'

export interface CitationChipsProps {
  /** The sources the answer cites (`groupSources` over `citedCitations`, QA #2), one chip each. */
  sources: SourceGroup[]
  /** The id of chip `i`, so a [n] in the text can move focus to it. */
  chipId: (i: number) => string
  /** The chip a [n] just pointed at, if any. */
  highlighted: number | null
}

/**
 * The sources of an answer. A chip is a way in: it links to the cited document when its workspace is
 * known (chunks embedded before `workspace_id` was returned stay unlinked rather than pointing
 * somewhere wrong). An unlinked chip is a span that can still take focus from its [n].
 */
export function CitationChips({ sources, chipId, highlighted }: CitationChipsProps) {
  const { t } = useTranslation('common')
  const labelId = useId()
  if (sources.length === 0) return null
  return (
    <div className="flex flex-col gap-2">
      <p id={labelId} className="text-xs font-medium text-muted-foreground">{t('ask.sources')}</p>
      <ul aria-labelledby={labelId} className="flex flex-wrap gap-1.5">
        {sources.map((g, i) => {
          const lit = highlighted === i
          return (
            <li key={g.id} className="max-w-full">
              {g.workspaceId ? (
                <Link
                  id={chipId(i)}
                  to="/workspaces/$workspaceId/documents/$documentId"
                  params={{ workspaceId: g.workspaceId, documentId: g.id }}
                  className={cn(CHIP_CLASS, 'hover:bg-accent', lit && LIT_CLASS)}
                  title={t('ask.open_source', { title: isolate(g.title) })}
                  data-highlighted={lit || undefined}
                >
                  <ChipBody source={g} lit={lit} />
                </Link>
              ) : (
                <span
                  id={chipId(i)}
                  tabIndex={-1}
                  className={cn(CHIP_CLASS, lit && LIT_CLASS)}
                  title={g.title}
                  data-highlighted={lit || undefined}
                >
                  <ChipBody source={g} lit={lit} />
                </span>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

// The {' '} are not laid out in the flex row. They keep the parts apart in the accessible name and
// in copied text ("[1] Vendor.pdf p. 3", not "[1]Vendor.pdfp. 3").
function ChipBody({ source, lit }: { source: SourceGroup; lit: boolean }) {
  const { t } = useTranslation('common')
  const pages = formatPageRefs(source.pages, t('ask.list_sep'))
  const reference = pages
    ? t(pages.kind === 'p' ? 'ask.citation_page' : 'ask.citation_pages', { pages: pages.text })
    : lastSection(source.sectionPath ?? '')
  return (
    <>
      <FileText
        className="h-3.5 w-3.5 shrink-0"
        style={{ color: fileKindColor(kindFromTitle(source.title)) }}
        aria-hidden
      />
      <bdi dir="ltr" className="shrink-0 font-semibold">[{source.markers.join(', ')}]</bdi>{' '}
      <bdi className="min-w-0 max-w-[260px] truncate">{source.title}</bdi>{' '}
      {reference && (
        <bdi
          className={cn(
            'font-normal',
            !lit && 'text-muted-foreground', // Full-strength text on the highlight's tint.
            pages ? 'shrink-0' : 'min-w-0 max-w-[160px] truncate',
          )}
        >
          {reference}
        </bdi>
      )}
    </>
  )
}
