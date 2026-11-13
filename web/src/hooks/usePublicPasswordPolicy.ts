import { useQuery } from '@tanstack/react-query'

import { getPublicPasswordPolicy } from '@/api/passwordPolicy'
import { DEFAULT_PASSWORD_POLICY, type PasswordPolicy } from '@/lib/passwordPolicy'

// The tenant's rules for a new password, for the pages that set one while signed out. The default
// policy stands in while it loads, when it cannot be read and when there is no tenant: the server
// checks every password against the real one, so the worst a stale or missing answer does is a
// refusal the page already knows how to show. A policy changes rarely, so a few minutes are fresh.
const FRESH_MS = 5 * 60_000

export function usePublicPasswordPolicy(tenant: string | null): PasswordPolicy {
  const { data } = useQuery({
    queryKey: ['password-policy', tenant],
    queryFn: () => getPublicPasswordPolicy(tenant as string),
    enabled: !!tenant,
    placeholderData: DEFAULT_PASSWORD_POLICY,
    staleTime: FRESH_MS,
  })
  return data ?? DEFAULT_PASSWORD_POLICY
}
