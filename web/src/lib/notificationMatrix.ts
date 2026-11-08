// What the notification matrix shows and what a save sends. services/notification/internal/service/
// decide.go is the rule this mirrors: an event's enabled rows win; with none, enabled `*` rows apply;
// with neither, in-app and push are on. `PUT /matrix` replaces every row of the user.
import { CHANNELS, EVENT_TYPES, type Channel, type PrefCell } from '@/api/notification-prefs'

export const MATRIX_EVENTS = EVENT_TYPES

export const DEFAULT_ON_CHANNELS: ReadonlySet<Channel> = new Set<Channel>(['in_app', 'push'])

export type CellKey = `${string}::${Channel}`
export type MatrixEdits = ReadonlyMap<CellKey, CellValue>

export interface CellValue {
  is_enabled: boolean
  digest_enabled: boolean
}

const WILDCARD = '*'
const OFF: CellValue = { is_enabled: false, digest_enabled: false }

export function cellKey(event: string, channel: Channel): CellKey {
  return `${event}::${channel}`
}

function splitKey(key: CellKey): { event: string; channel: Channel } {
  const at = key.lastIndexOf('::')
  return { event: key.slice(0, at), channel: key.slice(at + 2) as Channel }
}

function sameCell(a: CellValue | undefined, b: CellValue): boolean {
  return a?.is_enabled === b.is_enabled && a.digest_enabled === b.digest_enabled
}

const hasEnabledRow = (rows: PrefCell[], event: string) => rows.some((r) => r.event_type === event && r.is_enabled)
const rowOf = (rows: PrefCell[], event: string, channel: Channel) =>
  rows.find((r) => r.event_type === event && r.channel === channel)

/** The row when there is one; otherwise what the server would do for a cell without a row. */
export function displayedCell(loaded: PrefCell[], event: string, channel: Channel): CellValue {
  const row = rowOf(loaded, event, channel)
  if (row) return { is_enabled: row.is_enabled, digest_enabled: row.digest_enabled }
  if (hasEnabledRow(loaded, event)) return OFF
  if (hasEnabledRow(loaded, WILDCARD)) {
    const wildcard = rowOf(loaded, WILDCARD, channel)
    return wildcard?.is_enabled ? { is_enabled: true, digest_enabled: wildcard.digest_enabled } : OFF
  }
  return { is_enabled: DEFAULT_ON_CHANNELS.has(channel), digest_enabled: false }
}

/**
 * The body of `PUT /matrix`: every loaded row unchanged, then each edit as an explicit row, `false`
 * included (DEF-07: an explicit false is what keeps emitter consent from switching it back on).
 *
 * An edited event with no enabled row of its own is living on the default or on `*` rows, and its
 * first enabled row ends both. So what it shows on goes in as explicit rows first: without that,
 * turning email on would silently stop in-app and push, and turning push off alone would not stick.
 */
export function buildMatrixSave(loaded: PrefCell[], edits: MatrixEdits): PrefCell[] {
  const cells = new Map<CellKey, PrefCell>(loaded.map((row) => [cellKey(row.event_type, row.channel), row]))

  const editedEvents = new Set([...edits.keys()].map((key) => splitKey(key).event))
  editedEvents.forEach((event) => {
    if (hasEnabledRow(loaded, event)) return
    for (const channel of CHANNELS) {
      const key = cellKey(event, channel)
      const shown = displayedCell(loaded, event, channel)
      if (shown.is_enabled && !cells.has(key)) cells.set(key, { event_type: event, channel, ...shown })
    }
  })

  edits.forEach((value, key) => {
    const { event, channel } = splitKey(key)
    cells.set(key, { ...cells.get(key), event_type: event, channel, ...value })
  })

  // An edited event the edits leave with no enabled row is on the default again, which the server
  // applies over explicit false rows too (decide.go). What the screen shows on for it goes in as rows:
  // with email, its only enabled row, off and push off, In SeDoc is written on and push stays off
  // (T13 New Minor 1). The screen reads the same before and after.
  const saved = [...cells.values()]
  editedEvents.forEach((event) => {
    if (hasEnabledRow(saved, event)) return
    for (const channel of CHANNELS) {
      const key = cellKey(event, channel)
      const shown = displayedCell(saved, event, channel)
      if (shown.is_enabled && !cells.has(key)) cells.set(key, { event_type: event, channel, ...shown })
    }
  })

  return [...cells.values()]
}

/**
 * The edits that change something: a cell switched and switched back is no edit. One that matches
 * `loaded` still counts when the others would move its cell: with an event's last enabled channel
 * off, in-app comes back on, so an explicit off for it is a real choice.
 */
export function realEdits(loaded: PrefCell[], edits: MatrixEdits): MatrixEdits {
  const real = new Map(
    [...edits].filter(([key, value]) => {
      const { event, channel } = splitKey(key)
      return !sameCell(value, displayedCell(loaded, event, channel))
    }),
  )
  const preview = buildMatrixSave(loaded, real)
  edits.forEach((value, key) => {
    const { event, channel } = splitKey(key)
    if (!sameCell(value, displayedCell(preview, event, channel))) real.set(key, value)
  })
  return real
}

/** The edits left after a save: `current` less what the save carried. An edit made meanwhile stays. */
export function editsAfterSave(current: MatrixEdits, sent: MatrixEdits): MatrixEdits {
  return new Map([...current].filter(([key, value]) => !sameCell(sent.get(key), value)))
}
