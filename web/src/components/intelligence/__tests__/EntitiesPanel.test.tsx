// The Entities tab's empty state (QA 2026-11-04, finding 15). A document with nothing extracted
// yet says what will appear and when, not which pipelines run ("OCR + NER").
import { screen } from '@testing-library/react'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { listEntities, type Entity } from '@/api/ner'
import { EntitiesPanel } from '@/components/intelligence/EntitiesPanel'
import { HighlightedText } from '@/components/intelligence/HighlightedText'
import { entityConfidenceLabel } from '@/lib/entityConfidence'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { renderWithProviders } from '@/test/renderWithProviders'
import arCommon from '../../../../public/locales/ar/common.json'
import arDocuments from '../../../../public/locales/ar/documents.json'

vi.mock('@/api/ner', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/ner')>()),
  listEntities: vi.fn(),
}))

beforeEach(() => {
  vi.mocked(listEntities).mockResolvedValue({ entities: [], total: 0, limit: 500, offset: 0 })
})

afterEach(async () => {
  await i18n.changeLanguage('en')
})

const entity = (o: Partial<Entity>): Entity => ({
  id: 'e1', entity_type: 'party_name', entity_value: 'Acme', start_offset: 0, end_offset: 4,
  confidence: null, is_pii: false, source: 'spacy', detected_at: '2026-11-07T00:00:00Z', ...o,
})

// QA 2026-11-07: every entity read 90%, a constant the spaCy wrapper wrote. spaCy has no score, so
// there is no number to show, and null must not become "0%".
describe('entity confidence', () => {
  it('shows the score a producer gave', async () => {
    vi.mocked(listEntities).mockResolvedValue({
      entities: [entity({ entity_type: 'phone', entity_value: '+971558086462', confidence: 0.95, source: 'regex' })],
      total: 1, limit: 500, offset: 0,
    })
    renderWithProviders(<EntitiesPanel documentId="d1" versionId="v1" />)
    expect(await screen.findByText('95%')).toBeInTheDocument()
  })

  it('shows no number for an entity with no score', async () => {
    vi.mocked(listEntities).mockResolvedValue({ entities: [entity({})], total: 1, limit: 500, offset: 0 })
    renderWithProviders(<EntitiesPanel documentId="d1" versionId="v1" />)
    expect(await screen.findByText('Acme')).toBeInTheDocument()
    expect(screen.queryByText(/%$/)).toBeNull()
  })

  it('labels the UAE types the detectors emit', async () => {
    vi.mocked(listEntities).mockResolvedValue({
      entities: [
        entity({ id: 'a', entity_type: 'iban', entity_value: 'AE070331234567890123456', confidence: 0.99, source: 'regex', is_pii: true }),
        entity({ id: 'b', entity_type: 'trn', entity_value: '100123456700003', confidence: 0.95, source: 'regex', is_pii: true }),
        entity({ id: 'c', entity_type: 'emirates_id', entity_value: '784-1990-1234567-6', confidence: 0.97, source: 'regex', is_pii: true }),
      ],
      total: 3, limit: 500, offset: 0,
    })
    renderWithProviders(<EntitiesPanel documentId="d1" versionId="v1" />)
    for (const label of ['iban', 'trn', 'emirates_id']) {
      const chip = (await screen.findAllByText(label)).find((el) => el.tagName === 'SPAN')
      expect(chip?.className).toContain('rose')
    }
  })

  it.each([
    [0.95, '95%'],
    [0.5, '50%'],
    [0, '0%'],
    [null, null],
    [undefined, null],
  ])('entityConfidenceLabel(%s) is %s', (value, label) => {
    expect(entityConfidenceLabel(value)).toBe(label)
  })

  it('leaves the number out of the highlight tooltip when there is none', () => {
    const { rerender } = renderWithProviders(
      <HighlightedText text="Acme" entities={[entity({})]} />,
    )
    expect(screen.getByTestId('entity-mark-party_name')).toHaveAttribute('title', 'party_name · spacy')
    rerender(<HighlightedText text="Acme" entities={[entity({ confidence: 0.8, source: 'llm' })]} />)
    expect(screen.getByTestId('entity-mark-party_name')).toHaveAttribute('title', 'party_name · 80% · llm')
  })
})

describe('<EntitiesPanel> with nothing extracted', () => {
  it('says that names, dates and amounts will appear once processing finishes', async () => {
    renderWithProviders(<EntitiesPanel documentId="d1" versionId="v1" />)
    expect(await screen.findByText('Names, dates and amounts will appear here once processing finishes.')).toBeInTheDocument()
    expect(screen.queryByText(/OCR|NER/)).toBeNull()
  })

  it('is in Arabic when the language is, and has no axe violations in light, dark and RTL', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    for (const mode of AXE_MODES) {
      const r = renderWithProviders(inMode(<EntitiesPanel documentId="d1" versionId="v1" />, mode))
      expect(await screen.findByText(arDocuments.viewer.entities.empty)).toBeInTheDocument()
      await expectNoAxeViolations(r.container)
      r.unmount()
    }
  })
})

// QA 2026-11-07: "+971…" read "…971+" in Arabic. An entity value that mixes Arabic with a phone
// number keeps the number left to right as one unit.
describe('entity values in an RTL page', () => {
  it('holds the phone number inside an Arabic value left to right', async () => {
    document.documentElement.setAttribute('dir', 'rtl')
    vi.mocked(listEntities).mockResolvedValue({
      entities: [entity({ entity_type: 'party_name', entity_value: 'شركة أكمي +971 4 123 4567', end_offset: 24 })],
      total: 1, limit: 500, offset: 0,
    })
    renderWithProviders(<EntitiesPanel documentId="d1" versionId="v1" />)
    const value = await screen.findByText(/شركة أكمي/)
    expect(value.querySelector('bdi[dir="ltr"]')?.textContent).toBe('+971 4 123 4567')
    document.documentElement.removeAttribute('dir')
  })
})
