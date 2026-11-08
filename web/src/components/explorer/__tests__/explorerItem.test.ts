import { describe, expect, it } from 'vitest'

import type { Document, Folder } from '@/types/api'
import {
  SORT_API,
  defaultDir,
  extOf,
  filesSize,
  isExplorerSort,
  isOnHold,
  isSortDir,
  num,
  parseExplorerSearch,
  sortFolders,
  toFileItem,
  toFolderItem,
  withoutKeys,
} from '../explorerItem'

function folder(over: Partial<Folder> = {}): Folder {
  return {
    id: 'f-1',
    workspace_id: 'w-1',
    name: 'Contracts',
    path: '/Contracts',
    document_count: 0,
    created_at: '2026-01-01T00:00:00Z',
    ...over,
  }
}

function file(over: Partial<Document> = {}): Document {
  return {
    id: 'd-1',
    tenant_id: 't-1',
    workspace_id: 'w-1',
    title: 'Q3 report.pdf',
    lifecycle_state: 'LIFECYCLE_STATE_ACTIVE',
    mime_type: 'application/pdf',
    total_size_bytes: 0,
    version_count: 1,
    tags: [],
    created_by: 'u-1',
    created_by_name: 'Ada',
    created_at: '2026-01-01T00:00:00Z',
    has_thumbnail: false,
    ...over,
  }
}

describe('num', () => {
  it('reads a finite number, a numeric string, and nothing else', () => {
    expect(num('abc')).toBe(0)
    expect(num(undefined)).toBe(0)
    expect(num('7')).toBe(7)
    expect(num(7)).toBe(7)
    expect(num(null)).toBe(0)
    expect(num(Infinity)).toBe(0)
    expect(num(NaN)).toBe(0)
  })
})

describe('toFolderItem', () => {
  it('sums the int64 counts, which arrive as strings, as numbers (never concatenated)', () => {
    expect(toFolderItem(folder({ document_count: '12' as never, child_folder_count: '3' as never })).itemCount).toBe(15)
  })

  it('falls back to the legacy children_count', () => {
    expect(toFolderItem(folder({ document_count: 2, children_count: 1 })).itemCount).toBe(3)
  })

  it('prefers child_folder_count over children_count', () => {
    expect(toFolderItem(folder({ document_count: 2, child_folder_count: 4, children_count: 1 })).itemCount).toBe(6)
  })

  it('carries the key, id, name and folder, and modified falls back to created_at', () => {
    const f = folder({ id: 'f-9', name: 'Legal', updated_at: '2026-02-02T00:00:00Z' })
    const item = toFolderItem(f)
    expect(item).toMatchObject({ kind: 'folder', key: 'folder:f-9', id: 'f-9', name: 'Legal', modified: '2026-02-02T00:00:00Z' })
    expect(item.folder).toBe(f)
    expect(toFolderItem(folder()).modified).toBe('2026-01-01T00:00:00Z')
  })
})

describe('toFileItem', () => {
  it('reads the size as a number, the key as doc:<id> and the name as the title', () => {
    const d = file({ id: 'd-7', title: 'NDA.docx', total_size_bytes: '2048' as never })
    const item = toFileItem(d)
    expect(item).toMatchObject({ kind: 'file', key: 'doc:d-7', id: 'd-7', name: 'NDA.docx', size: 2048 })
    expect(item.doc).toBe(d)
  })

  it('modified is updated_at, else created_at', () => {
    expect(toFileItem(file({ updated_at: '2026-03-03T00:00:00Z' })).modified).toBe('2026-03-03T00:00:00Z')
    expect(toFileItem(file()).modified).toBe('2026-01-01T00:00:00Z')
  })
})

describe('filesSize', () => {
  it('sums the file sizes and ignores folders', () => {
    expect(
      filesSize([
        toFileItem(file({ total_size_bytes: '1024' as never })),
        toFileItem(file({ total_size_bytes: '2048' as never })),
        toFolderItem(folder()),
      ]),
    ).toBe(3072)
  })

  it('takes any iterable, and an empty one is zero', () => {
    expect(filesSize(new Set([toFileItem(file({ total_size_bytes: 5 }))]))).toBe(5)
    expect(filesSize([])).toBe(0)
  })
})

describe('withoutKeys', () => {
  const a = toFolderItem(folder({ id: 'a' }))
  const b = toFileItem(file({ id: 'b' }))
  const c = toFileItem(file({ id: 'c' }))

  it('drops the items whose key is in the set, keeping the order', () => {
    expect(withoutKeys([a, b, c], new Set(['doc:b']))).toEqual([a, c])
    expect(withoutKeys([a, b, c], new Set(['folder:a', 'doc:c']))).toEqual([b])
  })

  it('is the very same list when there is nothing to drop (a memo on it keeps its identity)', () => {
    const items = [a, b, c]
    expect(withoutKeys(items, new Set())).toBe(items)
  })

  it('ignores keys that are not in the list, and leaves the list it was given alone', () => {
    const items = [a, b]
    expect(withoutKeys(items, new Set(['doc:zzz']))).toEqual([a, b])
    withoutKeys(items, new Set(['doc:b']))
    expect(items).toEqual([a, b])
  })
})

