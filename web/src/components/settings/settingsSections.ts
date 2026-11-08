// The four sections of My settings: what `?section=` may say, in page order.

export type SettingsSection = 'profile' | 'preferences' | 'notifications' | 'security'

export const SETTINGS_SECTIONS: readonly SettingsSection[] = ['profile', 'preferences', 'notifications', 'security']

/** Catalogue keys of the section names (the links and the save error). */
export const SECTION_LABEL_KEYS: Record<SettingsSection, string> = {
  profile: 'settings.section.profile',
  preferences: 'settings.section.preferences',
  notifications: 'settings.section.notifications',
  security: 'settings.section.security',
}

/** The route's `validateSearch`: an unknown or missing section is `profile`. */
export function validateSettingsSearch(s: Record<string, unknown>): { section: SettingsSection } {
  return { section: SETTINGS_SECTIONS.find((id) => id === s.section) ?? 'profile' }
}
