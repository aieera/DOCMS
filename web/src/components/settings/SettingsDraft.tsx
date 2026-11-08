import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { intlLocale } from '@/lib/formatters'

import { SECTION_LABEL_KEYS, SETTINGS_SECTIONS, type SettingsSection } from './settingsSections'
import {
  DraftRegistryContext,
  DraftStateContext,
  DraftRefused,
  type DraftPart,
  type DraftRegistry,
  type SettingsDraftState,
} from './useSettingsDraft'

/** A part whose save failed: its section, and the reason when it refused its own draft (DraftRefused). */
interface Failure {
  section: SettingsSection
  reasonKey?: string
}

const NO_FAILURES: ReadonlyMap<string, Failure> = new Map()

/**
 * One draft across the sections of My settings (SP6 spec 5.2). Sections register their parts with
 * `useRegisterDraft`; the frame drives the bar and the leave guard from `useSettingsDraft`.
 *
 * `dirtyNow` is ahead of `dirtyIds` only until the next render. A saved part is marked clean when
 * its save resolves, in one batch with the end of the save, because its own `dirty` arrives a render
 * later: otherwise the bar would flash back to `dirty` on the way to `saved`. That mark is only a
 * forecast. If the part still reports `dirty` after that commit, the user edited while it saved,
 * which counts as a new edit: the check below is what keeps such a draft from reading as saved.
 */
export function SettingsDraftProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation('common')
  const parts = useRef(new Map<string, DraftPart>())
  const dirtyNow = useRef(new Set<string>())
  const saveRunning = useRef(false)
  const [dirtyIds, setDirtyIds] = useState<ReadonlySet<string>>(() => new Set())
  // Failed parts by id, each with its section: a part can be gone by the time this is read.
  const [failed, setFailed] = useState(NO_FAILURES)
  const [phase, setPhase] = useState<'idle' | 'saving' | 'saved'>('idle')

  const mark = useCallback((id: string, dirty: boolean) => {
    if (dirtyNow.current.has(id) === dirty) return
    if (dirty) {
      dirtyNow.current.add(id)
      setPhase((p) => (p === 'saved' ? 'idle' : p)) // any later edit hides "saved"
    } else {
      dirtyNow.current.delete(id)
    }
    setDirtyIds(new Set(dirtyNow.current))
  }, [])

  const registry = useMemo<DraftRegistry>(
    () => ({
      put(part) {
        parts.current.set(part.id, part)
        mark(part.id, part.dirty)
      },
      remove(id) {
        parts.current.delete(id)
        mark(id, false)
      },
    }),
    [mark],
  )

  // After every commit of the provider, and so after any part that rendered in it (children's layout
  // effects run first): a part may have rendered before the save ended, and not render again.
  useLayoutEffect(() => {
    parts.current.forEach((part) => mark(part.id, part.dirty))
  })

  const saveAll = useCallback(async () => {
    if (saveRunning.current) return
    const due = [...parts.current.values()].filter((part) => part.dirty)
    if (due.length === 0) return
    saveRunning.current = true
    setFailed(NO_FAILURES)
    setPhase('saving')
    // `async`, so a save that throws before its first await is a rejection like any other.
    const results = await Promise.allSettled(due.map(async (part) => part.save()))
    saveRunning.current = false
    const nextFailed = new Map<string, Failure>()
    results.forEach((result, i) => {
      if (result.status === 'fulfilled') return mark(due[i].id, false)
      const reasonKey = result.reason instanceof DraftRefused ? result.reason.reasonKey : undefined
      nextFailed.set(due[i].id, { section: due[i].section, reasonKey })
    })
    setFailed(nextFailed)
    setPhase(dirtyNow.current.size === 0 ? 'saved' : 'idle')
  }, [mark])

  const discardAll = useCallback(() => {
    if (saveRunning.current) return
    parts.current.forEach((part) => part.discard())
    setFailed(NO_FAILURES)
    setPhase('idle')
  }, [])

  const dismiss = useCallback(() => setPhase((p) => (p === 'saved' ? 'idle' : p)), [])

  // Worked out here, not when the save ends: it follows the language on screen, and drops a section
  // the user has since put back by hand. Page order, each section once (a section has many parts).
  // A refusal says what to check; the rest say what failed, after it.
  const error = useMemo(() => {
    const live = [...failed].filter(([id]) => dirtyIds.has(id)).map(([, f]) => f)
    const label = (section: SettingsSection) => t(SECTION_LABEL_KEYS[section])
    const checks = SETTINGS_SECTIONS.flatMap((section) => [
      ...new Set(live.filter((f) => f.section === section && f.reasonKey).map((f) => f.reasonKey as string)),
    ].map((key) => t('unsaved.check', { section: label(section), reason: t(key) })))
    const names = SETTINGS_SECTIONS.filter((section) => live.some((f) => f.section === section && !f.reasonKey)).map(label)
    const locale = intlLocale()
    const failedLine = names.length
      ? t('unsaved.error', { sections: new Intl.ListFormat(locale, { type: 'conjunction' }).format(names) })
      : null
    const lines = [...checks, ...(failedLine ? [failedLine] : [])]
    return lines.length ? lines.join(' ') : null
  }, [failed, dirtyIds, t])

  const dirty = dirtyIds.size > 0
  const barState = phase === 'saving' ? 'saving' : dirty ? 'dirty' : phase === 'saved' ? 'saved' : 'hidden'
  const state = useMemo<SettingsDraftState>(
    () => ({ barState, error, dirty, saveAll, discardAll, dismiss }),
    [barState, error, dirty, saveAll, discardAll, dismiss],
  )

  return (
    <DraftRegistryContext.Provider value={registry}>
      <DraftStateContext.Provider value={state}>{children}</DraftStateContext.Provider>
    </DraftRegistryContext.Provider>
  )
}
