// The command matrix (spec §4.3) as one pure function: the command bar, the keyboard and the
// menus all ask it, so they cannot disagree. Every selection shape × every command × both roles.

import { describe, expect, it } from 'vitest'

import { toFileItem, toFolderItem, type ExplorerItem } from '@/components/explorer/explorerItem'
import type { Document, Folder } from '@/types/api'

import { commandState, EXPLORER_COMMANDS, type CommandState, type ExplorerCommand } from '../commandMatrix'

const folder = (id: string) =>
  toFolderItem({ id, name: id, workspace_id: 'ws', path: `/${id}`, document_count: 0, created_at: '2026-01-01T00:00:00Z' } as Folder)
const file = (id: string, lifecycle_state = 'active') =>
  toFileItem({ id, title: `${id}.pdf`, workspace_id: 'ws', lifecycle_state, created_at: '2026-01-01T00:00:00Z' } as Document)

const FOLDER_A = folder('fa')
const FILE_A = file('da')
const FILE_B = file('db')
// The wire sends the proto enum as often as the short form: both count as held.
const HELD = file('dh', 'LIFECYCLE_STATE_LEGAL_HOLD')
const HELD_SHORT = file('dh2', 'legal_hold')

const ON: CommandState = { enabled: true }
const OFF: CommandState = { enabled: false }
const block = (key: string, count?: number): CommandState => ({
  enabled: true,
  block: count === undefined ? { key } : { key, count },
})
const FOLDER_DOWNLOAD = block('explorer.block.folder_download')
const MANAGE_ROLE = block('explorer.block.manage_role')
const HOLD = (n: number) => block('explorer.block.legal_hold', n)

const MANAGER = { manage: true, hasRoot: true }
const MEMBER = { manage: false, hasRoot: true }

type Shape = { name: string; items: ExplorerItem[] }
const SHAPES: Record<string, Shape> = {
  none: { name: 'nothing selected', items: [] },
  oneFile: { name: 'one file', items: [FILE_A] },
  oneFolder: { name: 'one folder', items: [FOLDER_A] },
  twoFiles: { name: 'two files', items: [FILE_A, FILE_B] },
  mixed: { name: 'a folder and a file', items: [FOLDER_A, FILE_B] },
  held: { name: 'one file under legal hold', items: [HELD] },
}

// Expected state per command for each shape, as [manager, member].
type Expected = Record<ExplorerCommand, [CommandState, CommandState]>
const both = (s: CommandState): [CommandState, CommandState] => [s, s]
const TABLE: Record<keyof typeof SHAPES, Expected> = {
  none: {
    newFolder: both(ON), upload: both(ON), newNote: both(ON),
    download: both(OFF), share: both(OFF), rename: both(OFF), move: both(OFF), delete: both(OFF),
    tag: both(OFF), export: both(OFF), quickLook: both(OFF),
  },
  oneFile: {
    newFolder: both(ON), upload: both(ON), newNote: both(ON),
    download: both(ON), share: both(ON), rename: both(ON), move: both(ON), delete: both(ON),
    tag: both(ON), export: both(ON), quickLook: both(ON),
  },
  oneFolder: {
    newFolder: both(ON), upload: both(ON), newNote: both(ON),
    download: both(FOLDER_DOWNLOAD),
    share: [ON, MANAGE_ROLE], rename: [ON, MANAGE_ROLE],
    move: both(ON),
    delete: [ON, MANAGE_ROLE],
    tag: both(OFF), export: both(OFF), quickLook: both(OFF),
  },
  twoFiles: {
    newFolder: both(ON), upload: both(ON), newNote: both(ON),
    download: both(ON), share: both(OFF), rename: both(OFF), move: both(ON), delete: both(ON),
    tag: both(ON), export: both(ON), quickLook: both(OFF),
  },
  mixed: {
    newFolder: both(ON), upload: both(ON), newNote: both(ON),
    download: both(FOLDER_DOWNLOAD), share: both(OFF), rename: both(OFF),
    move: both(ON),
    delete: [ON, MANAGE_ROLE],
    tag: both(ON), export: both(ON), quickLook: both(OFF),
  },
  held: {
    newFolder: both(ON), upload: both(ON), newNote: both(ON),
    download: both(ON),
    // Rename and share stay allowed under a hold (the backend allows both); move and delete are blocked.
    share: both(ON), rename: both(ON),
    move: both(HOLD(1)), delete: both(HOLD(1)),
    // Tags are a document write, and the backend refuses it under a hold: the same block as move and delete.
    // Exporting the metadata only reads, and Quick look only opens, so both stay on.
    tag: both(HOLD(1)), export: both(ON), quickLook: both(ON),
  },
}

describe('commandState: the §4.3 matrix', () => {
  for (const [shapeKey, shape] of Object.entries(SHAPES)) {
    for (const command of EXPLORER_COMMANDS) {
      const [asManager, asMember] = TABLE[shapeKey][command]
      it(`${command} with ${shape.name}, as a workspace admin`, () => {
        expect(commandState(command, shape.items, MANAGER)).toEqual(asManager)
      })
      it(`${command} with ${shape.name}, as a member`, () => {
        expect(commandState(command, shape.items, MEMBER)).toEqual(asMember)
      })
    }
  }

  it('the table covers every shape and every command', () => {
    expect(Object.keys(TABLE).sort()).toEqual(Object.keys(SHAPES).sort())
    for (const expected of Object.values(TABLE)) expect(Object.keys(expected).sort()).toEqual([...EXPLORER_COMMANDS].sort())
  })
})

