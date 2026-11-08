// The location picker. A folder made at the top level of a workspace sits inside the workspace's
// root folder, so the parentless list alone does not have it.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import vm from 'node:vm'

const ROOT = { id: 'root', name: 'Root' }
const OLD = { id: 'old', name: 'Archive' }
const INSIDE = { id: 'in', name: 'Contracts', parent_folder_id: 'root' }

// Apps Script has no modules: the .gs file is run, and its functions are the context's globals.
function addon(answer) {
  const paths = []
  const context = vm.createContext({ encodeURIComponent })
  vm.runInContext(readFileSync(resolve(import.meta.dirname, '../Api.gs'), 'utf8'), context)
  context.sedocFetch_ = (_method, path) => {
    paths.push(path)
    return answer(path)
  }
  return { context, paths }
}

// Across the vm boundary an array is another realm's: compare by value.
const plain = (v) => JSON.parse(JSON.stringify(v))

describe('listFolders_', () => {
  it('offers what is inside the root folder, and still the root folder', () => {
    const { context, paths } = addon((path) => ({ folders: path.includes('parent_folder_id=root') ? [INSIDE] : [ROOT, OLD] }))
    expect(plain(context.listFolders_('w'))).toEqual([ROOT, OLD, INSIDE])
    expect(paths).toEqual(['/api/v1/workspaces/w/folders', '/api/v1/workspaces/w/folders?parent_folder_id=root'])
  })

  it('asks for nothing more when the workspace shows no root folder (a caller here by a grant)', () => {
    const { context, paths } = addon(() => ({ folders: [INSIDE] }))
    expect(plain(context.listFolders_('w'))).toEqual([INSIDE])
    expect(paths).toHaveLength(1)
  })
})
