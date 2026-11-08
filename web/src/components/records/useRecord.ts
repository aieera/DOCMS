import { useQuery } from '@tanstack/react-query'

import { getRecordForDocument, type RecordRow } from '@/api/records'

/** The one key of a document's record, for the readers and for whoever changes the record. */
export const recordQueryKey = (documentId: string) => ['record', documentId] as const

/**
 * A document's record, or null when it is not one. The one place for the key and the fetch.
 * `enabled` (default true) lets a reader that needs it only sometimes (redaction's lock) wait.
 *
 * `retryOnMount: false`: a failed read is retried by the Retry button, not by the next component
 * that mounts. A refetch of a query that never had data goes back to "pending", so a parent that
 * draws nothing while the record loads and mounts a child on failure would otherwise unmount and
 * remount that child, and with it fetch again, for as long as the server keeps failing.
 */
export function useRecord(documentId: string, opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: recordQueryKey(documentId),
    queryFn: () => getRecordForDocument(documentId),
    retryOnMount: false,
    enabled: opts.enabled ?? true,
  })
}

/** Whether the server refuses changes because of the record: declared, or pending its cutoff (`IsDeclaredRecord`). */
export function isDeclaredRecord(record: RecordRow | null | undefined): boolean {
  return record?.disposition_state === 'declared' || record?.disposition_state === 'cutoff_pending'
}