describe('commandState: the rule blocks', () => {
  it('a folder in a download selection blocks it, whoever asks', () => {
    expect(commandState('download', [FOLDER_A, FILE_B], MANAGER)).toEqual({ enabled: true, block: { key: 'explorer.block.folder_download' } })
  })

  it('a folder without the manage role blocks rename, share and delete', () => {
    expect(commandState('rename', [FOLDER_A], MEMBER)).toEqual({ enabled: true, block: { key: 'explorer.block.manage_role' } })
    expect(commandState('share', [FOLDER_A], MEMBER)).toEqual({ enabled: true, block: { key: 'explorer.block.manage_role' } })
    expect(commandState('delete', [FOLDER_A, FILE_A], MEMBER)).toEqual({ enabled: true, block: { key: 'explorer.block.manage_role' } })
  })

  it('counts the held items in the block, in either wire shape', () => {
    expect(commandState('delete', [HELD, FILE_B], MANAGER)).toEqual({ enabled: true, block: { key: 'explorer.block.legal_hold', count: 1 } })
    expect(commandState('move', [HELD, HELD_SHORT, FILE_B], MANAGER)).toEqual({ enabled: true, block: { key: 'explorer.block.legal_hold', count: 2 } })
  })

  it('legal hold comes before the manage role for delete', () => {
    // A held file and a folder, for a member: both rules apply, and the hold is the one said.
    expect(commandState('delete', [HELD, FOLDER_A], MEMBER)).toEqual({ enabled: true, block: { key: 'explorer.block.legal_hold', count: 1 } })
  })

  it('tag counts the held files in the selection, in either wire shape, and says so before it opens anything', () => {
    expect(commandState('tag', [HELD, FILE_B], MANAGER)).toEqual(HOLD(1))
    expect(commandState('tag', [HELD, HELD_SHORT, FILE_B], MEMBER)).toEqual(HOLD(2))
    // A folder in the selection does not change the count: tags are for the files, held or not.
    expect(commandState('tag', [FOLDER_A, HELD], MEMBER)).toEqual(HOLD(1))
  })

  it('tag with no held file is on, and with only folders it is still off (the hold does not turn it on)', () => {
    expect(commandState('tag', [FILE_A, FILE_B], MEMBER)).toEqual(ON)
    expect(commandState('tag', [FOLDER_A], MEMBER)).toEqual(OFF)
  })

  it('a held file does not block moving a folder: only held items are counted', () => {
    expect(commandState('move', [FOLDER_A], MEMBER)).toEqual(ON)
  })
})

describe('commandState: no root folder', () => {
  const noRoot = { manage: true, hasRoot: false }

  it('disables upload and new note (the page says why)', () => {
    expect(commandState('upload', [], noRoot)).toEqual({ enabled: false })
    expect(commandState('newNote', [], noRoot)).toEqual({ enabled: false })
    expect(commandState('upload', [FILE_A], noRoot)).toEqual({ enabled: false })
  })

  it('leaves a new folder, and everything about a selection, alone', () => {
    expect(commandState('newFolder', [], noRoot)).toEqual({ enabled: true })
    expect(commandState('download', [FILE_A], noRoot)).toEqual({ enabled: true })
    expect(commandState('delete', [FILE_A], noRoot)).toEqual({ enabled: true })
  })
})

describe('commandState: purity', () => {
  it('does not touch the items it is given', () => {
    const items = [FOLDER_A, FILE_B]
    const copy = [...items]
    commandState('delete', items, MEMBER)
    expect(items).toEqual(copy)
  })
})

// QA 2026-11-07: the server refuses to delete a WORM-locked document (blockedByWORM), and the explorer
// offered Delete and then showed the refusal. Moving, renaming and tagging are not refused.
describe('a WORM lock', () => {
  const locked = (id: string, until: string) =>
    toFileItem({ id, title: `${id}.pdf`, workspace_id: 'ws', lifecycle_state: 'active', created_at: '2026-01-01T00:00:00Z', worm_retain_until: until } as Document)
  const FUTURE = '2099-03-01T00:00:00Z'
  const LATER = '2099-04-01T00:00:00Z'

  it('blocks Delete, and says until when', () => {
    expect(commandState('delete', [locked('l', FUTURE)], MANAGER)).toEqual({
      enabled: true,
      block: { key: 'explorer.block.worm', count: 1, date: 'Mar 1, 2099' },
    })
  })

  it('counts the locked items of a selection and names the last day any of them ends', () => {
    expect(commandState('delete', [FILE_A, locked('l', FUTURE), locked('m', LATER)], MANAGER)).toEqual({
      enabled: true,
      block: { key: 'explorer.block.worm', count: 2, date: 'Apr 1, 2099' },
    })
  })

  it('says nothing once the lock has run out', () => {
    expect(commandState('delete', [locked('l', '2020-01-01T00:00:00Z')], MANAGER)).toEqual(ON)
  })

  it('leaves the rest alone', () => {
    for (const cmd of ['move', 'rename', 'tag', 'share', 'download'] as const) {
      expect(commandState(cmd, [locked('l', FUTURE)], MANAGER), cmd).toEqual(ON)
    }
  })

  it('comes after a legal hold, which says more', () => {
    expect(commandState('delete', [HELD, locked('l', FUTURE)], MANAGER)).toEqual(HOLD(1))
  })
})
