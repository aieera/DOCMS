// QA review X Minor 4 (the class of QA #5): a page's name on its admin hub card, in its crumb and
// tab title, and in its h1 drifted apart ("Devices & Sync" / "Devices & sync", "Encryption & keys" /
// "Encryption & key management", "Anomaly reports" / "Anomaly detection", and the tabbed hubs whose
// h1 was their first tab's: crumb "Audit & SIEM", h1 "Audit log"). The route map is the one name:
// the cards read it, and every card's page heads itself with it, in English and Arabic.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, screen, within } from '@testing-library/react'
import i18n from 'i18next'

import { ROUTE_META } from '@/lib/routeMeta'
import { useAuthStore } from '@/store/authStore'
import { renderWithProviders } from '@/test/renderWithProviders'
import type { User } from '@/types/api'
import arCommon from '../../../../../public/locales/ar/common.json'
import enWorkflows from '../../../../../public/locales/en/workflows.json'
import arWorkflows from '../../../../../public/locales/ar/workflows.json'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ children, to, ...r }: { children: React.ReactNode; to?: string } & Record<string, unknown>) => (
    <a href={to} {...r}>
      {children}
    </a>
  ),
  useNavigate: () => () => Promise.resolve(),
  useParams: () => ({}),
  createFileRoute: () => (opts: Record<string, unknown>) => ({ ...opts, useSearch: () => ({}) }),
}))

// Every request stays pending: a page shows its loading branch, which carries its h1 too.
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>()
  const pending = () => new Promise(() => {})
  return { ...actual, api: { get: pending, post: pending, put: pending, patch: pending, delete: pending } }
})

type Loader = () => Promise<{ Route?: { component?: () => React.ReactNode } }>
const admin = import.meta.glob(['../**/*.tsx', '!../__tests__/**']) as Record<string, Loader>
const others = import.meta.glob('../../templates.tsx') as Record<string, Loader>

/** The route module of a hub card's path: '/admin/tenant/sync' → '../tenant/sync.tsx'. A folder's
 *  index comes first: '../integrations.tsx' is only the layout around '../integrations/index.tsx'. */
function moduleFor(path: string): Loader {
  if (path === '/templates') return others['../../templates.tsx']
  const rel = path.replace(/^\/admin\//, '')
  const loader = admin[`../${rel}/index.tsx`] ?? admin[`../${rel}.tsx`]
  if (!loader) throw new Error(`no route module for ${path}`)
  return loader
}

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 25)) })
const t = (key: string) => i18n.t(key, { ns: 'common' })

async function hubCards(): Promise<Array<{ path: string; name: string }>> {
  const Hub = (await admin['../index.tsx']()).Route!.component!
  const view = renderWithProviders(<Hub />)
  const cards = within(view.container)
    .getAllByRole('link')
    .map((a) => ({ path: a.getAttribute('href')!, name: a.querySelector('p span')!.textContent! }))
  view.unmount()
  return cards
}

beforeEach(() => {
  useAuthStore.setState({
    user: { id: 'u1', email: 'a@x.test', display_name: 'Admin', role: 'owner', is_platform_admin: true } as User,
  })
})
afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

describe.each(['en', 'ar'] as const)('admin page names (%s)', (lang) => {
  beforeEach(async () => {
    // /admin/workflows heads itself from the `workflows` bundle, which the app loads with the page.
    i18n.addResourceBundle('en', 'workflows', enWorkflows, true, true)
    i18n.addResourceBundle('ar', 'workflows', arWorkflows, true, true)
    if (lang === 'ar') i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => {
      await i18n.changeLanguage(lang)
    })
  })

  it('names every hub card as the route map names its page (crumb and tab title)', async () => {
    const cards = await hubCards()
    expect(cards.length).toBeGreaterThan(25)
    const drift = cards
      .filter(({ path, name }) => name !== t(ROUTE_META[path].label))
      .map(({ path, name }) => `${path}: card "${name}", crumb "${t(ROUTE_META[path].label)}"`)
    expect(drift).toEqual([])
  })

  it('names the platform hub\'s cards as the route map does too', async () => {
    const Hub = (await admin['../platform/index.tsx']()).Route!.component!
    const view = renderWithProviders(<Hub />)
    const links = within(view.container).getAllByRole('link')
    expect(links).toHaveLength(3)
    for (const a of links) expect(a.querySelector('p')!.textContent).toBe(t(ROUTE_META[a.getAttribute('href')!].label))
  })

  it("heads every card's page with that same name", async () => {
    const drift: string[] = []
    for (const { path } of await hubCards()) {
      const Page = (await moduleFor(path)()).Route?.component
      if (!Page) throw new Error(`${path} has no component`)
      const view = renderWithProviders(<Page />)
      await settle()
      const h1s = screen.queryAllByRole('heading', { level: 1 }).map((h) => h.textContent?.trim())
      const want = t(ROUTE_META[path].label)
      if (h1s.length !== 1 || h1s[0] !== want) drift.push(`${path}: h1 ${JSON.stringify(h1s)}, crumb "${want}"`)
      view.unmount()
    }
    expect(drift).toEqual([])
  }, 60_000)
})
