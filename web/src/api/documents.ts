import { api } from './client'
import { unwrapList } from '@/lib/unwrapList'
import type { Document, Version, PaginatedResponse } from '@/types/api'

// DuplicateMatch is an existing document whose content (by version
// sha256) matches a file about to be uploaded.
export interface DuplicateMatch {
  document_id: string
  title: string
  workspace_id: string
  folder_id?: string
  created_at: string
}

// findDuplicateDocuments asks the backend whether any existing document
// already holds this content hash, scoped to the target workspace. The
// server permission-filters the result to folders the caller can access.
export async function findDuplicateDocuments(
  sha256: string,
  workspaceId?: string,
): Promise<DuplicateMatch[]> {
  const { data } = await api.get<{ matches: DuplicateMatch[]; count: number }>(
    '/documents/duplicates',
    { params: { sha256, ...(workspaceId ? { workspace_id: workspaceId } : {}) } },
  )
  return data.matches ?? []
}

// `suppressErrorToast` (client-side only): the explorer reports a list that failed to load itself
// (an error state, or one toast), so the client's generic toast would be a second message for it.
export async function getDocuments(
  workspaceId: string,
  params: Record<string, string> = {},
  opts?: { suppressErrorToast?: boolean },
) {
  const { data } = await api.get<PaginatedResponse<Document>>(
    `/workspaces/${workspaceId}/documents`,
    { params, ...opts },
  )
  return data
}

// `suppressErrorToast` is for callers that fetch many documents and report (or
// drop) the failures themselves, so one deleted or unreadable document does not
// raise its own toast. Client-side only; the request is unchanged.
export async function getDocument(id: string, opts?: { suppressErrorToast?: boolean }) {
  const { data } = await api.get<Document>(`/documents/${id}`, opts as Parameters<typeof api.get>[1])
  return data
}

// CreateDocument + CreateVersion are the two halves of the full upload
// flow that the storage uploads/{initiate,complete} pair doesn't cover:
// storage owns the bytes, document owns the row that ties bytes to a
// workspace. Without these calls a file lands in MinIO with no
// documents row pointing at it — invisible in the UI.

// `suppressErrorToast`: the upload flow reports its own failure ("<file> — <reason>"), so the
// client's generic toast would be a second message for the same thing. Client-side only.
export async function createDocument(
  input: {
    workspace_id: string
    folder_id?: string
    title: string
    description?: string
    region_pin?: string
    tags?: string[]
  },
  opts?: { suppressErrorToast?: boolean },
) {
  const { data } = await api.post<Document>('/documents', input, opts as Parameters<typeof api.post>[2])
  return data
}

/** Create a note/wiki — a document (doc_type=note|wiki) with no file upload.
 *  Content is added later as a collaborative markdown version. Returns the
 *  new document (incl. doc_type) so the caller can navigate + open the
 *  editor. */
// `suppressErrorToast` (client-side only): the explorer reports a failed note itself, so the
// client's generic toast would be a second message for it.
export async function createNote(
  input: {
    workspace_id: string
    folder_id: string
    title?: string
    doc_type?: 'note' | 'wiki'
  },
  opts?: { suppressErrorToast?: boolean },
) {
  const { data } = await api.post<Document>('/notes', input, opts as Parameters<typeof api.post>[2])
  return data
}

/** The version that holds a note's saved text. `created` is false when the text was already the
 *  current version's: no version was made, and `version_id` names that one. */
export interface NoteVersionSaved {
  version_id: string
  version_number: number
  created: boolean
  created_at: string
}

/**
 * Saves a note's (or wiki page's) text as its next version: the document service uploads it as
 * markdown through storage and writes the version like any upload (owner decision 5). A refusal
 * (legal hold, record, WORM, no edit right) rejects with the server's reason.
 */
export async function saveNoteVersion(
  documentId: string,
  input: { content: string; base_version_id?: string },
  opts?: { suppressErrorToast?: boolean },
) {
  const { data } = await api.post<NoteVersionSaved>(
    `/notes/${documentId}/versions`,
    input,
    opts as Parameters<typeof api.post>[2],
  )
  return data
}

// `suppressErrorToast`: the upload flow reports its own failure ("<file> — <reason>"), so the
// client's generic toast would be a second message for the same thing (SD-08). Client-side only.
export async function createVersion(
  input: {
    document_id: string
    content_blob_id: string
    change_summary?: string
  },
  opts?: { suppressErrorToast?: boolean },
) {
  const { data } = await api.post<Version>(
    `/documents/${input.document_id}/versions`,
    {
      content_blob_id: input.content_blob_id,
      change_summary: input.change_summary,
    },
    opts as Parameters<typeof api.post>[2],
  )
  return data
}

// `suppressErrorToast`: for a caller that reports the failure itself (tags and description in the
// explorer pane), so one failure raises one toast. Client-side only; the request is unchanged.
export async function updateDocument(id: string, body: Partial<Document>, opts?: { suppressErrorToast?: boolean }) {
  const { data } = await api.patch<Document>(`/documents/${id}`, body, opts as Parameters<typeof api.patch>[2])
  return data
}

// `suppressErrorToast` (here and on moveDocument, updateFolder and deleteFolder) is for a caller
// that runs the call in a batch and reports one summary itself, so a failed batch is not also N
// generic toasts. Client-side only; the request is unchanged.
export async function deleteDocument(id: string, opts?: { suppressErrorToast?: boolean }) {
  await api.delete(`/documents/${id}`, opts as Parameters<typeof api.delete>[1])
}

