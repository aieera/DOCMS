import type { TFunction } from 'i18next'

import type { FacetBucket } from '@/types/api'
import { getMimeTypeLabel } from '@/lib/formatters'

/**
 * The document classes the intelligence service assigns (classify.py RULES + LLM_CLASSES) that
 * have a question of their own. Keys, not copy: the question follows a locale switch. Each key is
 * written out so a reader can grep for it.
 */
const CLASS_QUESTION: Record<string, string> = {
  invoice: 'ask.suggest.class.invoice',
  contract: 'ask.suggest.class.contract',
  report: 'ask.suggest.class.report',
  policy: 'ask.suggest.class.policy',
  resume: 'ask.suggest.class.resume',
  receipt: 'ask.suggest.class.receipt',
  letter: 'ask.suggest.class.letter',
  memo: 'ask.suggest.class.memo',
  form: 'ask.suggest.class.form',
  certificate: 'ask.suggest.class.certificate',
  specification: 'ask.suggest.class.specification',
  manual: 'ask.suggest.class.manual',
  correspondence: 'ask.suggest.class.correspondence',
}

const MAX = 4
const MAX_CLASS_QUESTIONS = 2

const byCount = (buckets: FacetBucket[] | undefined) =>
  [...(buckets ?? [])].filter((b) => b.value && Number(b.count) > 0).sort((a, b) => Number(b.count) - Number(a.count))

/**
 * The Ask page's suggested questions, built from what the reader can actually see (QA #15): the
 * `classification` (document class) and `doc_type` (MIME type) facets of a match-all search, which
 * is permission-filtered. It never names a kind of document the reader has none of. Without facets
 * (no documents yet, or the search failed) only questions that assume nothing are offered.
 */
export function buildSuggestions(
  facets: Record<string, FacetBucket[]> | undefined,
  t: TFunction,
): string[] {
  const out: string[] = [t('ask.examples.q1')]
  const classKeys = byCount(facets?.classification)
    .map((b) => CLASS_QUESTION[b.value.trim().toLowerCase()])
    .filter((k): k is string => k !== undefined)
  for (const key of [...new Set(classKeys)].slice(0, MAX_CLASS_QUESTIONS)) out.push(t(key))
  const topType = byCount(facets?.doc_type)[0]
  if (topType) out.push(t('ask.suggest.file_type', { type: getMimeTypeLabel(topType.value) }))
  for (const key of ['ask.suggest.recent', 'ask.suggest.summarize_recent']) {
    if (out.length < MAX) out.push(t(key))
  }
  return out.slice(0, MAX)
}
