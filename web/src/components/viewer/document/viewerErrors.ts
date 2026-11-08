// How the viewer reads a failed document request (spec §13). A plain `.ts` file beside
// ViewerStates.tsx, so the component file exports components only (PF-23).

import { httpStatus } from '@/api/client'

export type ViewerErrorKind = 'not_found' | 'forbidden' | 'other'

/**
 * 404 is a document that is not there (deleted, moved, never existed), 403 one the user may not
 * see; both are final and say so. Anything else (5xx, a dropped connection) may pass: it offers Retry.
 */
export function viewerErrorKind(e: unknown): ViewerErrorKind {
  const status = httpStatus(e)
  if (status === 404) return 'not_found'
  if (status === 403) return 'forbidden'
  return 'other'
}

/**
 * The document query's retry rule (PF-15): a 403 or a 404 is the answer, so it is shown at once;
 * anything else is tried twice more before the error page.
 */
export function retryDocument(failureCount: number, e: unknown): boolean {
  const status = httpStatus(e)
  return status !== 403 && status !== 404 && failureCount < 2
}