describe('extOf', () => {
  it.each([
    ['Q3 report.pdf', 'PDF'],
    ['archive.tar.gz', 'GZ'],
    ['README', ''],
    ['x.verylongext', ''],
    ['trailing.', ''],
    ['photo.JPeG', 'JPEG'],
  ])('%j has the extension %j', (title, ext) => {
    expect(extOf(toFileItem(file({ title })))).toBe(ext)
  })

  it('is empty for a folder, even one named like a file', () => {
    expect(extOf(toFolderItem(folder({ name: 'v1.2' })))).toBe('')
  })
})

describe('sortFolders', () => {
  const names = (fs: Folder[]) => fs.map((f) => f.name)

  it('sorts names naturally, ignoring case: 2 before 10', () => {
    expect(names(sortFolders([folder({ name: 'b10' }), folder({ name: 'B2' }), folder({ name: 'a' })], 'name', 'asc'))).toEqual([
      'a',
      'B2',
      'b10',
    ])
  })

  it('reverses for desc', () => {
    expect(names(sortFolders([folder({ name: 'a' }), folder({ name: 'b' })], 'name', 'desc'))).toEqual(['b', 'a'])
  })

  it('sorts by type like by name: every folder has the same type', () => {
    expect(names(sortFolders([folder({ name: 'b' }), folder({ name: 'a' })], 'type', 'asc'))).toEqual(['a', 'b'])
  })

  it('sorts by modified (updated_at, else created_at), ties by name ascending', () => {
    const fs = [
      folder({ id: '1', name: 'b', created_at: '2026-01-01T00:00:00Z' }),
      folder({ id: '2', name: 'a', created_at: '2026-01-01T00:00:00Z' }),
      folder({ id: '3', name: 'c', created_at: '2025-01-01T00:00:00Z', updated_at: '2026-06-01T00:00:00Z' }),
    ]
    expect(names(sortFolders(fs, 'modified', 'desc'))).toEqual(['c', 'a', 'b'])
    expect(names(sortFolders(fs, 'modified', 'asc'))).toEqual(['a', 'b', 'c'])
  })

  it('sorts by item count as numbers (strings from the wire), ties by name ascending', () => {
    const fs = [
      folder({ name: 'many', document_count: '10' as never }),
      folder({ name: 'few', document_count: '9' as never }),
      folder({ name: 'also-few', document_count: 9 }),
    ]
    expect(names(sortFolders(fs, 'size', 'desc'))).toEqual(['many', 'also-few', 'few'])
    expect(names(sortFolders(fs, 'size', 'asc'))).toEqual(['also-few', 'few', 'many'])
  })

  it('puts a folder with no date last for modified/desc and first for asc', () => {
    const undated = folder({ id: 'u', name: 'undated', created_at: undefined, updated_at: undefined })
    const fs = [
      folder({ id: '1', name: 'old', created_at: '2020-01-01T00:00:00Z' }),
      undated,
      folder({ id: '2', name: 'new', created_at: '2026-01-01T00:00:00Z' }),
    ]
    expect(names(sortFolders(fs, 'modified', 'desc'))).toEqual(['new', 'old', 'undated'])
    expect(names(sortFolders(fs, 'modified', 'asc'))).toEqual(['undated', 'old', 'new'])
  })

  it('sorts names in the given locale, the UI language by default', () => {
    // Latin letters sort before Arabic ones in English and after them in Arabic.
    const fs = [folder({ name: 'a' }), folder({ name: '\u0628' })]
    expect(names(sortFolders(fs, 'name', 'asc', 'en-u-nu-latn'))).toEqual(['a', '\u0628'])
    expect(names(sortFolders(fs, 'name', 'asc', 'ar-u-nu-latn'))).toEqual(['\u0628', 'a'])
  })

  it('does not mutate its input', () => {
    const fs = [folder({ name: 'b' }), folder({ name: 'a' })]
    sortFolders(fs, 'name', 'asc')
    expect(names(fs)).toEqual(['b', 'a'])
  })

  it('builds no collator while comparing: one lookup serves the whole sort', () => {
    const real = Intl.Collator
    let built = 0
    // A constructor spy: every `new Intl.Collator(...)` during the sort is counted.
    Intl.Collator = function (this: unknown, ...args: ConstructorParameters<typeof Intl.Collator>) {
      built++
      return new real(...args)
    } as unknown as typeof Intl.Collator
    try {
      const many = Array.from({ length: 200 }, (_, i) => folder({ id: `f-${i}`, name: `n${(i * 37) % 200}` }))
      sortFolders(many, 'name', 'asc')
      sortFolders(many, 'name', 'desc')
    } finally {
      Intl.Collator = real
    }
    expect(built).toBeLessThanOrEqual(1)
  })
})

