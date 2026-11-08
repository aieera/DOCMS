import type { TFunction } from 'i18next'

import type { Channel } from '@/api/notification-prefs'
import { notificationTypeLabel } from '@/lib/formatters'

const copyKey = (event: string, field: 'label' | 'desc') => `settings.notif.events.${event}.${field}`

/** An event's name. One the catalogue doesn't have yet reads as words, never as a raw key. */
export function eventLabel(t: TFunction, event: string): string {
  return t(copyKey(event, 'label'), { defaultValue: notificationTypeLabel(event) })
}

/** An event's description; empty for one the catalogue doesn't have. */
export function eventDescription(t: TFunction, event: string): string {
  return t(copyKey(event, 'desc'), { defaultValue: '' })
}

/** A channel inside a sentence: "In SeDoc" is a column heading, and "on In SeDoc" reads wrong. */
export function channelInSentence(t: TFunction, channel: Channel): string {
  return t(channel === 'in_app' ? 'settings.notif.in_app_name' : `settings.notif.channel.${channel}`)
}

/** A snooze can name any type, so only the catalogue says whether `event` has a name. */
export function hasEventCopy(t: TFunction, event: string): boolean {
  return t(copyKey(event, 'label'), { defaultValue: '' }) !== ''
}
