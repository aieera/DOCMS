// Fake settings sections for the frame and draft tests. Not a test file: the name keeps it out of the
// test glob, and the test files import it.
//
// Each fake is a card with one text field whose value is its draft. It registers one draft part (or
// `parts` of them), counts its mounts, and hands the test its `save` and `discard` spies. `save` is
// what the test controls: reject it, or return a pending promise. The part takes its new baseline
// only once `save` resolves, as a real section does.
import { useEffect, useState, type ComponentType } from 'react'
import { vi, type Mock } from 'vitest'

import { SettingsCard } from '../SettingsCard'
import { SETTINGS_SECTIONS, type SettingsSection } from '../settingsSections'
import { useRegisterDraft } from '../useSettingsDraft'

export interface FakeSection {
  Section: ComponentType
  mounts: () => number
  save: Mock<() => Promise<void>>
  discard: Mock<() => void>
}

interface FakeOptions {
  /** A row with this id inside the card, for the hash tests. */
  rowId?: string
  /** Overrides the part's id, so two parts can share a section. */
  partId?: string
}

export function fakeSection(section: SettingsSection, { rowId, partId = section }: FakeOptions = {}): FakeSection {
  const save = vi.fn<() => Promise<void>>(async () => {})
  const discard = vi.fn<() => void>()
  let mounts = 0

  function Section() {
    const [draft, setDraft] = useState('')
    const [baseline, setBaseline] = useState('')
    useEffect(() => {
      mounts += 1
    }, [])
    useRegisterDraft({
      id: partId,
      section,
      dirty: draft !== baseline,
      save: async () => {
        await save()
        setBaseline(draft)
      },
      discard: () => {
        discard()
        setDraft(baseline)
      },
    })
    return (
      <SettingsCard title={`${partId} card`}>
        <input aria-label={`${partId} field`} value={draft} onChange={(e) => setDraft(e.target.value)} />
        {rowId && <div id={rowId}>row</div>}
      </SettingsCard>
    )
  }

  return { Section, mounts: () => mounts, save, discard }
}

/** A promise the test settles by hand, for a save that is still running. */
export function deferred(): { promise: Promise<void>; resolve: () => void; reject: (e: Error) => void } {
  let resolve!: () => void
  let reject!: (e: Error) => void
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/**
 * A full section map for SettingsPageView from the ones a test cares about: every other section is a
 * fake, mounted only if the test visits it.
 */
export function sectionsOf(given: Partial<Record<SettingsSection, ComponentType>>): Record<SettingsSection, ComponentType> {
  return Object.fromEntries(SETTINGS_SECTIONS.map((id) => [id, given[id] ?? fakeSection(id).Section])) as Record<
    SettingsSection,
    ComponentType
  >
}
