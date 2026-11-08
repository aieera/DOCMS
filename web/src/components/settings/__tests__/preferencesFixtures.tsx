// Shared by the PreferencesSection test files (queries in ./preferencesQueries). Not a test file: the
// name keeps it out of the test glob. Each test file mocks theme-provider, `@/api/auth`, `@/i18n` and
// `@/lib/dateFormatPref` itself.
import { UnsavedChangesBar } from '@/components/shared/UnsavedChangesBar'

import { PreferencesSection } from '../PreferencesSection'
import { SettingsDraftProvider } from '../SettingsDraft'
import { useSettingsDraft } from '../useSettingsDraft'

function Bar() {
  const d = useSettingsDraft()
  return (
    <UnsavedChangesBar
      state={d.barState}
      error={d.error}
      onSave={() => void d.saveAll()}
      onDiscard={d.discardAll}
      onDismiss={d.dismiss}
    />
  )
}

/** The section and the real bar, under the real draft provider. */
export function PreferencesPage() {
  return (
    <SettingsDraftProvider>
      <PreferencesSection />
      <Bar />
    </SettingsDraftProvider>
  )
}
