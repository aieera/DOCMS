// The matrix rule (SP6 deviation 3, DEF-07), checked against services/notification decide.go: the
// default (in-app and push) applies only while an event has no enabled row, enabled `*` rows count
// as enabled rows, and `PUT /matrix` replaces every row.
import { describe, expect, it } from 'vitest'

import { CHANNELS, EVENT_TYPES, type Channel, type PrefCell } from '@/api/notification-prefs'

import {
  DEFAULT_ON_CHANNELS,
  MATRIX_EVENTS,
  buildMatrixSave,
  cellKey,
  displayedCell,
  editsAfterSave,
  realEdits,
  type CellKey,
  type CellValue,
} from '../notificationMatrix'

// The server's GET row, field for field (model/prefs.go PrefCell).
function row(event_type: string, channel: Channel, is_enabled: boolean, digest_enabled = false): PrefCell {
  return { tenant_id: 't-1', user_id: 'u-1', channel, event_type, is_enabled, digest_enabled }
}

const ON: CellValue = { is_enabled: true, digest_enabled: false }
const OFF: CellValue = { is_enabled: false, digest_enabled: false }

function edits(...entries: [string, Channel, CellValue][]): Map<CellKey, CellValue> {
  return new Map(entries.map(([event, channel, value]) => [cellKey(event, channel), value]))
}

const forEvent = (cells: PrefCell[], event: string) => cells.filter((c) => c.event_type === event)
const shape = (cells: PrefCell[]) =>
  Object.fromEntries(cells.map((c) => [c.channel, c.is_enabled]))

// Rows beyond the design canvas: the signature notices the server sends.
const EXTRA_ROWS = ['signature.completed', 'signature.cancelled']

describe('MATRIX_EVENTS', () => {
  it('is the API list, one list, in canvas order', () => {
    expect(MATRIX_EVENTS).toBe(EVENT_TYPES)
    expect((MATRIX_EVENTS as readonly string[]).filter((e) => !EXTRA_ROWS.includes(e))).toEqual([
      'comment.mention',
      'comment.reply',
      'task.mention',
      'task.assigned',
      'task.due_soon',
      'task.overdue',
      'task.completed',
      'workflow.step_assigned',
      'signature.requested',
      'document.shared',
      'document.version_uploaded',
    ])
  })

  it('holds the id the task service emits, not task.due (ADR 0086)', () => {
    expect(MATRIX_EVENTS).toContain('task.due_soon')
    expect(MATRIX_EVENTS).not.toContain('task.due')
  })

  it('defaults in-app and push on', () => {
    expect([...DEFAULT_ON_CHANNELS].sort()).toEqual(['in_app', 'push'])
  })
})

describe('displayedCell', () => {
  it('shows in-app and push on, the rest off, with no rows', () => {
    expect(CHANNELS.filter((ch) => displayedCell([], 'comment.reply', ch).is_enabled)).toEqual(['in_app', 'push'])
    expect(displayedCell([], 'comment.reply', 'email')).toEqual(OFF)
  })

  it('shows the row when there is one, its digest included', () => {
    const rows = [row('comment.reply', 'email', true, true), row('comment.reply', 'slack', false, true)]
    expect(displayedCell(rows, 'comment.reply', 'email')).toEqual({ is_enabled: true, digest_enabled: true })
    expect(displayedCell(rows, 'comment.reply', 'slack')).toEqual({ is_enabled: false, digest_enabled: true })
  })

  it('shows push off beside an enabled email row: the default no longer applies', () => {
    expect(displayedCell([row('comment.reply', 'email', true)], 'comment.reply', 'push')).toEqual(OFF)
  })

  it('keeps the default beside rows that are all off', () => {
    const rows = [row('comment.reply', 'email', false)]
    expect(displayedCell(rows, 'comment.reply', 'in_app')).toEqual(ON)
    expect(displayedCell(rows, 'comment.reply', 'push')).toEqual(ON)
  })

  it('reads an event from its own rows only', () => {
    expect(displayedCell([row('task.overdue', 'email', true)], 'comment.reply', 'push')).toEqual(ON)
  })

  describe('enabled * rows (PF-23)', () => {
    const star = [row('*', 'email', true, true)]

    it('count as enabled rows for that channel', () => {
      expect(displayedCell(star, 'comment.reply', 'email')).toEqual({ is_enabled: true, digest_enabled: true })
    })

    it('end the default, as they do in indexEnabledCells', () => {
      expect(displayedCell(star, 'comment.reply', 'in_app')).toEqual(OFF)
      expect(displayedCell(star, 'comment.reply', 'push')).toEqual(OFF)
    })

    it('step aside for an event with an enabled row of its own', () => {
      const rows = [...star, row('comment.reply', 'slack', true)]
      expect(displayedCell(rows, 'comment.reply', 'email')).toEqual(OFF)
      expect(displayedCell(rows, 'task.overdue', 'email')).toEqual({ is_enabled: true, digest_enabled: true })
    })

    it('count only while enabled', () => {
      expect(displayedCell([row('*', 'email', false)], 'comment.reply', 'in_app')).toEqual(ON)
      expect(displayedCell([row('*', 'email', false)], 'comment.reply', 'email')).toEqual(OFF)
    })
  })
})

