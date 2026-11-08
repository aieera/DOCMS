import { beforeEach, describe, expect, it, vi } from 'vitest'

const getFolders = vi.hoisted(() => vi.fn())
vi.mock('@/api/workspaces', () => ({ getFolders }))

import { getFolderChoices } from '../folderChoices'

const ROOT = { id: 'root', name: 'Root' }
const OLD = { id: 'old', name: 'Archive' }
const INSIDE = { id: 'in', name: 'Contracts', parent_folder_id: 'root' }

function workspace(parentless: unknown[], inRoot: unknown[] = []) {
  getFolders.mockImplementation(async (_ws: string, parentId?: string) => (parentId === 'root' ? inRoot : parentless))
}

beforeEach(() => {
  getFolders.mockReset()
})

describe('getFolderChoices', () => {
  it('lists the root folder first, then what is inside it and the parentless folders, by name', async () => {
    workspace([{ id: 'z', name: 'Zebra' }, ROOT, OLD], [INSIDE])
    await expect(getFolderChoices('w')).resolves.toEqual([ROOT, OLD, INSIDE, { id: 'z', name: 'Zebra' }])
    expect(getFolders).toHaveBeenCalledWith('w', 'root')
  })

  it('keeps the root folder: files at the top level are in it, and a saved rule may name it', async () => {
    workspace([ROOT])
    await expect(getFolderChoices('w')).resolves.toEqual([ROOT])
  })

  it('asks for nothing more when the workspace shows no root folder (a caller here by a grant)', async () => {
    workspace([INSIDE])
    await expect(getFolderChoices('w')).resolves.toEqual([INSIDE])
    expect(getFolders).toHaveBeenCalledTimes(1)
  })

  it('fails when the second list does: half a level must not read as the level', async () => {
    getFolders.mockImplementation(async (_ws: string, parentId?: string) => {
      if (parentId) throw new Error('nope')
      return [ROOT]
    })
    await expect(getFolderChoices('w')).rejects.toThrow('nope')
  })
})

// A folder made at the top level sits inside the root folder, so a page that reads the parentless
// list alone never offers it. Most of these pages have no test of their own.
describe('the pages that pick or name a folder', () => {
  const pages = import.meta.glob(
    ['/src/routes/_authenticated/admin/**/*.tsx', '/src/components/admin/*.tsx', '/src/components/documents/DashboardUploadDialog.tsx'],
    { query: '?raw', import: 'default', eager: true },
  ) as Record<string, string>

  it('finds the pages', () => {
    expect(Object.keys(pages).length).toBeGreaterThan(5)
  })

  it.each(Object.keys(pages))('%s does not read the parentless list by itself', (path) => {
    expect(pages[path]).not.toMatch(/\bgetFolders\(|\buseFolders\(/)
  })
})
