import type { ComponentType } from 'react'
import { createFileRoute, type SearchSchemaInput } from '@tanstack/react-router'

import { NotificationsSection } from '@/components/settings/NotificationsSection'
import { PreferencesSection } from '@/components/settings/PreferencesSection'
import { ProfileSection } from '@/components/settings/ProfileSection'
import { SecuritySection } from '@/components/settings/SecuritySection'
import { SettingsPageView } from '@/components/settings/SettingsPageView'
import { validateSettingsSearch, type SettingsSection } from '@/components/settings/settingsSections'

// /settings: My settings. Each section is one line here.
const SECTIONS: Record<SettingsSection, ComponentType> = {
  profile: ProfileSection,
  preferences: PreferencesSection,
  notifications: NotificationsSection,
  security: SecuritySection,
}

function SettingsPage() {
  return <SettingsPageView sections={SECTIONS} />
}

export const Route = createFileRoute('/_authenticated/settings/')({
  // Optional in a link (the sidebar's /settings is Profile), always set on the page.
  validateSearch: (s: { section?: SettingsSection } & SearchSchemaInput) => validateSettingsSearch(s),
  component: SettingsPage,
})
