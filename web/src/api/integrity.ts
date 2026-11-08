import { api } from './client'

// Audit integrity (Merkle/hash-chain proof) + document WORM object-lock.

export interface MerkleProof {
  tenant_id: string
  resource_type?: string
  resource_id?: string
  count: number
  root_hash: string
  first_event_id?: string
  last_event_id?: string
  first_at?: string
  last_at?: string
  valid: boolean
  broken_at?: string
  broken_hash?: string
  expected_hash?: string
  leaf_hashes?: string[]
}

// Range-scoped Merkle/hash-chain proof over one document's audit trail.
// `suppressErrorToast` (client-side only): the Verify action reports a failure itself, so the
// client's generic toast would be a second message for it. The request is unchanged.
export async function getDocumentMerkleProof(
  documentId: string,
  opts?: { suppressErrorToast?: boolean },
): Promise<MerkleProof> {
  const { data } = await api.get<MerkleProof>('/audit/merkle-proof', {
    params: { resource_type: 'document', resource_id: documentId },
    ...opts,
  })
  return data
}

export interface WormStatus {
  worm_retain_until: string | null
  locked: boolean
}

export async function getWormStatus(documentId: string): Promise<WormStatus> {
  const { data } = await api.get<WormStatus>(`/documents/${documentId}/worm`)
  return data
}

// `suppressErrorToast` (client-side only): the lock dialog reports a failure itself (a hold or a
// licence lock answers 423, which the client would also toast), so one failure raises one toast.
// The request is unchanged.
export async function wormLock(
  documentId: string,
  retainUntil: string,
  mode: 'GOVERNANCE' | 'COMPLIANCE' = 'COMPLIANCE',
  opts?: { suppressErrorToast?: boolean },
): Promise<{ status: string; worm_retain_until: string }> {
  const { data } = await api.post<{ status: string; worm_retain_until: string }>(
    `/documents/${documentId}/worm-lock`,
    { retain_until: retainUntil, mode },
    opts as Parameters<typeof api.post>[2],
  )
  return data
}
