import { useId } from 'react'
import { Users } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Card } from '@/components/ui/card'
import { Avatar } from '@/components/ui/shadcn/avatar'
import { SubNav, type SubNavItem } from '@/components/ui/SubNav'
import { isolate } from '@/lib/bidi'
import { ALL_PEOPLE, type SharedPerson } from '@/lib/sharedItems'

/**
 * "Show only what one person shared": Everyone, then each sharer, as a group of toggle
 * buttons (`aria-pressed`) with how many items each shared. The page owns the chosen
 * person, so this card and the narrow-screen "Shared by" select read and write one value.
 * Draws nothing when `people` is empty: with nobody to pick, the card has no job.
 */
export function PeopleCard({
  people,
  total,
  value,
  onValueChange,
}: {
  people: SharedPerson[]
  /** Every item of the list: the count beside Everyone. */
  total: number
  /** `ALL_PEOPLE` or a person's id. */
  value: string
  onValueChange: (id: string) => void
}) {
  const { t } = useTranslation('common')
  const headingId = useId()
  if (people.length === 0) return null

  const items: SubNavItem[] = [
    {
      id: ALL_PEOPLE,
      label: t('shared.everyone'),
      count: total,
      avatar: (
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-muted text-foreground">
          <Users aria-hidden="true" className="h-4 w-4" />
        </span>
      ),
    },
    ...people.map((p) => ({
      id: p.id,
      // User text in a label that also feeds a title and an aria-label: isolated, not marked up.
      label: isolate(p.name),
      count: p.count,
      avatar: <Avatar name={p.name} size={28} />,
    })),
  ]

  return (
    <Card role="region" aria-labelledby={headingId} className="flex flex-col gap-3 p-4" data-testid="people-card">
      <div>
        <h2 id={headingId} className="text-base font-semibold leading-5">
          {t('shared.people_title')}
        </h2>
        <p className="mt-1 text-xs leading-4 text-muted-foreground">{t('shared.people_desc')}</p>
      </div>
      <SubNav
        mode="filter"
        aria-label={t('shared.people_desc')}
        items={items}
        value={value}
        onValueChange={onValueChange}
        data-testid="people-list"
      />
      <div aria-hidden="true" className="h-px bg-border" />
      <p className="text-xs leading-4 text-muted-foreground">{t('shared.access_note')}</p>
    </Card>
  )
}
