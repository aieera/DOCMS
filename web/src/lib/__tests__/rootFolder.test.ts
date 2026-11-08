import { describe, it, expect } from 'vitest'
import { findRootFolder, topLevelFolders } from '@/lib/rootFolder'

const f = (id: string, name: string, extra: object = {}) => ({ id, name, ...extra })

describe('findRootFolder', () => {
  it('prefers the auto-created "Root" folder', () => {
    const out = findRootFolder([f('a', 'Quotes'), f('b', 'Root'), f('c', 'Shared Documents')])
    expect(out?.id).toBe('b')
  })

  it('falls back to the seeded "Shared Documents"', () => {
    const out = findRootFolder([f('a', 'Quotes'), f('c', 'Shared Documents')])
    expect(out?.id).toBe('c')
  })

  it('falls back to the oldest parentless folder — never an arbitrary sibling', () => {
    const out = findRootFolder([
      f('a', 'Quotes', { created_at: '2026-08-02T00:00:00Z' }),
      f('b', 'Archive', { created_at: '2026-08-01T00:00:00Z' }),
    ])
    expect(out?.id).toBe('b')
  })

  it('ignores folders that have a parent', () => {
    const out = findRootFolder([
      f('child', 'Root', { parent_folder_id: 'x' }),
      f('top', 'Quotes'),
    ])
    expect(out?.id).toBe('top')
  })

  it('returns undefined for an empty list', () => {
    expect(findRootFolder([])).toBeUndefined()
  })
})

// A workspace has one top level, but two kinds of folder sit on it: the parentless ones (New folder
// used to make those, and ERP Documents has one) and the ones inside the root folder (a bulk upload's,
// a folder moved there). The root folder is the level itself, never a folder on it.
describe('topLevelFolders', () => {
  const root = f('root', 'Root')
  const nazeeb = f('n', 'Nazeeb')
  const transfer = f('t', 'QA Transfer Target', { parent_folder_id: 'root' })

  it('puts what is inside the root folder beside its parentless siblings', () => {
    expect(topLevelFolders([root, nazeeb], [transfer], 'root').map((x) => x.id)).toEqual(['n', 't'])
  })

  it('never lists the root folder itself', () => {
    expect(topLevelFolders([root], [], 'root')).toEqual([])
  })

  it('lists a folder once, whichever list it was in', () => {
    expect(topLevelFolders([root, nazeeb], [nazeeb], 'root').map((x) => x.id)).toEqual(['n'])
  })

  it('holds just the parentless list while the root folder\'s own has not arrived', () => {
    expect(topLevelFolders([root, nazeeb], undefined, 'root').map((x) => x.id)).toEqual(['n'])
  })

  it('has nothing to hide in a workspace with no root folder', () => {
    expect(topLevelFolders([], undefined, undefined)).toEqual([])
  })
})
