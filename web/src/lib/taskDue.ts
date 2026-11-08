import i18n from '@/i18n'
import type { Task } from '@/api/tasks'
import { formatDayMonth, intlLocale } from '@/lib/formatters'

export type TaskDueKind = 'none' | 'overdue' | 'today' | 'tomorrow' | 'later' | 'done' | 'cancelled'

const DAY_MS = 86_400_000

// A due date the server left empty can still arrive as Go's zero time
// ("0001-01-01T00:00:00Z"); neither it nor an unparseable string is a date.
function parseDue(dueAt: string | null | undefined): Date | null {
  if (!dueAt) return null
  const d = new Date(dueAt)
  return Number.isFinite(d.getTime()) && d.getFullYear() > 1900 ? d : null
}

// Whole calendar days between two local dates. Comparing the local y/m/d at UTC
// (not the raw timestamps) keeps the answer exact across a DST change.
const localDayNumber = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS

/**
 * Local calendar days from `now` to the due date: 0 is today, 1 tomorrow,
 * negative is past. The time of day never matters, so a task due at 09:00 is
 * still "today" at 15:00. NaN when `dueAt` is not a date.
 */
export function taskDayDiff(dueAt: string, now: Date = new Date()): number {
  return localDayNumber(new Date(dueAt)) - localDayNumber(now)
}

const relFmts = new Map<string, Intl.RelativeTimeFormat>()
function relativeDay(offset: 0 | 1): string {
  const locale = intlLocale()
  let f = relFmts.get(locale)
  if (!f) {
    f = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
    relFmts.set(locale, f)
  }
  const text = f.format(offset, 'day')
  // "today" starts a sentence-case label; only Latin scripts have a case to
  // change (Arabic «اليوم» is left exactly as Intl wrote it).
  return /^\p{Script=Latin}/u.test(text) ? text.charAt(0).toLocaleUpperCase(locale) + text.slice(1) : text
}

/**
 * What the due column says for a task, and which kind of text it is (the
 * caller picks the weight and icon from `kind`; lateness never rests on colour
 * alone). Cancelled and done tasks never read as overdue.
 */
export function taskDue(
  task: Pick<Task, 'status' | 'due_at' | 'completed_at'>,
  now: Date = new Date(),
): { kind: TaskDueKind; text: string } {
  const t = (key: string, opts?: Record<string, string>) => i18n.t(key, { ns: 'common', ...opts })

  if (task.status === 'cancelled') return { kind: 'cancelled', text: t('tasks.cancelled_badge') }
  if (task.status === 'done') {
    return { kind: 'done', text: t('tasks.due_done', { date: formatDayMonth(task.completed_at || task.due_at) }) }
  }

  const due = parseDue(task.due_at)
  if (!due) return { kind: 'none', text: t('tasks.due_none') }

  const diff = taskDayDiff(due.toISOString(), now)
  if (diff < 0) return { kind: 'overdue', text: t('tasks.due_overdue', { date: formatDayMonth(due) }) }
  if (diff === 0) return { kind: 'today', text: relativeDay(0) }
  if (diff === 1) return { kind: 'tomorrow', text: relativeDay(1) }
  return { kind: 'later', text: formatDayMonth(due) }
}
