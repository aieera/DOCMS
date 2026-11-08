// The Profile section's facts and fallbacks: what a user's own data does to it. No capability mock:
// these run against the real map, so the guard at the end reads the real flags.
import { act, render, screen, within } from '@testing-library/react'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { CAPABILITIES } from '@/lib/capabilities'
import { formatDate, formatRelativeTime } from '@/lib/formatters'
import { useAuthStore } from '@/store/authStore'
import type { User } from '@/types/api'

import { ProfileSection } from '../ProfileSection'
import { CREATED, LAST_LOGIN, TENANT_ID, USER, signedInAs } from './profileFixtures'

beforeEach(() => {
  signedInAs(USER)
})

afterEach(async () => {
  // Inside act: afterEach hooks run last-registered first, so the section is still mounted here.
  await act(async () => {
    useAuthStore.setState({ user: null, isAuthenticated: false })
    await i18n.changeLanguage('en')
  })
})

async function inArabic() {
  const arCommon = (await import('../../../../public/locales/ar/common.json')).default
  i18n.addResourceBundle('ar', 'common', arCommon, true, true)
  await act(async () => {
    await i18n.changeLanguage('ar')
  })
}

describe('<ProfileSection> facts', () => {
  it('shows the organization as tnt_ + the last 8 hex characters, left to right, with the full id in the title', () => {
    render(<ProfileSection />)
    const id = screen.getByText('tnt_6789abcd')
    expect(id).toHaveAttribute('dir', 'ltr')
    expect(id).toHaveAttribute('title', TENANT_ID)
  })

  it('shows when the account was created, and how long ago it last signed in', () => {
    render(<ProfileSection />)
    expect(screen.getByText(formatDate(CREATED))).toBeInTheDocument()
    expect(screen.getByText(formatRelativeTime(LAST_LOGIN))).toBeInTheDocument()
  })

  it('omits the Last sign-in row when the account has never signed in', () => {
    signedInAs({ ...USER, last_login_at: null })
    render(<ProfileSection />)
    expect(screen.queryByText('Last sign-in')).not.toBeInTheDocument()
    expect(screen.getByText('Member since')).toBeInTheDocument()
  })

  it('omits the Member since row, not a dash, when the profile carries no created_at', () => {
    signedInAs({ ...USER, created_at: undefined })
    render(<ProfileSection />)
    expect(screen.queryByText('Member since')).not.toBeInTheDocument()
    expect(screen.queryByText('—')).not.toBeInTheDocument()
    expect(screen.getByText('Last sign-in')).toBeInTheDocument()
  })

  it('puts a long name and a long email in their inputs, not in the layout', () => {
    const name = 'Alexandria Montgomery-Featherstonehaugh the Third of Westmorland and Cumbria'
    const email = 'alexandria.montgomery-featherstonehaugh.the.third@a-very-long-subdomain.northwind-traders.example'
    signedInAs({ ...USER, display_name: name, email })
    render(<ProfileSection />)
    expect(screen.getByLabelText('Full name')).toHaveValue(name)
    expect(screen.getByLabelText('Email')).toHaveValue(email)
  })

  it('renders without a user yet: empty inputs, no crash, no direction on an empty value', () => {
    signedInAs(null)
    render(<ProfileSection />)
    const name = screen.getByLabelText('Full name')
    expect(name).toHaveValue('')
    expect(name).not.toHaveAttribute('dir')
    expect(screen.getByLabelText('Email')).toHaveValue('')
  })

  it('draws the initials of the email when the display name is empty', () => {
    signedInAs({ ...USER, display_name: '' })
    render(<ProfileSection />)
    const photo = screen.getByText('Photo').closest('div.grid') as HTMLElement
    expect(within(photo).getByText('A')).toBeInTheDocument()
    const name = screen.getByLabelText('Full name')
    expect(name).toHaveValue('')
    expect(name).not.toHaveAttribute('dir')
  })
})

describe('<ProfileSection> role', () => {
  // Every role the server can send, as the User type lists them.
  const NAMES: [User['role'], string][] = [
    ['owner', 'Owner'],
    ['admin', 'Admin'],
    ['member', 'Member'],
    ['viewer', 'Viewer'],
    ['guest', 'Guest'],
    ['compliance_officer', 'Compliance officer'],
  ]

  it.each(NAMES)('reads %s by its name', (role, label) => {
    signedInAs({ ...USER, role })
    render(<ProfileSection />)
    const row = screen.getByText('Role').closest('div.grid') as HTMLElement
    expect(within(row).getByText(label)).toBeInTheDocument()
  })

  it('reads viewer in Arabic, not as the English token', async () => {
    signedInAs({ ...USER, role: 'viewer' })
    await inArabic()
    render(<ProfileSection />)
    const row = screen.getByText('الدور').closest('div.grid') as HTMLElement
    expect(within(row).getByText('مشاهد')).toBeInTheDocument()
    expect(within(row).queryByText('viewer')).not.toBeInTheDocument()
  })

  it('shows a role this client has no name for as the server spells it, never as a catalogue key', () => {
    signedInAs({ ...USER, role: 'auditor' as User['role'] })
    render(<ProfileSection />)
    const row = screen.getByText('Role').closest('div.grid') as HTMLElement
    expect(within(row).getByText('auditor')).toBeInTheDocument()
    expect(row.textContent).not.toContain('settings.')
  })
})

// BB-605 and BB-606 are not wired: with either key on, the name and the job title are plain inputs
// outside the settings draft (typed text is lost on leaving, and the bar never rises) and Upload photo
// and Remove have no handler. The PR that ships an endpoint wires its controls into the draft and
// replaces its guard here with tests of the wiring.
describe('<ProfileSection> capability guard', () => {
  it('has profile.edit off until the name and job title are draft-backed (BB-605)', () => {
    expect(
      CAPABILITIES['profile.edit'].enabled,
      'profile.edit is on, but the Profile name and job title are not draft-backed yet: register a ' +
        'draft part and save through PATCH /auth/me (BB-605) in the same change that flips the key',
    ).toBe(false)
  })

  it('has profile.avatar off until Upload photo and Remove are wired (BB-606)', () => {
    expect(
      CAPABILITIES['profile.avatar'].enabled,
      'profile.avatar is on, but Upload photo and Remove have no handler yet: wire PUT/DELETE ' +
        '/auth/me/avatar (BB-606) in the same change that flips the key',
    ).toBe(false)
  })
})
