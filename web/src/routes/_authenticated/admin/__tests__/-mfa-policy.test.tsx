// QA review X Minor 5: /admin/mfa-policy's heading and subtitle were English literals in all three
// branches (not an administrator, loading, loaded), so an Arabic admin read "MFA policy". The h1 is
// the route map's name, the one the tab and the crumb show, in every branch and both languages.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, screen } from '@testing-library/react'
import i18n from 'i18next'

import { getMFAPolicy } from '@/api/mfaPolicy'
import { useAuthStore } from '@/store/authStore'
import { renderWithProviders } from '@/test/renderWithProviders'
import type { User } from '@/types/api'
import enCommon from '../../../../../public/locales/en/common.json'
import arCommon from '../../../../../public/locales/ar/common.json'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  createFileRoute: () => (opts: Record<string, unknown>) => opts,
}))
vi.mock('@/api/mfaPolicy', () => ({ getMFAPolicy: vi.fn(), saveMFAPolicy: vi.fn() }))

import { Route } from '../mfa-policy'

const Page = (Route as unknown as { component: () => React.ReactNode }).component
const POLICY = { mode: 'optional' as const, allowed_methods: ['totp'], conditional_actions: [] }
const asRole = (role: string) =>
  useAuthStore.setState({ user: { id: 'u1', email: 'a@x.test', display_name: 'A', role } as User })

const branches = [
  ['not an administrator', () => asRole('member')],
  ['loading', () => { asRole('admin'); vi.mocked(getMFAPolicy).mockReturnValue(new Promise(() => {})) }],
  ['loaded', () => { asRole('admin'); vi.mocked(getMFAPolicy).mockResolvedValue(POLICY) }],
] as const

beforeEach(() => {
  vi.mocked(getMFAPolicy).mockReset()
})
afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

describe('/admin/mfa-policy heading', () => {
  it.each(branches)('is the route map\'s name with a translated subtitle (%s)', async (_, arrange) => {
    arrange()
    renderWithProviders(<Page />)
    const h1 = await screen.findByRole('heading', { level: 1 })
    expect(h1).toHaveTextContent(enCommon.route.admin_mfa_policy)
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByText(enCommon.adm.mfapol.description)).toBeInTheDocument()
  })

  it.each(branches)('reads in Arabic (%s)', async (_, arrange) => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    arrange()
    renderWithProviders(<Page />)
    const h1 = await screen.findByRole('heading', { level: 1 })
    expect(h1).toHaveTextContent(arCommon.route.admin_mfa_policy)
    expect(screen.getByText(arCommon.adm.mfapol.description)).toBeInTheDocument()
    expect(screen.queryByText(/MFA policy|Multi-factor authentication enforcement/)).toBeNull()
  })
})