describe('buildMatrixSave', () => {
  it('turning email off writes an explicit false row, and what the screen then shows on (DEF-07)', () => {
    const loaded = [row('comment.reply', 'email', true)]
    const out = buildMatrixSave(loaded, edits(['comment.reply', 'email', OFF]))
    expect(shape(forEvent(out, 'comment.reply'))).toEqual({ email: false, in_app: true, push: true })
  })

  // T13 re-review New Minor 1: an event that loses its last enabled row in this draft lives on the
  // default again, and the server applies that over explicit false rows (decide.go). So what the
  // screen shows on goes in as rows: In SeDoc on, Push off, and push really stops.
  it('email off then push off, from an email-only event, keeps In SeDoc as a row so push stays off', () => {
    const loaded = [row('comment.reply', 'email', true)]
    const out = buildMatrixSave(loaded, edits(['comment.reply', 'email', OFF], ['comment.reply', 'push', OFF]))
    expect(shape(forEvent(out, 'comment.reply'))).toEqual({ email: false, push: false, in_app: true })
    expect(displayedCell(out, 'comment.reply', 'in_app')).toEqual(ON)
    expect(displayedCell(out, 'comment.reply', 'push')).toEqual(OFF)
  })

  it('fills nothing when every channel the default would turn on is off by hand', () => {
    const out = buildMatrixSave([], edits(['comment.reply', 'in_app', OFF], ['comment.reply', 'push', OFF]))
    expect(shape(out)).toEqual({ in_app: false, push: false })
  })

  it('turning email on for an event with no rows keeps in-app and push delivering', () => {
    const out = buildMatrixSave([], edits(['comment.reply', 'email', ON]))
    expect(shape(out)).toEqual({ email: true, in_app: true, push: true })
  })

  it('turning push off alone sticks: in-app becomes an explicit true row', () => {
    const out = buildMatrixSave([], edits(['comment.reply', 'push', OFF]))
    expect(shape(out)).toEqual({ in_app: true, push: false })
  })

  it('leaves the loaded rows of other events as they came, unknown ones included', () => {
    const others = [
      row('task.overdue', 'email', true, true),
      row('*', 'slack', false),
      row('some.future_event', 'sms', true),
    ]
    const out = buildMatrixSave(others, edits(['comment.reply', 'email', ON]))
    others.forEach((r) => expect(out).toContainEqual(r))
  })

  it('adds nothing for an untouched event', () => {
    expect(forEvent(buildMatrixSave([], edits(['comment.reply', 'email', ON])), 'task.overdue')).toEqual([])
    expect(buildMatrixSave([row('task.overdue', 'email', false)], new Map())).toEqual([
      row('task.overdue', 'email', false),
    ])
  })

  it('carries digest_enabled', () => {
    const out = buildMatrixSave(
      [row('comment.reply', 'email', true)],
      edits(['comment.reply', 'email', { is_enabled: true, digest_enabled: true }]),
    )
    expect(forEvent(out, 'comment.reply')[0]).toMatchObject({ is_enabled: true, digest_enabled: true })
  })

  it('keeps an explicit false row when it fills in the default', () => {
    const out = buildMatrixSave([row('comment.reply', 'in_app', false)], edits(['comment.reply', 'email', ON]))
    expect(shape(out)).toEqual({ in_app: false, push: true, email: true })
  })

  it('writes one row per cell: an edit replaces the loaded row', () => {
    const out = buildMatrixSave([row('comment.reply', 'email', true)], edits(['comment.reply', 'email', OFF]))
    expect(out.filter((c) => c.channel === 'email')).toEqual([row('comment.reply', 'email', false)])
  })

  it('sends a new row with the server\'s field names and no others', () => {
    expect(buildMatrixSave([row('comment.reply', 'email', true)], edits(['comment.reply', 'slack', ON]))[1]).toEqual({
      event_type: 'comment.reply',
      channel: 'slack',
      is_enabled: true,
      digest_enabled: false,
    })
  })

  it('an event under an enabled * row keeps what it shows when edited (PF-23)', () => {
    const star = row('*', 'slack', true, true)
    const out = buildMatrixSave([star], edits(['comment.reply', 'email', ON]))
    expect(forEvent(out, 'comment.reply').map((c) => [c.channel, c.is_enabled, c.digest_enabled])).toEqual([
      ['slack', true, true],
      ['email', true, false],
    ])
    expect(out).toContainEqual(star)
  })
})

