// Every clause call takes an additive `suppressErrorToast` (client-side only; PF-17): the Clauses
// page reports a failed read or change itself, once, so the client's generic toast would be a
// second message for the same failure. The request is unchanged, and a call that passes no option
// sends exactly what it always did.
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/api/client'
import {
  approveClause,
  createClause,
  deleteClause,
  getClause,
  getClauseVariations,
  getDocumentClauseMatches,
  listClauses,
  patchClause,
  revokeClauseApproval,
} from '@/api/clauses'

const SILENT = { suppressErrorToast: true }

afterEach(() => {
  vi.restoreAllMocks()
})

describe('api/clauses: suppressErrorToast on reads', () => {
  it('listClauses keeps its query string and forwards the option as the request config', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({ data: { clauses: [], total: 0 } })
    await listClauses({ q: 'term', jurisdiction: 'UAE', tag: 'nda', limit: 50 }, SILENT)
    expect(get).toHaveBeenLastCalledWith('/clauses?q=term&jurisdiction=UAE&tag=nda&limit=50', SILENT)
    await listClauses()
    expect(get).toHaveBeenLastCalledWith('/clauses', undefined)
  })

  it('getClause forwards the option', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({ data: { id: 'c1' } })
    await getClause('c1', SILENT)
    expect(get).toHaveBeenLastCalledWith('/clauses/c1', SILENT)
    await getClause('c1')
    expect(get).toHaveBeenLastCalledWith('/clauses/c1', undefined)
  })

  it('getClauseVariations forwards the option', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({ data: { variations: [], total_documents: 0 } })
    await getClauseVariations('c1', SILENT)
    expect(get).toHaveBeenLastCalledWith('/clauses/c1/variations', SILENT)
    await getClauseVariations('c1')
    expect(get).toHaveBeenLastCalledWith('/clauses/c1/variations', undefined)
  })

  it('getDocumentClauseMatches forwards the option and still unwraps the matches', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({ data: { matches: [{ clause_id: 'c1' }] } })
    await expect(getDocumentClauseMatches('d1', SILENT)).resolves.toEqual([{ clause_id: 'c1' }])
    expect(get).toHaveBeenLastCalledWith('/documents/d1/clause-matches', SILENT)
    await getDocumentClauseMatches('d1')
    expect(get).toHaveBeenLastCalledWith('/documents/d1/clause-matches', undefined)
  })
})

describe('api/clauses: suppressErrorToast on changes', () => {
  it('createClause posts the input and forwards the option', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { id: 'c1' } })
    const input = { name: 'Term', body_text: 'Text', tags: ['a'] }
    await createClause(input, SILENT)
    expect(post).toHaveBeenLastCalledWith('/clauses', input, SILENT)
    await createClause(input)
    expect(post).toHaveBeenLastCalledWith('/clauses', input, undefined)
  })

  it('patchClause patches the input and forwards the option', async () => {
    const patch = vi.spyOn(api, 'patch').mockResolvedValue({ data: { id: 'c1' } })
    await patchClause('c1', { name: 'New' }, SILENT)
    expect(patch).toHaveBeenLastCalledWith('/clauses/c1', { name: 'New' }, SILENT)
    await patchClause('c1', { name: 'New' })
    expect(patch).toHaveBeenLastCalledWith('/clauses/c1', { name: 'New' }, undefined)
  })

  it('deleteClause forwards the option in the request config', async () => {
    const del = vi.spyOn(api, 'delete').mockResolvedValue({ data: undefined })
    await deleteClause('c1', SILENT)
    expect(del).toHaveBeenLastCalledWith('/clauses/c1', SILENT)
    await deleteClause('c1')
    expect(del).toHaveBeenLastCalledWith('/clauses/c1', undefined)
  })

  it('approveClause posts with no body and forwards the option', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: undefined })
    await approveClause('c1', SILENT)
    expect(post).toHaveBeenLastCalledWith('/clauses/c1/approve', undefined, SILENT)
    await approveClause('c1')
    expect(post).toHaveBeenLastCalledWith('/clauses/c1/approve', undefined, undefined)
  })

  it('revokeClauseApproval deletes the approval and forwards the option', async () => {
    const del = vi.spyOn(api, 'delete').mockResolvedValue({ data: undefined })
    await revokeClauseApproval('c1', SILENT)
    expect(del).toHaveBeenLastCalledWith('/clauses/c1/approve', SILENT)
    await revokeClauseApproval('c1')
    expect(del).toHaveBeenLastCalledWith('/clauses/c1/approve', undefined)
  })
})
