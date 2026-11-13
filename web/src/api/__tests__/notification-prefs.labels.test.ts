// Every row of the notification-preferences grid is named in English and
// Arabic, and the signature notices the server sends each have a row: the
// notice's `type` is what the preference matrix matches on.
import { describe, expect, it } from 'vitest'

import { EVENT_TYPES } from '@/api/notification-prefs'
import arCommon from '../../../public/locales/ar/common.json'
import enCommon from '../../../public/locales/en/common.json'

type Events = Record<string, { label?: string; desc?: string }>
const events = (cat: typeof enCommon) => cat.settings.notif.events as Events

describe('notification preference rows', () => {
  it('has a row for each signature notice', () => {
    for (const type of ['signature.requested', 'signature.completed', 'signature.cancelled']) {
      expect(EVENT_TYPES).toContain(type)
    }
  })

  it('names every row in both languages', () => {
    for (const id of EVENT_TYPES) {
      expect(events(enCommon)[id]?.label, id).toBeTruthy()
      expect(events(arCommon as typeof enCommon)[id]?.label, id).toBeTruthy()
    }
  })
})
