import { describe, it, expect } from 'vitest'
import enCommon from '../../../public/locales/en/common.json'
import arCommon from '../../../public/locales/ar/common.json'
import { LIFECYCLE_COLORS } from '@/components/dashboard/chartTheme'
import {
  LIFECYCLE_STATES,
  LIFECYCLE_TONE,
  isLegalHold,
  lifecycleColor,
  lifecycleLabel,
  lifecycleVariant,
  normalizeLifecycleState,
} from '../lifecycle'
import { lifecycleStateLabel } from '../formatters'
import { toneVar } from '../tones'

describe('lifecycle label map (spec section 5)', () => {
  it.each<[string | null, string | null, string]>([
    ['draft', 'draft', 'Draft'],
    ['LIFECYCLE_STATE_IN_REVIEW', 'in_review', 'In review'],
    ['LIFECYCLE_STATE_ACTIVE', 'active', 'Approved'],
    ['Active', 'active', 'Approved'],
    ['published', 'active', 'Approved'],
    ['retained', 'retained', 'Retained'],
    ['legal_hold', 'legal_hold', 'Legal hold'],
    ['something_new', 'unknown', 'Something new'],
    ['constructor', 'unknown', 'Constructor'],
    ['', null, '\u2014'],
    ['LIFECYCLE_STATE_UNSPECIFIED', null, '\u2014'],
    [null, null, '\u2014'],
  ])('%j normalises to %j and reads %j', (raw, normalized, label) => {
    expect(normalizeLifecycleState(raw)).toBe(normalized)
    expect(lifecycleLabel(raw)).toBe(label)
    // formatters.lifecycleStateLabel is the same function, not a second map.
    expect(lifecycleStateLabel(raw)).toBe(label)
  })

  it('treats undefined like null', () => {
    expect(normalizeLifecycleState(undefined)).toBeNull()
    expect(lifecycleLabel(undefined)).toBe('\u2014')
  })

  it('lists the eight states in the order the spec draws them', () => {
    expect([...LIFECYCLE_STATES]).toEqual([
      'draft', 'in_review', 'active', 'superseded', 'retained', 'archived', 'disposed', 'legal_hold',
    ])
  })

  it('gives each state its dot tone', () => {
    expect(LIFECYCLE_TONE).toEqual({
      draft: 'muted',
      in_review: 'chart-5',
      active: 'chart-2',
      superseded: 'chart-3',
      retained: 'chart-1',
      archived: 'chart-4',
      disposed: 'destructive',
      legal_hold: 'foreground',
    })
  })

  it('colours the ring exactly like the badge dot, for every state', () => {
    for (const s of LIFECYCLE_STATES) {
      expect(lifecycleColor(s)).toBe(toneVar(LIFECYCLE_TONE[s]))
      expect(LIFECYCLE_COLORS[s]).toBe(toneVar(LIFECYCLE_TONE[s]))
    }
    expect(Object.keys(LIFECYCLE_COLORS).sort()).toEqual([...LIFECYCLE_STATES].sort())
  })

  it('colours the ring from the wire form too, and falls back to the border colour', () => {
    expect(lifecycleColor('LIFECYCLE_STATE_ACTIVE')).toBe('var(--chart-2)')
    expect(lifecycleColor('quarantined')).toBe('var(--border)')
    expect(lifecycleColor('constructor')).toBe('var(--border)')
    expect(lifecycleColor('')).toBe('var(--border)')
  })

  it('has a label for every state in both catalogues, and Arabic never says معتمد or اعتماد', () => {
    for (const s of LIFECYCLE_STATES) {
      expect((enCommon.lifecycle as Record<string, string>)[s]).toBeTruthy()
      expect((arCommon.lifecycle as Record<string, string>)[s]).toBeTruthy()
    }
    expect(enCommon.lifecycle.active).toBe('Approved')
    expect(arCommon.lifecycle.active).toBe('موافق عليه')
    for (const value of Object.values(arCommon.lifecycle)) {
      expect(value).not.toContain('معتمد')
      expect(value).not.toContain('اعتماد')
    }
  })
})

describe('lifecycleVariant', () => {
  // The API sends the raw proto enum. Passing that straight to <Badge
  // variant={…}> matches no variant key, so the badge silently falls back
  // to its default grey and the status colour is lost.
  it('normalises the raw proto enum the API actually sends', () => {
    expect(lifecycleVariant('LIFECYCLE_STATE_DRAFT')).toBe('draft')
    expect(lifecycleVariant('LIFECYCLE_STATE_IN_REVIEW')).toBe('in_review')
    expect(lifecycleVariant('LIFECYCLE_STATE_ACTIVE')).toBe('active')
  })

  it('accepts the short form too, which REST endpoints pre-strip', () => {
    expect(lifecycleVariant('draft')).toBe('draft')
    expect(lifecycleVariant('active')).toBe('active')
  })

  it('is case-insensitive', () => {
    expect(lifecycleVariant('Draft')).toBe('draft')
  })

  it('falls back to a neutral variant for unknown or missing states', () => {
    expect(lifecycleVariant(undefined)).toBe('secondary')
    expect(lifecycleVariant('')).toBe('secondary')
    expect(lifecycleVariant('LIFECYCLE_STATE_UNSPECIFIED')).toBe('secondary')
    expect(lifecycleVariant('something_new')).toBe('secondary')
  })
})

describe('isLegalHold', () => {
  it.each(['legal_hold', 'LIFECYCLE_STATE_LEGAL_HOLD', 'Legal_Hold'])('is true for the hold state as %j', (raw) => {
    expect(isLegalHold(raw)).toBe(true)
  })

  it.each(['active', 'LIFECYCLE_STATE_ACTIVE', 'something_new', '', 'LIFECYCLE_STATE_UNSPECIFIED', null, undefined])(
    'is false for %j',
    (raw) => {
      expect(isLegalHold(raw)).toBe(false)
    },
  )
})