describe('realEdits', () => {
  it('drops a cell switched and switched back', () => {
    const out = realEdits([], edits(['comment.reply', 'in_app', ON], ['comment.reply', 'email', ON]))
    expect([...out.keys()]).toEqual([cellKey('comment.reply', 'email')])
  })

  it('reads a digest change as a change', () => {
    const value = { is_enabled: true, digest_enabled: true }
    expect(realEdits([], edits(['comment.reply', 'in_app', value])).size).toBe(1)
  })

  it('keeps a cell that matches the row when the other edits would move it', () => {
    // Email is the last enabled row: off, and the default brings in-app on. In-app's own off is real.
    const loaded = [row('comment.reply', 'email', true)]
    const out = realEdits(loaded, edits(['comment.reply', 'email', OFF], ['comment.reply', 'in_app', OFF]))
    expect([...out.keys()].sort()).toEqual([cellKey('comment.reply', 'email'), cellKey('comment.reply', 'in_app')].sort())
  })

  it('keeps a channel turned on before the last one goes off: dropping it would bring the default back', () => {
    const loaded = [row('comment.reply', 'email', true)]
    const out = realEdits(loaded, edits(['comment.reply', 'push', ON], ['comment.reply', 'email', OFF]))
    expect(displayedCell(buildMatrixSave(loaded, out), 'comment.reply', 'in_app')).toEqual(OFF)
  })
})

describe('editsAfterSave', () => {
  const key = cellKey('comment.reply', 'email')

  it('removes what the save carried', () => {
    const sent = edits(['comment.reply', 'email', ON])
    expect(editsAfterSave(new Map(sent), sent).size).toBe(0)
  })

  it('keeps an edit made during the save, of another cell', () => {
    const sent = edits(['comment.reply', 'email', ON])
    const now = edits(['comment.reply', 'email', ON], ['task.overdue', 'sms', ON])
    expect([...editsAfterSave(now, sent).keys()]).toEqual([cellKey('task.overdue', 'sms')])
  })

  it('keeps a cell changed again during the save', () => {
    const sent = edits(['comment.reply', 'email', ON])
    const now = edits(['comment.reply', 'email', OFF])
    expect(editsAfterSave(now, sent).get(key)).toEqual(OFF)
  })
})
