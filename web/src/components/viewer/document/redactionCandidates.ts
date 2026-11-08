// The whole redaction queue of a version, unfiltered: what the overlay draws and what the queue's
// counts and Apply rules read (fix round 1, I4). The key is the one the queue's own list uses with
// "All statuses" and "All types", so the two share a fetch when the reviewer picks those filters.
import { listRedactionCandidates } from '@/api/redaction'

export const ALL_FILTER = '__all__'
/** The most candidates one list asks for; the server's `total` says when there are more (B-M2). */
export const CANDIDATE_LIMIT = 500

export function allCandidatesQuery(documentId: string, versionId: string | undefined, enabled: boolean) {
  return {
    queryKey: ['redaction-candidates', documentId, versionId, ALL_FILTER, ''] as const,
    // The overlay is decoration and the queue shows a failed list itself: no client toast.
    queryFn: () => listRedactionCandidates(documentId, { version_id: versionId, limit: CANDIDATE_LIMIT }, { suppressErrorToast: true }),
    enabled: enabled && Boolean(versionId),
    refetchInterval: 15_000,
  }
}
