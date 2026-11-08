// The draft of My settings, as the sections and the frame see it. The provider is SettingsDraft.tsx.
import { createContext, useContext, useLayoutEffect } from 'react'

import type { UnsavedChangesState } from '@/components/shared/UnsavedChangesBar'

import type { SettingsSection } from './settingsSections'

/**
 * One piece of a section's draft. A section may register several, each with its own id, when they
 * save through different endpoints (a retry then repeats only the one that failed).
 */
export interface DraftPart {
  /** Unique on the page. */
  id: string
  /** Names the part in the save error. */
  section: SettingsSection
  /** The part differs from what the server holds. */
  dirty: boolean
  /**
   * Called only while `dirty`. Resolves once the server has the values and the part has taken them
   * as its baseline, so `dirty` reads false on its next render unless the user edited meanwhile.
   * Rejects to report a failure: the bar is that one report, so the call passes `suppressErrorToast`
   * and the part keeps its draft.
   *
   * The contract: `save` captures a snapshot of what it sends; takes its new baseline before its
   * promise resolves, so `dirty` flips with the save; `dirty` comes from local baseline state, never
   * query data; and a draft is seeded from the server only while clean.
   */
  save: () => Promise<void>
  /** Back to the baseline. Called on every part, dirty or not. */
  discard: () => void
}

/**
 * A part's `save` rejects with this when it refuses its own draft (seat B M-2): nothing was sent,
 * and trying again can't help, so the bar names the section and the reason, a catalogue key, rather
 * than "try again". The field that is wrong says so too, in a section that may be hidden.
 */
export class DraftRefused extends Error {
  constructor(readonly reasonKey: string) {
    super(reasonKey)
    this.name = 'DraftRefused'
  }
}

export interface SettingsDraftState {
  barState: UnsavedChangesState
  /** "Couldn't save Notifications. Try again.", for the parts that failed and are still dirty. */
  error: string | null
  /** Some part is dirty. */
  dirty: boolean
  /** Saves every dirty part. Never rejects; a call while a save runs does nothing. */
  saveAll(): Promise<void>
  discardAll(): void
  /** Hides the `saved` confirmation. */
  dismiss(): void
}

export interface DraftRegistry {
  put(part: DraftPart): void
  remove(id: string): void
}

export const DraftStateContext = createContext<SettingsDraftState | null>(null)
// Apart from the state, so the registry value never changes. This does not shield the sections from
// bar changes: the frame reads the state and renders them.
export const DraftRegistryContext = createContext<DraftRegistry | null>(null)

/** Registers a part for the life of the component; the frame always sees this render's values. */
export function useRegisterDraft(part: DraftPart): void {
  const registry = useContext(DraftRegistryContext)
  if (!registry) throw new Error('useRegisterDraft needs a SettingsDraftProvider above it')
  const { id } = part
  useLayoutEffect(() => {
    registry.put(part)
  })
  useLayoutEffect(() => () => registry.remove(id), [registry, id])
}

export function useSettingsDraft(): SettingsDraftState {
  const state = useContext(DraftStateContext)
  if (!state) throw new Error('useSettingsDraft needs a SettingsDraftProvider above it')
  return state
}
