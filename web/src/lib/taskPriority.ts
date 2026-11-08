import i18n from '@/i18n'
import type { TaskPriority } from '@/api/tasks'
import type { DotTone } from '@/lib/tones'

// One colour per priority, shared by the badge, the board card and the filter.
export const PRIORITY_TONE: Readonly<Record<TaskPriority, DotTone>> = {
  urgent: 'destructive',
  high: 'chart-1',
  normal: 'chart-5',
  low: 'muted',
}

/** The catalogue label; `normal` reads "Medium" / «متوسطة». */
export function priorityLabel(p: TaskPriority): string {
  return i18n.t(`tasks.prio_${p}`, { ns: 'common' })
}
