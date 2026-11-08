import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import { NAV_GROUPS } from '@/components/layout/app-sidebar'
import { crumbTrail, NOT_FOUND_LABEL, ROUTE_META, routeMetaFor, routePattern } from '@/lib/routeMeta'
import enCommon from '../../../public/locales/en/common.json'
import arCommon from '../../../public/locales/ar/common.json'

// QA 2026-11-04 #9: titles were title-cased from URL slugs ("Ocr", "Pii Scanning", "Records
// Retention"), dynamic routes were named "Workspace · SeDoc" / "Document · SeDoc", and the
// dashboard was "Dashboard" in the rail but "Home" in the tab. One map now names every route.

const lookup = (catalogue: unknown, key: string): unknown =>
  key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], catalogue)

// Every route id the router generator knows, read from the generated tree.
const routeIds = (() => {
  const tree = readFileSync(resolve(__dirname, '../../routeTree.gen.ts'), 'utf8')
  const body = tree.slice(tree.indexOf('export interface FileRoutesById'))
  const block = body.slice(0, body.indexOf('}'))
  return [...block.matchAll(/^\s+'([^']+)': typeof/gm)].map((m) => m[1])
})()

describe('routePattern', () => {
  it('drops pathless layouts and the index slash', () => {
    expect(routePattern('/_authenticated/')).toBe('/')
    expect(routePattern('/_authenticated/workspaces/$workspaceId/')).toBe('/workspaces/$workspaceId')
    expect(routePattern('/_authenticated/admin/intelligence/anomalies')).toBe('/admin/intelligence/anomalies')
    expect(routePattern('/login')).toBe('/login')
  })

  it('un-nests a `segment_` route the way its URL does', () => {
    expect(routePattern('/_authenticated/settings/security/mfa_/recovery')).toBe('/settings/security/mfa/recovery')
  })
})

describe('ROUTE_META', () => {
  it('reads the route tree (not vacuous)', () => {
    expect(routeIds.length).toBeGreaterThan(100)
    expect(routeIds).toContain('/_authenticated/admin/identity')
  })

  it('names every route the app has', () => {
    const missing = routeIds
      .filter((id) => id !== '/_authenticated')
      .filter((id) => routeMetaFor(id) === undefined)
    expect(missing).toEqual([])
  })

  it('has no entry for a path that is not a route', () => {
    const patterns = new Set(routeIds.map(routePattern))
    expect(Object.keys(ROUTE_META).filter((p) => !patterns.has(p))).toEqual([])
  })

  const keys = [
    ...new Set(
      Object.values(ROUTE_META).flatMap((m) => [m.label, m.nav, m.title].filter((k): k is string => !!k)),
    ),
    NOT_FOUND_LABEL,
  ]

  it.each(keys)('%s is a string in the en and ar common catalogues', (key) => {
    expect(typeof lookup(enCommon, key)).toBe('string')
    expect(typeof lookup(arCommon, key)).toBe('string')
    expect(lookup(arCommon, key)).not.toBe('')
  })

  // Sentence case: after the first word only acronyms (OCR, PII, SIEM…) and proper nouns keep a
  // capital. "Permission Matrix" or "Devices & Sync" fails here.
  const PROPER = new Set(['Active', 'Directory'])
  it.each(keys)('%s is in sentence case in English', (key) => {
    const words = String(lookup(enCommon, key)).split(/\s+/).slice(1)
    const titled = words.filter((w) => /^[A-Z][a-z]/.test(w) && !PROPER.has(w.replace(/\W+$/, '')))
    expect(titled).toEqual([])
  })

  it('spells the pages the report found title-cased from their slugs', () => {
    const en = (pattern: string) => lookup(enCommon, ROUTE_META[pattern].label)
    expect(en('/admin/ocr')).toBe('OCR')
    expect(en('/admin/pii-scanning')).toBe('PII / PHI scanning')
    expect(en('/admin/records-retention')).toBe('Records & retention')
    expect(en('/admin/identity')).toBe('Identity & access')
  })

  it('names the dashboard "Dashboard" in the rail, the crumb and the tab alike', () => {
    const home = ROUTE_META['/']
    expect(lookup(enCommon, home.label)).toBe('Dashboard')
    expect(home.nav ?? home.label).toBe(home.label)
    expect(home.title ?? home.label).toBe(home.label)
  })

  it('gives every sidebar link its label from the map', () => {
    for (const item of NAV_GROUPS.flatMap((g) => g.items)) {
      const meta = ROUTE_META[item.to]
      expect(meta, item.to).toBeDefined()
      expect(item.labelKey, item.to).toBe(meta.nav ?? meta.label)
    }
  })

  it('names the dynamic routes after their entity', () => {
    expect(ROUTE_META['/workspaces/$workspaceId'].entity).toBe('workspace')
    expect(ROUTE_META['/workspaces/$workspaceId/documents/$documentId'].entity).toBe('document')
  })

  // QA review X Minor 3 (ruling R-3): GET /workflows/instances/{id} returns no definition name, so
  // a run's name could never resolve. The run page is "Workflow run" by design until BB-510 lands.
  it('names a workflow run by its kind, not by an entity the API cannot name', () => {
    expect(ROUTE_META['/workflows/instances/$instanceId']).toEqual({ label: 'route.workflow_run' })
  })
})

describe('crumbTrail', () => {
  const labels = (trail: ReturnType<typeof crumbTrail>) => trail.map((c) => c.meta.label)

  it('walks the path, skipping prefixes that are no page', () => {
    const trail = crumbTrail('/workspaces/$workspaceId/settings', { workspaceId: 'ws-1' })
    expect(trail.map((c) => c.href)).toEqual(['/workspaces', '/workspaces/ws-1', '/workspaces/ws-1/settings'])
    expect(trail[1].meta.entity).toBe('workspace')
  })

  it('leaves out a prefix that only redirects', () => {
    const trail = crumbTrail('/admin/intelligence/anomalies', {})
    expect(trail.map((c) => c.href)).toEqual(['/admin', '/admin/intelligence/anomalies'])
  })

  it('never crumbs the routeless /documents segment', () => {
    const trail = crumbTrail('/workspaces/$workspaceId/documents/$documentId', { workspaceId: 'w', documentId: 'd' })
    expect(trail.map((c) => c.href)).toEqual(['/workspaces', '/workspaces/w', '/workspaces/w/documents/d'])
  })

  it('leaves out the old settings levels, which only redirect now (PF-40)', () => {
    expect(labels(crumbTrail('/settings/security/mfa/recovery', {}))).toEqual([
      ROUTE_META['/settings'].label,
      ROUTE_META['/settings/security/mfa/recovery'].label,
    ])
    expect(ROUTE_META['/settings/security'].crumb).toBe(false)
    expect(ROUTE_META['/settings/security/mfa'].crumb).toBe(false)
  })

  it('is the page alone for a top-level route, the dashboard included (Home › Dashboard)', () => {
    expect(crumbTrail('/tasks', {}).map((c) => c.href)).toEqual(['/tasks'])
    expect(crumbTrail('/', {}).map((c) => [c.href, c.meta.label])).toEqual([['/', ROUTE_META['/'].label]])
  })
})
