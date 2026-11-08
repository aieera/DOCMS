import { skipToken, useIsMutating, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { getDocumentMerkleProof, getWormStatus, type MerkleProof, type WormStatus } from '@/api/integrity'
import { readErrorMessage } from '@/api/client'
import { useAppMutation } from '@/hooks/useAppMutation'
import { wormLockedUntil } from '@/lib/worm'

// The verify mutation's key. A mutation is counted by it, so every reader of the document's
// integrity sees one Verify in progress, whichever component started it.
const verifyKey = (documentId: string) => ['merkle', documentId, 'verify'] as const

/** The one key and fetch of a document's WORM status, for every reader (redaction's lock among them). */
export function wormQuery(documentId: string) {
  return { queryKey: ['worm', documentId] as const, queryFn: () => getWormStatus(documentId) }
}

/** The date a document's WORM lock runs to while it binds, else null (also while it loads). */
export function useWormUntil(documentId: string): string | null {
  const { data } = useQuery(wormQuery(documentId))
  return data?.locked ? wormLockedUntil(data.worm_retain_until) : null
}

/**
 * What is known about a document's audit integrity, for a component that only shows it: the WORM
 * object-lock status and the Merkle proof of the audit trail. The proof is not fetched on its own
 * (it costs a pass over the audit trail): it sits under `['merkle', documentId]` once someone has
 * run Verify (`useIntegrity`), and is undefined until then.
 */
export function useIntegrityState(documentId: string): { worm: WormStatus | undefined; proof: MerkleProof | undefined } {
  const { data: worm } = useQuery(wormQuery(documentId))
  // A cache slot with no fetcher: it holds what verify() stored and never goes to the network.
  const { data: proof } = useQuery<MerkleProof>({ queryKey: ['merkle', documentId], queryFn: skipToken })
  return { worm, proof }
}

/**
 * A document's audit integrity and the action that refreshes it: `useIntegrityState` plus
 * `verify()`. The proof is stored with `setQueryData`, so every component that reads this hook or
 * `useIntegrityState` shows the same result (the viewer's More menu, which runs Verify, and the
 * Compliance tab, which shows it, among them). `verifying` is shared the same way: it is true in
 * every reader while any of them has a Verify in flight, and a second Verify waits for it.
 */
export function useIntegrity(documentId: string): {
  worm: WormStatus | undefined
  proof: MerkleProof | undefined
  verify: () => void
  verifying: boolean
} {
  const { t } = useTranslation('documents')
  const qc = useQueryClient()
  const { worm, proof } = useIntegrityState(documentId)
  const verifying = useIsMutating({ mutationKey: verifyKey(documentId) }) > 0

  const verifyMutation = useAppMutation({
    mutationKey: verifyKey(documentId),
    // The failure is reported below, so the client's own toast would be a second message for it.
    mutationFn: () => getDocumentMerkleProof(documentId, { suppressErrorToast: true }),
    onSuccess: (p: MerkleProof) => {
      qc.setQueryData(['merkle', documentId], p)
      if (p.valid) toast.success(t('viewer.records.toasts.verified'))
      else toast.error(t('viewer.records.toasts.tampered'))
    },
    onError: (e) => toast.error(readErrorMessage(e) ?? t('viewer.records.errors.verify')),
  })

  return {
    worm,
    proof,
    verify: () => { if (!verifying) verifyMutation.mutate(undefined) },
    verifying,
  }
}
