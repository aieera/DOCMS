// Clause library — ADR 0104 §18 F11.
import type { CallOptions } from './callOptions'
import { api } from './client'

export interface Clause {
  id: string
  name: string
  body_text: string
  jurisdiction: string
  tags: string[]
  version: number
  approved_by?: string | null
  approved_at?: string | null
  created_by: string
  created_at: string
  updated_at: string
  search_rank?: number | null
  // Not served yet; each is read only behind its capability key (clauses.category, .fallback,
  // .guidance, .usageCount, .updatedBy: BB-502 to BB-505), so an older service leaves them absent.
  category?: string
  fallback_position?: string
  guidance?: string
  used_in_count?: number
  updated_by_name?: string
  approved_by_name?: string
}

// `suppressErrorToast` (client-side only; the request is unchanged) on every call below: the
// Clauses page reports a failed read or change itself, once, so the client's generic toast would be
// a second message for the same failure. A call that passes no option sends what it always did.

export interface ListClausesParams {
  q?: string
  jurisdiction?: string
  tag?: string
  limit?: number
}

export async function listClauses(params: ListClausesParams = {}, opts?: CallOptions) {
  const qs = new URLSearchParams()
  if (params.q)            qs.set('q', params.q)
  if (params.jurisdiction) qs.set('jurisdiction', params.jurisdiction)
  if (params.tag)          qs.set('tag', params.tag)
  if (params.limit)        qs.set('limit', String(params.limit))
  const query = qs.toString()
  const { data } = await api.get<{ clauses: Clause[]; total: number }>(
    `/clauses${query ? `?${query}` : ''}`,
    opts as Parameters<typeof api.get>[1],
  )
  return data
}

export async function getClause(id: string, opts?: CallOptions) {
  const { data } = await api.get<Clause>(`/clauses/${id}`, opts as Parameters<typeof api.get>[1])
  return data
}

export interface CreateClauseInput {
  name: string
  body_text: string
  jurisdiction?: string
  tags?: string[]
}

export async function createClause(input: CreateClauseInput, opts?: CallOptions) {
  const { data } = await api.post<{ id: string }>('/clauses', input, opts as Parameters<typeof api.post>[2])
  return data
}

// Approval state changes ONLY via approveClause/revokeClauseApproval
// (admin/owner-gated dedicated endpoints) — PATCH deliberately has no
// "approved" field.
export interface PatchClauseInput {
  name?: string
  body_text?: string
  jurisdiction?: string
  tags?: string[]
}

export async function patchClause(id: string, input: PatchClauseInput, opts?: CallOptions) {
  const { data } = await api.patch<Clause>(`/clauses/${id}`, input, opts as Parameters<typeof api.patch>[2])
  return data
}

export async function deleteClause(id: string, opts?: CallOptions) {
  await api.delete(`/clauses/${id}`, opts as Parameters<typeof api.delete>[1])
}

// ── ADR 0104 Phases 2/4 + approval ──────────────────────────────────

export interface ClauseMatch {
  clause_id: string
  clause_name: string
  jurisdiction: string
  approved: boolean
  similarity: number
  chunk_index: number
  matched_text: string
  detected_at: string
}

export interface ClauseVariation {
  normalized_hash: string
  occurrences: number
  sample_text: string
  min_similarity: number
  max_similarity: number
  document_ids: string[]
}

export interface ClauseMatchedDocument {
  id: string
  title: string
  workspace_id: string
}

export interface ClauseVariations {
  variations: ClauseVariation[]
  total_documents: number
  // Non-deleted documents behind the variation rows, for linking to the
  // document detail page (needs workspace_id).
  documents?: ClauseMatchedDocument[]
}

export async function getDocumentClauseMatches(documentId: string, opts?: CallOptions): Promise<ClauseMatch[]> {
  const { data } = await api.get<{ matches: ClauseMatch[] }>(
    `/documents/${documentId}/clause-matches`,
    opts as Parameters<typeof api.get>[1],
  )
  return data?.matches ?? []
}

export async function getClauseVariations(clauseId: string, opts?: CallOptions): Promise<ClauseVariations> {
  const { data } = await api.get<ClauseVariations>(`/clauses/${clauseId}/variations`, opts as Parameters<typeof api.get>[1])
  return data
}

export async function approveClause(clauseId: string, opts?: CallOptions): Promise<void> {
  await api.post(`/clauses/${clauseId}/approve`, undefined, opts as Parameters<typeof api.post>[2])
}

export async function revokeClauseApproval(clauseId: string, opts?: CallOptions): Promise<void> {
  await api.delete(`/clauses/${clauseId}/approve`, opts as Parameters<typeof api.delete>[1])
}