describe('isOnHold', () => {
  it('is true for a file whose wire state is the legal-hold enum or the short form', () => {
    expect(isOnHold(toFileItem(file({ lifecycle_state: 'LIFECYCLE_STATE_LEGAL_HOLD' })))).toBe(true)
    expect(isOnHold(toFileItem(file({ lifecycle_state: 'legal_hold' })))).toBe(true)
  })

  it('is false for any other state, and for a folder', () => {
    expect(isOnHold(toFileItem(file({ lifecycle_state: 'LIFECYCLE_STATE_ACTIVE' })))).toBe(false)
    expect(isOnHold(toFolderItem(folder()))).toBe(false)
  })
})

describe('parseExplorerSearch', () => {
  it('drops everything invalid: an unknown sort or dir, an empty string, a non-string', () => {
    expect(parseExplorerSearch({ sort: 'bogus', dir: 'sideways', folder: '', q: 42 })).toEqual({})
    expect(Object.keys(parseExplorerSearch({ sort: 'bogus', dir: 'sideways', folder: '', q: 42 }))).toEqual([])
  })

  it('keeps every valid field', () => {
    expect(parseExplorerSearch({ sort: 'size', dir: 'desc', folder: 'f-1', doc: 'd-1', q: 'nda' })).toEqual({
      sort: 'size',
      dir: 'desc',
      folder: 'f-1',
      doc: 'd-1',
      q: 'nda',
    })
  })

  it('accepts all four sorts and both directions', () => {
    for (const sort of ['name', 'modified', 'size', 'type'] as const) expect(parseExplorerSearch({ sort }).sort).toBe(sort)
    for (const dir of ['asc', 'desc'] as const) expect(parseExplorerSearch({ dir }).dir).toBe(dir)
  })

  it('slices q to 200 characters', () => {
    expect(parseExplorerSearch({ q: 'x'.repeat(300) }).q).toHaveLength(200)
  })

  it('drops a q of only whitespace, keeps one with whitespace around text', () => {
    expect(parseExplorerSearch({ q: ' ' })).toEqual({})
    expect(parseExplorerSearch({ q: ' \t\n ' })).toEqual({})
    expect(parseExplorerSearch({ q: ' nda ' })).toEqual({ q: ' nda ' })
  })

  it('drops a q that is only whitespace once it is capped', () => {
    expect(parseExplorerSearch({ q: `${' '.repeat(250)}nda` })).toEqual({})
    expect(parseExplorerSearch({ q: `${' '.repeat(150)}nda` }).q).toBe(`${' '.repeat(150)}nda`)
  })

  it('caps q by code points: no lone surrogate survives the cut', () => {
    // 199 letters then an astral character (two UTF-16 units): slice(0, 200) would cut it in half.
    const q = parseExplorerSearch({ q: `${'x'.repeat(199)}\u{1F600}tail` }).q as string
    expect(Array.from(q)).toHaveLength(200)
    expect(q.endsWith('\u{1F600}')).toBe(true)
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(q)).toBe(false)
  })

  it('ignores unknown keys', () => {
    expect(parseExplorerSearch({ page: '3', tab: 'x' })).toEqual({})
  })
})

describe('isExplorerSort / isSortDir', () => {
  it('accept exactly the four sorts and the two directions', () => {
    for (const v of ['name', 'modified', 'size', 'type']) expect(isExplorerSort(v)).toBe(true)
    for (const v of ['asc', 'desc']) expect(isSortDir(v)).toBe(true)
  })

  it('reject anything else, including non-strings and the other guard\'s values', () => {
    for (const v of ['bogus', '', 'Name', 'asc', undefined, null, 3, {}]) expect(isExplorerSort(v)).toBe(false)
    for (const v of ['x', '', 'ASC', 'name', undefined, null, 1, {}]) expect(isSortDir(v)).toBe(false)
  })
})

describe('defaultDir', () => {
  it('is ascending for name and type, descending for modified and size', () => {
    expect(defaultDir('name')).toBe('asc')
    expect(defaultDir('type')).toBe('asc')
    expect(defaultDir('modified')).toBe('desc')
    expect(defaultDir('size')).toBe('desc')
  })
})

describe('SORT_API', () => {
  it('maps each sort to the server column', () => {
    expect(SORT_API).toEqual({ name: 'title', modified: 'updated_at', size: 'size_bytes', type: 'mime_type' })
  })
})
