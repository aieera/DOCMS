import { wormDay } from '@/lib/worm'

import { isOnHold, wormUntilOf, type ExplorerItem } from './explorerItem'

// The explorer's command matrix (spec §4.3) as one pure function. The command bar draws its
// buttons from it, the keyboard and the menus ask it before they run anything, and
// `useExplorerActions.run` re-checks it, so no surface can offer what another refuses.
//
// A command is in one of three states: off (`enabled: false`, the button is disabled and nothing
// runs), on, or on with a rule block (`enabled: true` and a `block`: the button stays enabled and
// pressing it says why it cannot run, today's `disabledHint` pattern).

export const EXPLORER_COMMANDS = [
  'newFolder', 'upload', 'newNote', 'download', 'share', 'rename', 'move', 'delete', 'tag', 'export', 'quickLook',
] as const

export type ExplorerCommand = (typeof EXPLORER_COMMANDS)[number]

export type CommandState = {
  enabled: boolean
  /** Why the command answers with a message instead of running: a `common` key, the `count` its plural needs and any `date` it names. */
  block?: { key: string; count?: number; date?: string }
}

export type CommandContext = {
  /** The user is an owner or admin of the workspace (the only role that may act on folders). */
  manage: boolean
  /** The workspace's root folder is known: uploads and notes have somewhere to go. */
  hasRoot: boolean
}

const OFF: CommandState = { enabled: false }
const ON: CommandState = { enabled: true }
const blocked = (key: string, count?: number): CommandState => ({
  enabled: true,
  block: count === undefined ? { key } : { key, count },
})

/**
 * What a WORM lock does to Delete: the server refuses it until the date (blockedByWORM). Moving,
 * renaming and tagging are not refused. A selection names the last day any of its locks ends, the
 * day it could all go.
 */
function wormBlock(items: ExplorerItem[]): CommandState | null {
  const until = items.map(wormUntilOf).filter((d): d is string => d !== null)
  if (until.length === 0) return null
  const last = until.reduce((a, b) => (new Date(b) > new Date(a) ? b : a))
  return { enabled: true, block: { key: 'explorer.block.worm', count: until.length, date: wormDay(last) } }
}

/** Legal hold first, then the manage role: the order the two rules are said in when both apply. */
function holdOrRole(items: ExplorerItem[], manage: boolean, folderNeedsRole: boolean): CommandState {
  const held = items.filter(isOnHold).length
  if (held > 0) return blocked('explorer.block.legal_hold', held)
  if (folderNeedsRole && !manage && items.some((i) => i.kind === 'folder')) return blocked('explorer.block.manage_role')
  return ON
}

/** What `cmd` does for the `items` it would act on (the selection, or the one item a menu was opened on). */
export function commandState(cmd: ExplorerCommand, items: ExplorerItem[], ctx: CommandContext): CommandState {
  const files = items.filter((i) => i.kind === 'file')
  switch (cmd) {
    case 'newFolder':
      return ON
    case 'upload':
    case 'newNote':
      return ctx.hasRoot ? ON : OFF
    case 'download':
      if (items.length === 0) return OFF
      return files.length < items.length ? blocked('explorer.block.folder_download') : ON
    case 'share':
    case 'rename':
      // One item at a time: there is no multi-share call, and one name to change.
      if (items.length !== 1) return OFF
      return items[0].kind === 'folder' && !ctx.manage ? blocked('explorer.block.manage_role') : ON
    case 'move':
      return items.length === 0 ? OFF : holdOrRole(items, ctx.manage, false)
    case 'delete': {
      if (items.length === 0) return OFF
      const rule = holdOrRole(items, ctx.manage, true)
      return rule.block ? rule : (wormBlock(items) ?? rule)
    }
    case 'tag': {
      // Tags are a document write, and a held document refuses every write but a title change.
      if (files.length === 0) return OFF
      const held = files.filter(isOnHold).length
      return held > 0 ? blocked('explorer.block.legal_hold', held) : ON
    }
    case 'export':
      return files.length > 0 ? ON : OFF
    case 'quickLook':
      return items.length === 1 && files.length === 1 ? ON : OFF
  }
}
