import { describe, it, expect } from 'vitest'
import i18n from 'i18next'

import { documentTitleFor, formatDocumentTitle, pageNameFor, titleRouteOf } from '@/lib/documentTitle'

// Every route used to render the bare app name in the tab, the history entry and the
// screen-reader page announcement; then the long tail was title-cased from the URL slug ("Ocr",
// "Pii Scanning") and records were "Workspace · SeDoc" whatever they held (QA 2026-11-04 #9).
// The names come from lib/routeMeta.ts now.
const t = (key: string) => i18n.t(key, { ns: 'common' })
const title = (routeId: string, names = {}, params = {}) =>
  documentTitleFor(titleRouteOf([{ routeId: '__root__' }, { routeId, params }]), t, names)

describe('documentTitleFor', () => {
  it('names the page and keeps the app suffix', () => {
    expect(title('/_authenticated/tasks')).toBe('Tasks · SeDoc')
  })

  it('titles the dashboard "Dashboard", as the sidebar does', () => {
    expect(title('/_authenticated/')).toBe('Dashboard · SeDoc')
  })

  it('names the admin pages in sentence case from the map, not from the slug', () => {
    expect(title('/_authenticated/admin/ocr')).toBe('OCR · SeDoc')
    expect(title('/_authenticated/admin/pii-scanning')).toBe('PII / PHI scanning · SeDoc')
    expect(title('/_authenticated/admin/records-retention')).toBe('Records & retention · SeDoc')
    expect(title('/_authenticated/admin/identity')).toBe('Identity & access · SeDoc')
    expect(title('/_authenticated/admin/api-keys')).toBe('API keys · SeDoc')
  })

  it('names a record page after the record once its name is known', () => {
    expect(title('/_authenticated/workspaces/$workspaceId/', { workspace: 'Acme legal' })).toBe('Acme legal · SeDoc')
    expect(
      title('/_authenticated/workspaces/$workspaceId/documents/$documentId', { workspace: 'Acme legal', document: 'MSA 2026.pdf' }),
    ).toBe('MSA 2026.pdf · SeDoc')
  })

  it('titles a workflow run "Workflow run" (the API has no name for it, BB-510)', () => {
    expect(title('/_authenticated/workflows/instances/$instanceId', {}, { instanceId: 'wi-1' })).toBe('Workflow run · SeDoc')
  })

  it('falls back to the kind of record, never its id, while the name is unknown', () => {
    expect(title('/_authenticated/workspaces/$workspaceId/', {}, { workspaceId: '6e11d682-ec67-43a1-9cce-729f5062aa84' }))
      .toBe('Workspace · SeDoc')
    expect(title('/_authenticated/workspaces/$workspaceId/documents/$documentId')).toBe('Document · SeDoc')
  })

  it('uses the longer tab title where the crumb leans on its parent', () => {
    expect(title('/_authenticated/workspaces/$workspaceId/settings', { workspace: 'Acme' })).toBe('Workspace settings · SeDoc')
  })

  it('maps the signed-out and link routes', () => {
    expect(title('/shared/$token')).toBe('Shared document · SeDoc')
    expect(title('/login')).toBe('Sign in · SeDoc')
  })

  it('names the 404 page', () => {
    const route = titleRouteOf([{ routeId: '__root__', _notFound: true }])
    expect(documentTitleFor(route, t, {})).toBe('Page not found · SeDoc')
    expect(documentTitleFor(titleRouteOf([{ routeId: '__root__', status: 'notFound' }]), t, {})).toBe('Page not found · SeDoc')
  })

  it("lets a route's own head() meta title win, deepest first", () => {
    const route = titleRouteOf([
      { routeId: '/_authenticated' },
      { routeId: '/_authenticated/tasks', meta: [{ title: 'Acme MSA 2026' }] },
    ])
    expect(documentTitleFor(route, t, {})).toBe('Acme MSA 2026 · SeDoc')
  })

  it('follows the UI language', async () => {
    i18n.addResourceBundle('ar', 'common', (await import('../../../public/locales/ar/common.json')).default, true, true)
    await i18n.changeLanguage('ar')
    try {
      expect(title('/_authenticated/')).toBe('لوحة التحكم · SeDoc')
    } finally {
      await i18n.changeLanguage('en')
    }
  })

  it('falls back to the app name when nothing can be resolved', () => {
    expect(formatDocumentTitle(undefined)).toBe('SeDoc')
    expect(formatDocumentTitle('  ')).toBe('SeDoc')
    expect(pageNameFor(titleRouteOf([]), t, {})).toBeUndefined()
  })
})

describe('titleRouteOf', () => {
  it('reads the deepest match and its params', () => {
    expect(
      titleRouteOf([
        { routeId: '__root__', params: {} },
        { routeId: '/_authenticated', params: {} },
        { routeId: '/_authenticated/workspaces/$workspaceId/', params: { workspaceId: 'w' } },
      ]),
    ).toEqual({ routeId: '/_authenticated/workspaces/$workspaceId/', params: { workspaceId: 'w' }, notFound: false })
  })
})
