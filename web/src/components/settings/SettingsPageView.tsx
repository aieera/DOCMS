import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentType } from 'react'
import { useRouterState, useSearch } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { PageLayout } from '@/components/layout/page-layout'
import { PageHeader } from '@/components/shared/PageHeader'
import { UnsavedChangesBar } from '@/components/shared/UnsavedChangesBar'
import { SubNav } from '@/components/ui/SubNav'
import { cn } from '@/lib/cn'
import { focusIsLost } from '@/lib/focusIsLost'

import { SettingsDraftProvider } from './SettingsDraft'
import { SettingsLeaveGuard } from './SettingsLeaveGuard'
import {
  SECTION_LABEL_KEYS,
  SETTINGS_SECTIONS,
  validateSettingsSearch,
  type SettingsSection,
} from './settingsSections'
import { useOverlaySectionGuard } from './useOverlaySectionGuard'
import { useSettingsDraft } from './useSettingsDraft'

type SectionMap = Record<SettingsSection, ComponentType>

/** My settings: the section list, the form column, one draft and the leave guard (SP6 spec 5.1). */
export function SettingsPageView({ sections }: { sections: SectionMap }) {
  return (
    <SettingsDraftProvider>
      <SettingsFrame sections={sections} />
    </SettingsDraftProvider>
  )
}

function SettingsFrame({ sections }: { sections: SectionMap }) {
  const { t } = useTranslation('common')
  const { section } = validateSettingsSearch(useSearch({ strict: false }) as Record<string, unknown>)
  // The settled location: `useLocation` moves a render ahead of `useSearch`, and its hash would be
  // read against the section being left.
  const hash = useRouterState({ select: (state) => state.resolvedLocation?.hash })
  const { barState, error, dirty, saveAll, discardAll, dismiss } = useSettingsDraft()
  const panels = useRef(new Map<SettingsSection, HTMLElement>())
  useOverlaySectionGuard()

  // A section mounts on its first visit and then stays, under `hidden`: its draft lives in it.
  const [visited, setVisited] = useState<ReadonlySet<SettingsSection>>(() => new Set([section]))
  if (!visited.has(section)) setVisited(new Set(visited).add(section))

  // The section on screen as of the last commit, for the handlers and the effect below.
  const activeSection = useRef(section)
  const focusHeading = useCallback((preventScroll: boolean) => {
    const panel = panels.current.get(activeSection.current)
    panel?.querySelector<HTMLElement>('h2[tabindex="-1"]')?.focus({ preventScroll })
  }, [])

  // A new section starts at its top, not at the scroll offset of the last one. `main` is the page's
  // scroller. Focus stays where it is (the section link), unless the section that held it went away,
  // as on Back from inside a field: a hidden element loses focus to `<body>`.
  useLayoutEffect(() => {
    const left = activeSection.current
    if (left === section) return
    activeSection.current = section
    const panel = panels.current.get(section)
    const main = panel?.closest('main')
    if (main) main.scrollTop = 0
    if (focusIsLost() || panels.current.get(left)?.contains(document.activeElement)) focusHeading(true)
  }, [section, focusHeading])

  // A deep link such as `?section=security#two-step`. The hash is looked up as an id, never built
  // into a selector, and only counts inside the section on screen.
  useEffect(() => {
    if (!hash) return
    const target = document.getElementById(hash)
    if (target && panels.current.get(section)?.contains(target)) target.scrollIntoView({ block: 'start' })
  }, [section, hash])

  const onDiscard = () => {
    // Before the bar hides, so that it leaves focus alone (UnsavedChangesBar).
    focusHeading(false)
    discardAll()
  }

  // Dismiss, and the saved row's own timer: the heading takes focus only from the bar (seat B M-1),
  // where the bar would park it on the whole form column. The timer must not take it from a field.
  const onDismiss = () => {
    if (document.activeElement?.closest('[data-unsaved-bar]')) focusHeading(true)
    dismiss()
  }

  const items = SETTINGS_SECTIONS.map((id) => ({
    id,
    label: t(SECTION_LABEL_KEYS[id]),
    to: '/settings',
    search: { section: id },
  }))

  return (
    <PageLayout header={<PageHeader title={t('settings.title')} description={t('settings.description')} />}>
      <div className="flex flex-col items-stretch gap-6 shell:flex-row shell:items-start shell:gap-8">
        <SubNav
          mode="links"
          aria-label={t('settings.section.nav')}
          items={items}
          value={section}
          idleTone="muted"
          sticky
          // top-6 is the padding above the list at rest, so it stops clear of the top bar.
          className="w-full shell:top-6 shell:w-[220px] shell:shrink-0"
        />
        <div
          className={cn(
            // The container of SettingsField's narrow layout.
            'flex min-w-0 max-w-[760px] flex-1 flex-col gap-5 [container-type:inline-size]',
            // A field that takes focus scrolls clear of the sticky bar, not under it. 144px is the
            // bar at its tallest: wrapped on a phone, with the error row, plus its bottom offset.
            barState !== 'hidden' && '[&_*]:scroll-mb-36',
          )}
        >
          {SETTINGS_SECTIONS.map((id) => {
            const Section = sections[id]
            if (!visited.has(id)) return null
            return (
              // No display utility here: it would beat `hidden`. Cards are spaced like the column.
              <div
                key={id}
                ref={(el) => {
                  if (el) panels.current.set(id, el)
                  else panels.current.delete(id)
                }}
                hidden={id !== section}
                data-settings-panel
                data-testid={`settings-section-${id}`}
                className="space-y-5"
              >
                <Section />
              </div>
            )
          })}
          <UnsavedChangesBar
            state={barState}
            error={error}
            onSave={() => void saveAll()}
            onDiscard={onDiscard}
            onDismiss={onDismiss}
          />
        </div>
      </div>
      <SettingsLeaveGuard dirty={dirty} onFocusLost={() => focusHeading(false)} />
    </PageLayout>
  )
}
