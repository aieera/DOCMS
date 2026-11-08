import { describe, it, expect, afterEach } from 'vitest'
import i18n from 'i18next'

import arCommon from '../../../../public/locales/ar/common.json'
import { datasetLabel, fieldHint, fieldLabel, formatDimensionValue } from '../fields'

const t = () => i18n.getFixedT(null, 'common')

afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('fieldLabel (QA #11: no raw field names)', () => {
  it.each([
    ['workspace_id', 'Workspace'],
    ['mime_type', 'File format'],
    ['region_pin', 'Storage region'],
    ['total_size_bytes', 'Total size'],
    ['avg_size_bytes', 'Average size'],
    ['doc_type', 'Item type'],
    ['document_class', 'Document class'],
    ['created_month', 'Month created'],
    ['created_day', 'Day created'],
    ['assignee_id', 'Assignee'],
    ['lifecycle_state', 'Lifecycle state'],
  ])('%s → %s', (name, label) => {
    expect(fieldLabel(name, t())).toBe(label)
  })

  it('names the count after what the dataset counts', () => {
    expect(fieldLabel('count', t(), 'documents')).toBe('Documents')
    expect(fieldLabel('count', t(), 'tasks')).toBe('Tasks')
    expect(fieldLabel('count', t(), 'versions')).toBe('Versions')
    expect(fieldLabel('count', t())).toBe('Count')
  })

  it('falls back to a readable form of a field it does not know', () => {
    expect(fieldLabel('new_field_name', t())).toBe('New field name')
  })

  it('reads in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.changeLanguage('ar')
    expect(fieldLabel('workspace_id', t())).toBe('مساحة العمل')
    expect(datasetLabel('documents', t())).toBe('المستندات')
  })
})

describe('fieldHint (QA #11: Item type vs Document class)', () => {
  it('explains the two look-alike fields and nothing else', () => {
    expect(fieldHint('doc_type', t())).toBe('Whether the item is a file, a note or a wiki page')
    expect(fieldHint('document_class', t())).toBe('The category automatic classification gave the document, such as invoice or contract')
    expect(fieldHint('mime_type', t())).toBeUndefined()
  })
})

describe('datasetLabel', () => {
  it('names the datasets and falls back for an unknown one', () => {
    expect(datasetLabel('documents', t())).toBe('Documents')
    expect(datasetLabel('audit_events', t())).toBe('Audit events')
  })
})

describe('formatDimensionValue', () => {
  it('formats time buckets, file formats and lifecycle states; keeps other values; names the empty bucket', () => {
    expect(formatDimensionValue('created_month', '2026-09')).toBe('Sep 2026')
    expect(formatDimensionValue('mime_type', 'application/pdf')).toBe('PDF')
    expect(formatDimensionValue('lifecycle_state', 'in_review')).toBe('In review')
    expect(formatDimensionValue('document_class', 'invoice')).toBe('invoice')
    expect(formatDimensionValue('document_class', '')).toBe('(uncategorized)')
    expect(formatDimensionValue('mime_type', '')).toBe('(uncategorized)')
  })

  // QA #11 leftover (review seat Y): the item types arrived as the stored values file/note/wiki.
  it('names the item types (doc_type) for people, and keeps a value it does not know', () => {
    expect(formatDimensionValue('doc_type', 'file')).toBe('File')
    expect(formatDimensionValue('doc_type', 'note')).toBe('Note')
    expect(formatDimensionValue('doc_type', 'wiki')).toBe('Wiki page')
    expect(formatDimensionValue('doc_type', 'whiteboard')).toBe('whiteboard')
    expect(formatDimensionValue('doc_type', '')).toBe('(uncategorized)')
  })

  it('names the item types in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.changeLanguage('ar')
    expect(formatDimensionValue('doc_type', 'file')).toBe('ملف')
    expect(formatDimensionValue('doc_type', 'note')).toBe('ملاحظة')
    expect(formatDimensionValue('doc_type', 'wiki')).toBe('صفحة ويكي')
  })
})