// The field is `target_folder_id`, matching MoveDocumentRequest in
// proto/sedoc/v1/document.proto. Sending `folder_id` is not a rejected
// request but a silently ignored one: the gateway drops the unknown key
// and the required field arrives empty, so every move failed with a
// bare 400 "required" while the drag itself looked perfect.
export async function moveDocument(id: string, folderId: string, opts?: { suppressErrorToast?: boolean }) {
  const { data } = await api.post<Document>(
    `/documents/${id}/move`,
    { target_folder_id: folderId },
    opts as Parameters<typeof api.post>[2],
  )
  return data
}

// copyDocument creates a new document row in the target folder that
// shares the same current version + content blob as the source.
// Shallow copy at the version level: versions / share-links / comments
// / annotations / OCR / chunks stay with the source doc.
// `suppressErrorToast`: for a caller that reports the failure itself (useCopyDocument's toast), so
// one failure raises one toast. Client-side only; the request is unchanged.
export async function copyDocument(id: string, folderId: string, opts?: { suppressErrorToast?: boolean }) {
  const { data } = await api.post<Document>(
    `/documents/${id}/copy`,
    { target_folder_id: folderId },
    opts as Parameters<typeof api.post>[2],
  )
  return data
}

// `suppressErrorToast` (client-side only) on getDownloadURL and getVersions: a batch of downloads
// reports its failures in one summary toast, so the client's generic toast per call is noise.
export async function getDownloadURL(documentId: string, versionId: string, opts?: { suppressErrorToast?: boolean }) {
  const { data } = await api.get<{ url: string; expires_at: string }>(
    `/storage/downloads/${documentId}/${versionId}`,
    opts as Parameters<typeof api.get>[1],
  )
  return data
}

export async function getVersions(documentId: string, opts?: { suppressErrorToast?: boolean }): Promise<Version[]> {
  // H-3 / Wave 5 pattern 3: grpc-gateway wraps ListVersionsResponse
  // as { versions: [...] } but legacy deploys returned a bare array.
  // unwrapList accepts both and throws UnknownListShapeError on any
  // other shape (e.g. an error envelope), routing the failure to
  // the consuming hook's isError branch instead of silently rendering
  // "no versions" on a malformed response.
  const { data } = await api.get<unknown>(`/documents/${documentId}/versions`, opts as Parameters<typeof api.get>[1])
  return unwrapList<Version>(data, 'versions')
}

// `suppressErrorToast`: for a caller that reports the failure itself (the version list's Restore).
// Client-side only; the request is unchanged.
export async function restoreVersion(documentId: string, versionId: string, opts?: { suppressErrorToast?: boolean }) {
  const { data } = await api.post(
    `/documents/${documentId}/versions/${versionId}/restore`,
    undefined,
    opts as Parameters<typeof api.post>[2],
  )
  return data
}

// Phase 9 — named versions. Empty label clears any existing one.
// Backend enforces "edit" capability on the document; surfaces 403
// via the standard error envelope.
// `suppressErrorToast`: for a caller that reports the failure itself (the version row's label
// editor), so one failure raises one toast. Client-side only; the request is unchanged.
export async function setVersionLabel(documentId: string, versionId: string, label: string, opts?: { suppressErrorToast?: boolean }) {
  const { data } = await api.patch<{
    id: string
    document_id: string
    version_number: number
    label: string
  }>(`/documents/${documentId}/versions/${versionId}/label`, { label }, opts as Parameters<typeof api.patch>[2])
  return data
}

// The lifecycle actions of POST /documents/{id}/lifecycle, in the client's snake_case. The wire
// carries the proto enum name (LifecycleAction in proto/sedoc/v1/common.proto): `LIFECYCLE_ACTION_`
// plus the action in upper case.
export type LifecycleAction =
  | 'submit_for_review'
  | 'approve'
  | 'reject'
  | 'supersede'
  | 'archive'
  | 'dispose'
  | 'apply_hold'
  | 'release_hold'
  | 'restore'

// Moves a document through its lifecycle and returns the updated document. The server refuses a
// held document (423) and a submit with no version (409).
// `suppressErrorToast`: for a caller that reports the failure itself (the viewer's Submit for
// approval maps both to its own messages: `lifecycleErrorMessage`, lib/refusals), so one failure
// raises one toast. Client-side only; the request is unchanged.
export async function transitionLifecycle(
  id: string,
  action: LifecycleAction,
  reason?: string,
  opts?: { suppressErrorToast?: boolean },
) {
  const body: { action: string; reason?: string } = { action: `LIFECYCLE_ACTION_${action.toUpperCase()}` }
  if (reason !== undefined) body.reason = reason
  const { data } = await api.post<Document>(`/documents/${id}/lifecycle`, body, opts as Parameters<typeof api.post>[2])
  return data
}

// Phase 5 — per-document retention exemption. Distinct from legal hold:
// holds are litigation-driven and freeze ALL lifecycle changes;
// exemption is a business waiver that just excludes the document from
// the retention sweep. Reason is required when exempt=true so the
// audit event (dms.document.retention_exempt_set.v1) carries the
// business justification an FRCP reviewer would expect.
// `suppressErrorToast` (client-side only; the request is unchanged): the exemption toggle reports
// its own failure, once (PF-14).
export async function setRetentionExempt(
  documentId: string,
  exempt: boolean,
  reason?: string,
  opts?: { suppressErrorToast?: boolean },
) {
  await api.post(
    `/documents/${documentId}/retention-exempt`,
    { exempt, reason: reason ?? '' },
    opts as Parameters<typeof api.post>[2],
  )
}
