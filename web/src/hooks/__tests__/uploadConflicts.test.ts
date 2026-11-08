import { beforeEach, describe, expect, it, vi } from 'vitest'

const getDocuments = vi.hoisted(() => vi.fn())
vi.mock('@/api/documents', () => ({ getDocuments: (...a: unknown[]) => getDocuments(...a) }))

import { findNameConflict } from '../uploadConflicts'

const doc = (id: string, title: string, over: Record<string, unknown> = {}) => ({
  id,
  title,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-02-01T00:00:00Z',
  ...over,
})
const page = (docs: ReturnType<typeof doc>[], next = '') => ({ documents: docs, pagination: { next_page_token: next } })

// The folder holds these; the mock answers a search for `query` the way the service does:
// a case-insensitive "title contains".
function folder(titles: Record<string, string>) {
  getDocuments.mockImplementation(async (_ws: string, params: Record<string, string>) =>
    page(
      Object.entries(titles)
        .filter(([, title]) => title.toLowerCase().includes((params.query ?? '').toLowerCase()))
        .map(([id, title]) => doc(id, title)),
    ),
  )
}

beforeEach(() => {
  getDocuments.mockReset()
})

describe('findNameConflict', () => {
  it('is null when no document in the folder has the name', async () => {
    folder({ a: 'other.pdf' })
    await expect(findNameConflict('ws-1', 'fo-1', 'report.pdf')).resolves.toBeNull()
  })

  it('asks the folder listing for the name, quietly, 50 at a time', async () => {
    folder({})
    await findNameConflict('ws-1', 'fo-1', 'report.pdf')
    expect(getDocuments).toHaveBeenCalledWith(
      'ws-1',
      { folder_id: 'fo-1', query: 'report.pdf', 'pagination.page_size': '50' },
      { suppressErrorToast: true },
    )
  })

  it('finds the document with the same name and names the copy', async () => {
    folder({ d1: 'report.pdf', d2: 'old report.pdf' })
    const found = await findNameConflict('ws-1', 'fo-1', 'report.pdf')
    expect(found).toMatchObject({
      existing: { document_id: 'd1', title: 'report.pdf', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-02-01T00:00:00Z' },
      suggestedName: 'report (2).pdf',
    })
  })

  // A title that merely contains the name is a different document.
  it('does not take a title that only contains the name for a conflict', async () => {
    folder({ d2: 'old report.pdf', d3: 'report.pdf.bak' })
    await expect(findNameConflict('ws-1', 'fo-1', 'report.pdf')).resolves.toBeNull()
  })

  it('matches without regard to case', async () => {
    folder({ d1: 'REPORT.PDF' })
    const found = await findNameConflict('ws-1', 'fo-1', 'report.pdf')
    expect(found?.existing.document_id).toBe('d1')
  })

  it('numbers the copy past the ones already there', async () => {
    folder({ d1: 'report.pdf', d2: 'report (2).pdf', d3: 'report (3).pdf' })
    const found = await findNameConflict('ws-1', 'fo-1', 'report.pdf')
    expect(found?.suggestedName).toBe('report (4).pdf')
    // The numbered names are found by searching the stem.
    expect(getDocuments).toHaveBeenCalledWith(
      'ws-1',
      expect.objectContaining({ folder_id: 'fo-1', query: 'report' }),
      { suppressErrorToast: true },
    )
  })

  it('follows the next-page token until the name turns up', async () => {
    getDocuments
      .mockResolvedValueOnce(page([doc('x', 'report.pdf.bak')], 'tok-2'))
      .mockResolvedValueOnce(page([doc('d1', 'report.pdf')]))
      .mockResolvedValue(page([]))
    const found = await findNameConflict('ws-1', 'fo-1', 'report.pdf')
    expect(found?.existing.document_id).toBe('d1')
    expect(getDocuments).toHaveBeenNthCalledWith(
      2,
      'ws-1',
      { folder_id: 'fo-1', query: 'report.pdf', 'pagination.page_size': '50', 'pagination.page_token': 'tok-2' },
      { suppressErrorToast: true },
    )
  })

  it('stops following a token the server keeps repeating', async () => {
    getDocuments.mockResolvedValue(page([doc('x', 'report.pdf.bak')], 'same'))
    await expect(findNameConflict('ws-1', 'fo-1', 'report.pdf')).resolves.toBeNull()
    expect(getDocuments.mock.calls.length).toBeLessThanOrEqual(3)
  })

  it('reads the older {items} shape too', async () => {
    getDocuments.mockResolvedValue({ items: [doc('d1', 'report.pdf')] })
    const found = await findNameConflict('ws-1', 'fo-1', 'report.pdf')
    expect(found?.existing.document_id).toBe('d1')
  })

  it('still names a copy when the numbered-names search fails', async () => {
    getDocuments.mockImplementation(async (_ws: string, params: Record<string, string>) => {
      if (params.query === 'report') throw new Error('boom')
      return page([doc('d1', 'report.pdf')])
    })
    const found = await findNameConflict('ws-1', 'fo-1', 'report.pdf')
    expect(found?.suggestedName).toBe('report (2).pdf')
  })

  it('rejects when the listing itself fails, so the caller can carry on without a check', async () => {
    getDocuments.mockRejectedValue(new Error('boom'))
    await expect(findNameConflict('ws-1', 'fo-1', 'report.pdf')).rejects.toThrow('boom')
  })
})
