import i18n from '@/i18n'
import { toneVar, type DotTone } from './tones'

/**
 * The one lifecycle label map (spec SP1 section 5). Wire values never change;
 * this decides what a state is called and which tone its dot takes. Every
 * badge, filter chip, legend and chart ring reads from here.
 */
export const LIFECYCLE_STATES = [
  'draft',
  'in_review',
  'active',
  'superseded',
  'retained',
  'archived',
  'disposed',
  'legal_hold',
] as const

export type LifecycleState = (typeof LIFECYCLE_STATES)[number]

const PREFIX = /^lifecycle_state_/i

/** A membership test on the array, so a raw value like "constructor" never matches an object's inherited keys. */
function isKnown(key: string): key is LifecycleState {
  return (LIFECYCLE_STATES as readonly string[]).includes(key)
}

/**
 * Folds the two wire shapes (the proto enum `LIFECYCLE_STATE_DRAFT` and the
 * REST short form `draft`) into one key. The legacy `published` is `active`.
 * An empty or UNSPECIFIED state is `null` (nothing to show); a state this
 * build does not know is `'unknown'`.
 */
export function normalizeLifecycleState(raw: string | null | undefined): LifecycleState | 'unknown' | null {
  if (raw == null) return null
  const key = raw.replace(PREFIX, '').trim().toLowerCase()
  if (key === '' || key === 'unspecified') return null
  if (key === 'published') return 'active'
  return isKnown(key) ? key : 'unknown'
}

/**
 * Whether `state` is the legal-hold state, in either wire shape. The one rule for "this
 * document is frozen": a raw `=== 'legal_hold'` misses the proto enum `LIFECYCLE_STATE_LEGAL_HOLD`
 * the API actually sends.
 */
export function isLegalHold(state: string | null | undefined): boolean {
  return normalizeLifecycleState(state) === 'legal_hold'
}

export const LIFECYCLE_TONE: Readonly<Record<LifecycleState, DotTone>> = {
  draft: 'muted',
  in_review: 'chart-5',
  active: 'chart-2',
  superseded: 'chart-3',
  retained: 'chart-1',
  archived: 'chart-4',
  disposed: 'destructive',
  legal_hold: 'foreground',
}

/**
 * The label for a state: the catalogue's `lifecycle.<state>` for a known one,
 * a sentence-cased version of the raw value for one this build does not know
 * (the UI never shows a SHOUTY_SNAKE string), and an em dash for none.
 */
export function lifecycleLabel(state: string | null | undefined): string {
  const key = normalizeLifecycleState(state)
  if (key === null) return '—'
  if (key === 'unknown') {
    const words = (state as string).replace(PREFIX, '').replace(/_/g, ' ').trim().toLowerCase()
    return words.charAt(0).toUpperCase() + words.slice(1)
  }
  return i18n.t(`lifecycle.${key}`, { ns: 'common' })
}

/**
 * The CSS colour for a state in a chart (ring segment, legend dot): the same
 * token as the badge dot, so the two always agree. An unknown or missing state
 * takes the neutral border colour.
 */
export function lifecycleColor(state: string): string {
  const key = normalizeLifecycleState(state)
  return key === null || key === 'unknown' ? 'var(--border)' : toneVar(LIFECYCLE_TONE[key])
}

/**
 * Badge variant for a document's lifecycle state.
 *
 * The document API sends the raw proto enum (`LIFECYCLE_STATE_DRAFT`),
 * while `Badge`'s variants are keyed on the short form (`draft`). Passing
 * the wire value straight through matches no variant, so the badge falls
 * back to its default grey and the status colour silently disappears —
 * which is the whole signal this screen is built around.
 */
const VARIANTS = ['draft', 'in_review', 'active', 'superseded', 'archived', 'disposed'] as const

export type LifecycleVariant = (typeof VARIANTS)[number] | 'secondary'

export function lifecycleVariant(state: string | undefined): LifecycleVariant {
  if (!state) return 'secondary'
  const key = state.toLowerCase().replace(/^lifecycle_state_/, '')
  return (VARIANTS as readonly string[]).includes(key) ? (key as LifecycleVariant) : 'secondary'
}
