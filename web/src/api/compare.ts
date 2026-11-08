// Cross-format compare — ADR 0101 §18 F8.
import { api } from './client'

export type DiffOp = 'equal' | 'insert' | 'delete'

export interface DiffOperation {
  op: DiffOp
  text: string
}

export interface CompareSideMeta {
  id: string
  title: string
  version_id: string
  text_chars: number
}

export interface CompareResponse {
  doc_a: CompareSideMeta
  doc_b: CompareSideMeta
  granularity: 'paragraph' | 'word' | 'semantic'
  diff: { operations: DiffOperation[] }
  summary: { added_chars: number; removed_chars: number; changed_blocks: number }
  truncated: boolean
}

export interface CompareRequest {
  doc_a_id: string
  version_a_id?: string
  doc_b_id: string
  version_b_id?: string
  granularity?: 'paragraph' | 'word' | 'semantic'
}

/** The 422 of `POST /compare`: one side has no extracted text to diff (`side` is `a` or `b`). */
export interface CompareRefusal {
  side?: 'a' | 'b'
  reason?: 'no_canonical_text'
}

// `suppressErrorToast` (client-side only): the dialog says why in place, so the client's own toast
// would be a second message for it. The request is unchanged.
export async function compareDocuments(req: CompareRequest, opts?: { suppressErrorToast?: boolean }) {
  const { data } = await api.post<CompareResponse>('/compare', req, opts as Parameters<typeof api.post>[2])
  return data
}
