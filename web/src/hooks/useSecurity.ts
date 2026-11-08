import { useQuery, useQueryClient } from '@tanstack/react-query'
import { listAPIKeys, createAPIKey, revokeAPIKey } from '@/api/security'
import { useAppMutation } from './useAppMutation'

// Wave 5 pattern 1: every mutation migrated. None had onError before;
// onSuccess invalidations preserved on each.
//
// The session hooks went with SP6 (PF-41): "Where you're signed in" in My settings reads and revokes
// through api/auth.ts itself (components/settings/security/SessionsRows.tsx).

// ---------- API keys ----------

export function useAPIKeys() {
  return useQuery({ queryKey: ['auth', 'api-keys'], queryFn: listAPIKeys })
}

export function useCreateAPIKey() {
  const qc = useQueryClient()
  return useAppMutation({
    mutationFn: createAPIKey,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['auth', 'api-keys'] }),
    defaultErrorMessage: 'Could not create API key',
  })
}

export function useRevokeAPIKey() {
  const qc = useQueryClient()
  return useAppMutation({
    mutationFn: revokeAPIKey,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['auth', 'api-keys'] }),
    defaultErrorMessage: 'Could not revoke API key',
  })
}
