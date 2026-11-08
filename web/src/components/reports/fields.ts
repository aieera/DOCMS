import type { TFunction } from 'i18next'

import i18n from '@/i18n'
import { getMimeTypeLabel } from '@/lib/formatters'
import { lifecycleLabel } from '@/lib/lifecycle'
import { dimensionLabel } from '@/lib/reportFormat'
import { formatBucket, timeGrain } from './timeBuckets'

// The report builder's field and dataset names (pkg/analytics/registry.go) as people read them
// (QA #11: "Workspace id", "Mime type", "Total size bytes" were the API names, sentence-cased).
// Keys, not copy, each written out so a reader can grep for it.
const FIELD_LABEL: Record<string, string> = {
  document_class: 'reports.field.document_class',
  doc_type: 'reports.field.doc_type',
  lifecycle_state: 'reports.field.lifecycle_state',
  mime_type: 'reports.field.mime_type',
  region_pin: 'reports.field.region_pin',
  workspace_id: 'reports.field.workspace_id',
  created_by: 'reports.field.created_by',
  created_day: 'reports.field.created_day',
  created_month: 'reports.field.created_month',
  status: 'reports.field.status',
  priority: 'reports.field.priority',
  assignee_id: 'reports.field.assignee_id',
  count: 'reports.field.count',
  total_size_bytes: 'reports.field.total_size_bytes',
  avg_size_bytes: 'reports.field.avg_size_bytes',
}

// The count is named after what the dataset counts ("Documents", not "Count").
const COUNT_OF: Record<string, string> = {
  documents: 'reports.count_of.documents',
  versions: 'reports.count_of.versions',
  tasks: 'reports.count_of.tasks',
}

// The two document fields that read alike (QA #11): what each one is.
const FIELD_HINT: Record<string, string> = {
  doc_type: 'reports.field_hint.doc_type',
  document_class: 'reports.field_hint.document_class',
}

// The item types a document row stores (`documents.doc_type`, migration 000078: file, note, wiki),
// named for people (QA #11 leftover: the chart and the table showed the stored values).
const DOC_TYPE_VALUE: Record<string, string> = {
  file: 'reports.doc_type_value.file',
  note: 'reports.doc_type_value.note',
  wiki: 'reports.doc_type_value.wiki',
}

const DATASET_LABEL: Record<string, string> = {
  documents: 'reports.dataset_name.documents',
  versions: 'reports.dataset_name.versions',
  tasks: 'reports.dataset_name.tasks',
}

/** A field the catalogue does not know yet, readable rather than raw ("new_field" → "New field"). */
const humanize = (name: string) => {
  const words = name.replace(/_/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export function fieldLabel(name: string, t: TFunction, dataset?: string): string {
  if (name === 'count' && dataset && COUNT_OF[dataset]) return t(COUNT_OF[dataset])
  const key = FIELD_LABEL[name]
  return key ? t(key) : humanize(name)
}

export function fieldHint(name: string, t: TFunction): string | undefined {
  const key = FIELD_HINT[name]
  return key ? t(key) : undefined
}

export function datasetLabel(name: string, t: TFunction): string {
  const key = DATASET_LABEL[name]
  return key ? t(key) : humanize(name)
}

/**
 * One grouping value as the chart, the table and the tiles show it: a month as "Sep 2026", a MIME
 * type as its format name, a lifecycle state as its label, an item type as its name ("Wiki page"),
 * the empty bucket as "(uncategorized)". An item type the catalogue does not know stays as stored.
 * The CSV export keeps the raw values.
 */
export function formatDimensionValue(dimension: string, value: unknown): string {
  const raw = dimensionLabel(value)
  if (value == null || String(value).trim() === '') return raw
  const grain = timeGrain(dimension)
  if (grain) return formatBucket(raw, grain)
  if (dimension === 'mime_type') return getMimeTypeLabel(raw)
  if (dimension === 'lifecycle_state') return lifecycleLabel(raw)
  if (dimension === 'doc_type' && DOC_TYPE_VALUE[raw]) return i18n.t(DOC_TYPE_VALUE[raw], { ns: 'common' })
  return raw
}
