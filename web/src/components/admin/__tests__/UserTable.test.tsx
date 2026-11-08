// QA 2026-11-04 #15 -- the identity table says "sign-in", never "login".
import { describe, it, expect } from 'vitest'
import { screen } from '@testing-library/react'
import i18n from 'i18next'
import { act } from '@testing-library/react'
import { renderWithProviders } from '@/test/renderWithProviders'
import arCommon from '../../../../public/locales/ar/common.json'
import { UserTable } from '../UserTable'
import type { User } from '@/types/api'

const user = (over: Partial<User>): User => ({
  id: 'u1',
  email: 'new@acme.test',
  display_name: 'New Person',
  role: 'member',
  status: 'active',
  mfa_enabled: false,
  last_login_at: null,
  ...over,
})

describe('UserTable sign-in wording', () => {
  it('heads the column "Last sign-in"', () => {
    renderWithProviders(<UserTable users={[user({})]} />)
    expect(screen.getByRole('columnheader', { name: 'Last sign-in' })).toBeInTheDocument()
    expect(screen.queryByText(/last login/i)).not.toBeInTheDocument()
  })

  it('labels an account that never signed in "Never signed in"', () => {
    renderWithProviders(<UserTable users={[user({})]} />)
    expect(screen.getByText('Never signed in')).toBeInTheDocument()
    expect(screen.queryByText(/logged in/i)).not.toBeInTheDocument()
  })

  it('heads the column «آخر تسجيل دخول» in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    try {
      renderWithProviders(<UserTable users={[user({})]} />)
      expect(screen.getByRole('columnheader', { name: 'آخر تسجيل دخول' })).toBeInTheDocument()
    } finally {
      await act(async () => {
        await i18n.changeLanguage('en')
      })
    }
  })
})

// QA review X Minor 6: the status pill and the Last sign-in cell were English literals ("Never signed
// in", "active", "Never") in the Arabic table.
describe('UserTable status words', () => {
  it('names each status in a word, and an account that never signed in "Never" in its column', () => {
    renderWithProviders(
      <UserTable
        users={[
          user({}),
          user({ id: 'u2', email: 'b@acme.test', status: 'active', last_login_at: '2026-11-01T09:00:00Z' }),
          user({ id: 'u3', email: 'c@acme.test', status: 'suspended', last_login_at: '2026-10-01T09:00:00Z' }),
          user({ id: 'u4', email: 'd@acme.test', status: 'deactivated', last_login_at: '2026-09-01T09:00:00Z' }),
        ]}
      />,
    )
    // Sentence case as written: CSS `capitalize` drew "Never Signed In".
    expect(screen.getByText('Never signed in')).not.toHaveClass('capitalize')
    expect(screen.getByText('Active')).toBeInTheDocument()
    expect(screen.getByText('Suspended')).toBeInTheDocument()
    expect(screen.getByText('Deactivated')).toBeInTheDocument()
    expect(screen.getByText('Never')).toBeInTheDocument()
  })

  it('names them in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    try {
      renderWithProviders(
        <UserTable users={[user({}), user({ id: 'u3', email: 'c@acme.test', status: 'suspended', last_login_at: '2026-10-01T09:00:00Z' })]} />,
      )
      const words = arCommon.identity.users
      expect(screen.getByText(words.status_never_signed_in)).toBeInTheDocument()
      expect(screen.getByText(words.status_suspended)).toBeInTheDocument()
      expect(screen.getByText(words.never)).toBeInTheDocument()
      expect(screen.queryByText(/^(Never signed in|Never|suspended|active)$/i)).not.toBeInTheDocument()
    } finally {
      await act(async () => {
        await i18n.changeLanguage('en')
      })
    }
  })
})
