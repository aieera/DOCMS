import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { SILENT } from '@/api/callOptions'
import { deleteDND, getDND, putDND, type DND } from '@/api/notification-prefs'
import { reportMutationFailure } from '@/lib/reportMutationFailure'
import { useSingleFlight } from '@/hooks/useSingleFlight'
import { useAppMutation } from '@/hooks/useAppMutation'
import { notify } from '@/lib/notify'

import { DraftRefused, useRegisterDraft } from '../useSettingsDraft'
import type { CardStatus } from './CardBody'

const QUERY_KEY = ['notif-dnd']

export interface DndForm {
  start: string
  end: string
  timezone: string
}

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

function formOf(dnd: DND | null | undefined, zone: string): DndForm {
  return dnd
    ? { start: dnd.dnd_start, end: dnd.dnd_end, timezone: dnd.timezone || zone }
    : { start: '', end: '', timezone: zone }
}

const sameForm = (a: DndForm, b: DndForm) => a.start === b.start && a.end === b.end && a.timezone === b.timezone

/**
 * The Do not disturb card's draft. As in `useMatrixDraft`, the baseline is local and takes the
 * server's value only while the draft is clean. "Turn off" is no part of the draft: it acts at once,
 * and `beforeTurnedOff` runs while its button is still there, to hand focus on.
 */
export function useDndDraft(beforeTurnedOff: () => void) {
  const { t } = useTranslation('common')
  const qc = useQueryClient()
  const query = useQuery({ queryKey: QUERY_KEY, queryFn: () => getDND(SILENT) })
  const [zone] = useState(browserZone)

  const [baseline, setBaseline] = useState(() => formOf(query.data, zone))
  const [form, setForm] = useState(baseline)
  const [saved, setSaved] = useState(Boolean(query.data))
  const [seen, setSeen] = useState(query.data)
  const [bothAsked, setBothAsked] = useState(false)
  // The ref answers Turn off at once; the state draws it held.
  const saving = useRef(false)
  const [windowSaving, setWindowSaving] = useState(false)

  // A zone alone is no draft: with no window, the server holds no zone to differ from.
  const dirty = (saved || form.start !== '' || form.end !== '') && !sameForm(form, baseline)

  if (query.data !== undefined && query.data !== seen && !dirty) {
    const next = formOf(query.data, zone)
    setSeen(query.data)
    setBaseline(next)
    setForm(next)
    setSaved(Boolean(query.data))
  }

  const adopt = (next: DndForm, sent: DndForm | null, stored: DND | null) => {
    setBaseline(next)
    setSaved(stored !== null)
    // An edit made while the save ran stays; `null` is Turn off, which ends any draft of the window.
    setForm((current) => (sent === null || sameForm(current, sent) ? next : current))
    qc.setQueryData(QUERY_KEY, stored)
    void qc.invalidateQueries({ queryKey: QUERY_KEY })
  }

  useRegisterDraft({
    id: 'notifications-dnd',
    section: 'notifications',
    dirty,
    save: async () => {
      const sent = form
      if ((sent.start === '') !== (sent.end === '')) {
        setBothAsked(true)
        throw new DraftRefused('settings.notif.dnd_both')
      }
      setBothAsked(false)
      // Turn off waits while this runs (seat B M-3): settled first, its DELETE would be undone here.
      saving.current = true
      setWindowSaving(true)
      try {
        await qc.cancelQueries({ queryKey: QUERY_KEY })
        if (sent.start === '') {
          await deleteDND(SILENT)
          adopt(formOf(null, zone), sent, null)
          return
        }
        // An empty zone would come back as UTC; the field promises the browser's.
        const timezone = sent.timezone.trim() || zone
        const stored = await putDND({ start: sent.start, end: sent.end, timezone }, SILENT)
        adopt({ ...sent, timezone }, sent, stored)
      } finally {
        saving.current = false
        setWindowSaving(false)
      }
    },
    discard: () => {
      setForm(baseline)
      setBothAsked(false)
    },
  })

  const flight = useSingleFlight()
  const turnOff = useAppMutation({
    mutationFn: () => deleteDND(SILENT),
    onSuccess: () => {
      beforeTurnedOff()
      setBothAsked(false)
      adopt(formOf(null, zone), null, null)
      notify.success(t('settings.notif.dnd_cleared'))
    },
    onError: (error) => reportMutationFailure(t('settings.notif.dnd_off_failed'), error),
    onSettled: flight.done,
  })

  const onlyOneTime = (form.start === '') !== (form.end === '')
  const status: CardStatus = query.data !== undefined ? 'ready' : query.isError ? 'error' : 'loading'

  return {
    status,
    retry: () => void query.refetch(),
    form,
    /** The field to mark after a save refused one time only. */
    missing: bothAsked && onlyOneTime ? (form.start === '' ? ('start' as const) : ('end' as const)) : null,
    /** A window is saved, so there is something to turn off. */
    saved,
    browserZone: zone,
    setField: (field: keyof DndForm, value: string) => setForm((current) => ({ ...current, [field]: value })),
    turningOff: turnOff.isPending,
    /** The bar is saving the window: Turn off waits (it stays enabled, so it keeps any focus). */
    turnOffHeld: windowSaving,
    turnOff: () => {
      if (!saving.current && flight.start()) turnOff.mutate()
    },
  }
}
