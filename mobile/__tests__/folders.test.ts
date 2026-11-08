// The destination picker. A folder made at the top level of a workspace sits inside the workspace's
// root folder, so the parentless list alone does not have it.

const get = vi.hoisted(() => vi.fn())
vi.mock('../api/client', () => ({ api: { get } }))

import { listFolders } from '../api/folders'

const ROOT = { id: 'root', name: 'Root' }
const OLD = { id: 'old', name: 'Archive' }
const INSIDE = { id: 'in', name: 'Contracts', parent_folder_id: 'root' }

function workspace(parentless: unknown[], inRoot: unknown[] = []) {
  get.mockImplementation(async (_url: string, config: { params: { parent_folder_id?: string } }) =>
    ({ data: { folders: config.params.parent_folder_id === 'root' ? inRoot : parentless } }))
}

beforeEach(() => {
  get.mockReset()
})

describe('listFolders', () => {
  it('offers what is inside the root folder, and still the root folder', async () => {
    workspace([ROOT, OLD], [INSIDE])
    await expect(listFolders('w')).resolves.toEqual([ROOT, OLD, INSIDE])
  })

  it('asks for nothing more when the workspace shows no root folder (a caller here by a grant)', async () => {
    workspace([INSIDE])
    await expect(listFolders('w')).resolves.toEqual([INSIDE])
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('reads every page of the level inside the root folder', async () => {
    get.mockImplementation(async (_url: string, config: { params: { parent_folder_id?: string; page_token?: string } }) => {
      if (!config.params.parent_folder_id) return { data: { folders: [ROOT] } }
      return config.params.page_token
        ? { data: { folders: [{ id: 'b', name: 'B', parent_folder_id: 'root' }] } }
        : { data: { folders: [{ id: 'a', name: 'A', parent_folder_id: 'root' }], next_page_token: 't' } }
    })
    await expect(listFolders('w')).resolves.toMatchObject([{ id: 'root' }, { id: 'a' }, { id: 'b' }])
  })
})
