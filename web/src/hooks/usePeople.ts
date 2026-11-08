import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { listUserDirectory } from '@/api/auth'
import { useAuthStore } from '@/store/authStore'

/**
 * Names for user ids. Task and grant records carry ids only, so the list pages
 * resolve them through the user directory. The query key is the one
 * `AssigneePicker` already uses for an empty search, so the two share one
 * cached request.
 *
 * - `nameOf(id)`: "You" for the signed-in user, the directory's display name
 *   (or email), otherwise "Someone".
 * - `has(id)`: whether `nameOf(id)` is a real answer rather than "Someone",
 *   for places that prefer a dash to an unknown person.
 * - `ready`: the lookup has settled (loaded or failed) or there is nothing to
 *   look up; until then every other id reads "Someone".
 */
export function usePeople(ids: ReadonlyArray<string | undefined>): {
  nameOf: (id: string | undefined) => string
  has: (id: string | undefined) => boolean
  ready: boolean
} {
  const { t } = useTranslation('common')
  const meId = useAuthStore((s) => s.user?.id)
  const enabled = ids.some(Boolean)

  const { data, isPending } = useQuery({
    queryKey: ['mention-search', ''],
    queryFn: () => listUserDirectory(''),
    staleTime: 60_000,
    enabled,
  })

  const byId = useMemo(() => new Map((data ?? []).map((u) => [u.id, u])), [data])
  const find = (id: string | undefined) => (id ? byId.get(id) : undefined)
  const isMe = (id: string | undefined) => !!id && id === meId

  return {
    nameOf: (id) => {
      if (isMe(id)) return t('people.you')
      const person = find(id)
      return person ? person.display_name || person.email : t('people.someone')
    },
    has: (id) => isMe(id) || !!find(id),
    ready: !enabled || !isPending,
  }
}
