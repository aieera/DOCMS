import { api } from './client'

export type RedactionStatus = 'pending' | 'approved' | 'rejected' | 'applied'
export type RedactionAction = 'approve' | 'reject' | 'unreject'

export interface Rectangle {
  page: number
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface RedactionCandidate {
  id: string
  document_id: string
  version_id: string
  source: string
  entity_type: string
  entity_value: string
  rectangles: Rectangle[]
  page_number?: number
  char_start?: number
  char_end?: number
  status: RedactionStatus
  reviewed_by?: string
  reviewed_at?: string
  review_note?: string
  created_at: string
}

export interface ListRedactionCandidatesResponse {
  candidates: RedactionCandidate[]
  total: number
  limit: number
  offset: number
}

export interface ListRedactionCandidatesParams {
  version_id?: string
  status?: RedactionStatus
  type?: string
  limit?: number
  offset?: number
}

export interface ApplyRedactionResponse {
  job_id: string
  candidate_count: number
  status: 'queued' | 'running' | 'completed' | 'failed'
}

// `suppressErrorToast` (here and below): for a caller that reports the failure itself, so one
// failure raises one toast (PF-14). Client-side only; the request is unchanged.
export async function listRedactionCandidates(
  documentId: string,
  params: ListRedactionCandidatesParams = {},
  opts?: { suppressErrorToast?: boolean },
) {
  const { data } = await api.get<ListRedactionCandidatesResponse>(
    `/documents/${documentId}/redaction-candidates`,
    { params, ...(opts as Parameters<typeof api.get>[1]) },
  )
  return data
}

export async function reviewRedactionCandidate(
  documentId: string,
  candidateId: string,
  action: RedactionAction,
  note?: string,
  opts?: { suppressErrorToast?: boolean },
) {
  const { data } = await api.post<RedactionCandidate>(
    `/documents/${documentId}/redaction/candidates/${candidateId}/review`,
    { action, note },
    opts as Parameters<typeof api.post>[2],
  )
  return data
}

export async function applyRedaction(
  documentId: string,
  versionId: string,
  forceAdminApprove = false,
  opts?: { suppressErrorToast?: boolean },
) {
  const { data } = await api.post<ApplyRedactionResponse>(
    `/documents/${documentId}/redaction/apply`,
    { version_id: versionId, force_admin_approve: forceAdminApprove },
    opts as Parameters<typeof api.post>[2],
  )
  return data
}

// A region drawn on a page, for the burned-in redaction. `page` is 0-based; the box is in PDF
// points from the top-left of the unrotated page.
export interface RedactRegion {
  page: number
  x: number
  y: number
  width: number
  height: number
  label?: string
}

export interface RedactRegionsBody {
  reason: string
  version_id: string
  regions: RedactRegion[]
}

export interface RedactRegionsResponse {
  redaction_id: string
  document_id: string
  status: 'queued'
  created_at: string
}

// Queues a redacted copy of a version with the given regions burned in (202). The redacted copy
// arrives later as a new version.
// `suppressErrorToast`: for a caller that reports the failure itself (the Apply dialog), so one
// failure raises one toast. Client-side only; the request is unchanged.
export async function redactRegions(
  documentId: string,
  body: RedactRegionsBody,
  opts?: { suppressErrorToast?: boolean },
) {
  const { data } = await api.post<RedactRegionsResponse>(
    `/documents/${documentId}/redact`,
    body,
    opts as Parameters<typeof api.post>[2],
  )
  return data
}

// downloadUnredactedURL returns the URL the caller can navigate to in
// order to download the source (pre-redaction) version. Backend issues
// a redirect to the storage download endpoint after gating on the
// view_unredacted capability.
export function downloadUnredactedURL(documentId: string, versionId: string): string {
  return `/api/v1/documents/${documentId}/versions/${versionId}/unredacted`
}
