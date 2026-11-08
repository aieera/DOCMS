import { describe, it, expect } from 'vitest'
import { createElement, Fragment } from 'react'
import { render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { CAPABILITIES, can, Capable, type Capability } from '../capabilities'

// SP1 §9.4: a control without backend support is a capability key, and every
// `enabled: false` key must name a backlog id that exists in the backlog
// document, so the gap cannot be forgotten.
const doc = readFileSync(
  resolve(__dirname, '../../../../docs/superpowers/specs/redesign-backend-backlog.md'),
  'utf8',
)

const BACKLOG_ID = /^(BB-\d{3}a?|DEF-\d{2})$/
const KEY_FORMAT = /^[a-z][a-zA-Z]*\.[a-z][a-zA-Z]*$/

type CapMap = Record<string, { enabled: boolean; backlog?: string }>

// Keys of every disabled entry that lacks a backlog id the document lists as
// a table cell (`| BB-301 |`).
function missingBacklogIds(caps: CapMap, backlogDoc: string): string[] {
  return Object.entries(caps)
    .filter(([, c]) => !c.enabled)
    .filter(([, c]) => !(c.backlog && BACKLOG_ID.test(c.backlog) && backlogDoc.includes(`| ${c.backlog} |`)))
    .map(([key]) => key)
}

describe('capability map', () => {
  it('ties every disabled capability to an id in the backlog document', () => {
    expect(missingBacklogIds(CAPABILITIES as CapMap, doc)).toEqual([])
  })

  it('flags a disabled capability with no backlog id', () => {
    expect(missingBacklogIds({ 'x.y': { enabled: false } }, doc)).toEqual(['x.y'])
  })

  it('flags a disabled capability whose id is not in the document', () => {
    expect(missingBacklogIds({ 'x.y': { enabled: false, backlog: 'BB-999' } }, doc)).toEqual(['x.y'])
  })

  it('accepts a disabled capability whose id is a table cell of the document', () => {
    expect(missingBacklogIds({ 'x.y': { enabled: false, backlog: 'BB-301' } }, doc)).toEqual([])
  })

  it('ignores enabled capabilities', () => {
    expect(missingBacklogIds({ 'x.y': { enabled: true } }, doc)).toEqual([])
  })

  // The naming rule runs on fixtures and on every key the map has (SP2 added
  // real keys, so the loop below asserts on them).
  it('names keys <area>.<feature> in camelCase', () => {
    for (const key of ['files.zipDownload', 'tasks.allFilter', 'a.b']) expect(key).toMatch(KEY_FORMAT)
    for (const key of ['files', 'Files.zip', 'files.Zip', 'files.zip.download', 'files.zip_download', 'files.']) {
      expect(key).not.toMatch(KEY_FORMAT)
    }
    for (const key of Object.keys(CAPABILITIES)) expect(key).toMatch(KEY_FORMAT)
  })
})

describe('can / Capable', () => {
  it('hides a key the map does not know', () => {
    expect(can('x.y' as Capability)).toBe(false)
  })

  it('renders the fallback for an unknown key', () => {
    render(createElement(Fragment, null, Capable({ cap: 'x.y' as Capability, children: 'on', fallback: 'off' })))
    expect(screen.getByText('off')).toBeInTheDocument()
    expect(screen.queryByText('on')).toBeNull()
  })

  it('renders nothing for an unknown key without a fallback', () => {
    expect(Capable({ cap: 'x.y' as Capability, children: 'on' })).toBeNull()
  })
})

// SP2 (list pages): controls whose backend is not built yet stay off until
// their backlog row ships; Tasks' All filter is on since DEF-03 delivered BB-210, and the
// Workspaces empty-folder cleanup since fix/qa-b4 delivered BB-214.
const OFF = [
  ['trash.purgeCountdown', 'BB-201'],
  ['trash.memberFolders', 'BB-202'],
  ['trash.memberPurge', 'BB-203'],
  ['shared.workspaces', 'BB-204'],
  ['shared.newBadge', 'BB-205'],
  ['shared.rowActions', 'BB-206'],
  ['workspaces.invitations', 'BB-207'],
] as const

describe('SP2 capability keys', () => {
  it.each(OFF)('%s is off and cites %s', (k, id) => {
    expect(can(k)).toBe(false)
    expect(CAPABILITIES[k].backlog).toBe(id)
  })

  it('tasks.allFilter is on: BB-210 was delivered by DEF-03', () => {
    expect(can('tasks.allFilter')).toBe(true)
    expect(CAPABILITIES['tasks.allFilter'].backlog).toBe('BB-210')
  })

  it('workspaces.emptyFolderCleanup is on: BB-214 was delivered by fix/qa-b4', () => {
    expect(can('workspaces.emptyFolderCleanup')).toBe(true)
    expect(CAPABILITIES['workspaces.emptyFolderCleanup'].backlog).toBe('BB-214')
  })
})

// SP3 (workspace explorer): every control whose backend is not built yet stays
// off until its backlog row ships (BB-301 to BB-306).
const FILES_OFF = [
  ['files.zipDownload', 'BB-301'],
  ['files.workspaceSize', 'BB-302'],
  ['files.folderSize', 'BB-303'],
  ['files.sortByType', 'BB-304'],
  ['files.rowSuggestionFlag', 'BB-305'],
  ['files.pageInfo', 'BB-306'],
] as const

describe('SP3 capability keys', () => {
  it.each(FILES_OFF)('%s is off and cites %s', (k, id) => {
    expect(can(k)).toBe(false)
    expect(CAPABILITIES[k]).toEqual({ enabled: false, backlog: id })
  })
})

// SP5 (Ask, Clauses, Reports): every control whose backend is not built yet stays off until its
// backlog row ships (BB-501 to BB-509). BB-508 lifts a note and has no control, so it has no key.
const KNOWLEDGE_OFF = [
  ['ask.feedback', 'BB-501'],
  ['clauses.category', 'BB-502'],
  ['clauses.fallback', 'BB-503'],
  ['clauses.guidance', 'BB-503'],
  ['clauses.usageCount', 'BB-504'],
  ['clauses.updatedBy', 'BB-505'],
  ['clauses.insert', 'BB-506'],
  ['clauses.inReview', 'BB-507'],
  ['reports.scheduleOverview', 'BB-509'],
] as const

describe('SP5 capability keys', () => {
  it.each(KNOWLEDGE_OFF)('%s is off and cites %s', (k, id) => {
    expect(can(k)).toBe(false)
    expect(CAPABILITIES[k]).toEqual({ enabled: false, backlog: id })
  })
})

// SP6 (sign-in and My settings): every control whose backend is not built yet stays off until its
// backlog row ships (BB-601 to BB-611). BB-608 is delivered by DEF-01, BB-612 and BB-613 lift a
// note and hide nothing, so none of the three has a key.
const IDENTITY_OFF = [
  ['auth.magicLink', 'BB-601'],
  ['auth.rememberMe', 'BB-602'],
  ['auth.ssoDiscovery', 'BB-603'],
  ['auth.passwordReset', 'BB-604'],
  ['profile.edit', 'BB-605'],
  ['profile.avatar', 'BB-606'],
  ['security.changePassword', 'BB-607'],
  ['preferences.startIn', 'BB-609'],
  ['notifications.aiTagSuggestions', 'BB-610'],
  ['notifications.weeklySummary', 'BB-611'],
] as const

describe('SP6 capability keys', () => {
  it.each(IDENTITY_OFF)('%s is off and cites %s', (k, id) => {
    expect(can(k)).toBe(false)
    expect(CAPABILITIES[k]).toEqual({ enabled: false, backlog: id })
  })
})
