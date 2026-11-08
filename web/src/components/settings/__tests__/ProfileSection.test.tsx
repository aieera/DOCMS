// The Profile section of My settings: who the account is, read-only until the profile endpoints land.
import type { ReactNode } from 'react'
import { act, render, screen, within } from '@testing-library/react'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { formatDate, formatRelativeTime } from '@/lib/formatters'
import { useAuthStore } from '@/store/authStore'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { findLiteralText, installPseudoLocale } from '@/test/pseudoLocale'

// Only the two profile keys are swapped, the way a test turns a capability on for one case: BB-605
// and BB-606 flip them in the real map. `Capable` is replaced too, as it reads the module's own `can`.
const capability = vi.hoisted(() => ({ edit: false, avatar: false }))
vi.mock('@/lib/capabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/capabilities')>()
  const can = (cap: Parameters<typeof actual.can>[0]) =>
    cap === 'profile.edit' ? capability.edit : cap === 'profile.avatar' ? capability.avatar : actual.can(cap)
  return {
    ...actual,
    can,
    Capable: (p: { cap: Parameters<typeof actual.can>[0]; children: ReactNode; fallback?: ReactNode }) =>
      can(p.cap) ? p.children : (p.fallback ?? null),
  }
})

import { ProfileSection } from '../ProfileSection'
import { CREATED, LAST_LOGIN, USER, signedInAs } from './profileFixtures'

beforeEach(() => {
  capability.edit = false
  capability.avatar = false
  signedInAs(USER)
})

afterEach(async () => {
  // Inside act: afterEach hooks run last-registered first, so the section is still mounted here.
  await act(async () => {
    useAuthStore.setState({ user: null, isAuthenticated: false })
    await i18n.changeLanguage('en')
  })
})

describe('<ProfileSection>', () => {
  it('is a Profile card with its lead, and registers no draft part', () => {
    render(<ProfileSection />)
    expect(screen.getByRole('heading', { level: 2, name: 'Profile' })).toBeInTheDocument()
    expect(screen.getByText('How you appear to people you work with')).toBeInTheDocument()
    // Not under a SettingsDraftProvider: a section that called useRegisterDraft would throw here.
  })

  it('lists the rows in order: Photo, Full name, Email, Role, Organization ID, Member since, Last sign-in', () => {
    const { container } = render(<ProfileSection />)
    const labels = ['Photo', 'Full name', 'Email', 'Role', 'Organization ID', 'Member since', 'Last sign-in']
    const positions = labels.map((label) => {
      const el = screen.getByText(label)
      return Array.from(container.querySelectorAll('*')).indexOf(el)
    })
    expect(positions.every((p) => p >= 0)).toBe(true)
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)
  })

  describe('read-only while profile.edit is off', () => {
    it('shows the name in a read-only input that follows the name\'s own direction', () => {
      render(<ProfileSection />)
      const name = screen.getByLabelText('Full name')
      expect(name).toHaveValue('Amina Al-Harbi')
      expect(name).toHaveAttribute('readonly')
      expect(name).toHaveAttribute('dir', 'auto')
      expect(name).toHaveClass('bg-muted', 'text-muted-foreground')
    })

    it('explains who manages the name, and ties the sentence to the input', () => {
      render(<ProfileSection />)
      const help = screen.getByText('Your organization manages your name. Ask an admin to change it.')
      expect(screen.getByLabelText('Full name')).toHaveAccessibleDescription(help.textContent ?? '')
    })

    it('shows the email left to right in a read-only input, with its help', () => {
      render(<ProfileSection />)
      const email = screen.getByLabelText('Email')
      expect(email).toHaveValue('amina.alharbi@northwind.example')
      expect(email).toHaveAttribute('readonly')
      expect(email).toHaveAttribute('dir', 'ltr')
      expect(email).toHaveClass('bg-muted', 'text-muted-foreground')
      expect(email).toHaveAccessibleDescription('Used to sign in. Ask an admin to change it.')
    })

    it('hides the photo buttons and the job title', () => {
      render(<ProfileSection />)
      expect(screen.queryByRole('button', { name: 'Upload photo' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument()
      expect(screen.queryByLabelText('Job title')).not.toBeInTheDocument()
      expect(screen.queryByText('Job title')).not.toBeInTheDocument()
    })

    it('shows the initials in the photo row, as a decorative image', () => {
      render(<ProfileSection />)
      const photo = screen.getByText('Photo').closest('div.grid') as HTMLElement
      expect(within(photo).getByText('AA')).toBeInTheDocument()
      expect(screen.getByText('Shown next to your comments and uploads')).toBeInTheDocument()
      expect(within(photo).getByText('AA').closest('[aria-hidden="true"]')).not.toBeNull()
    })
  })

  describe('with profile.avatar and profile.edit on', () => {
    beforeEach(() => {
      capability.edit = true
      capability.avatar = true
    })

    it('shows Upload photo and Remove', () => {
      render(<ProfileSection />)
      expect(screen.getByRole('button', { name: 'Upload photo' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument()
    })

    it('shows Job title with its placeholder', () => {
      render(<ProfileSection />)
      expect(screen.getByLabelText('Job title')).toHaveAttribute('placeholder', 'e.g. Contracts manager')
    })

    it('makes the name editable and drops its help', () => {
      render(<ProfileSection />)
      expect(screen.getByLabelText('Full name')).not.toHaveAttribute('readonly')
      expect(screen.queryByText(/Your organization manages your name/)).not.toBeInTheDocument()
    })

    it('keeps the email read-only', () => {
      render(<ProfileSection />)
      expect(screen.getByLabelText('Email')).toHaveAttribute('readonly')
    })
  })

  it('shows only the capability that is on', () => {
    capability.avatar = true
    render(<ProfileSection />)
    expect(screen.getByRole('button', { name: 'Upload photo' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Job title')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Full name')).toHaveAttribute('readonly')
  })

  it.each(AXE_MODES)('has no axe violations in %s, read-only and with the capabilities on', async (mode) => {
    const readOnly = render(inMode(<ProfileSection />, mode))
    await expectNoAxeViolations(readOnly.container)
    readOnly.unmount()

    capability.edit = true
    capability.avatar = true
    const editable = render(inMode(<ProfileSection />, mode))
    await expectNoAxeViolations(editable.container)
  })

  it('has no English literal under the pseudo-locale, with the capabilities on or off', async () => {
    await installPseudoLocale()
    const allow = [
      USER.display_name,
      USER.email,
      'AA',
      'tnt_6789abcd',
      formatDate(CREATED),
      formatRelativeTime(LAST_LOGIN),
    ]
    const off = render(<ProfileSection />)
    expect(findLiteralText(off.container, allow)).toEqual([])
    off.unmount()

    capability.edit = true
    capability.avatar = true
    const on = render(<ProfileSection />)
    expect(findLiteralText(on.container, allow)).toEqual([])
    // Attributes are not text nodes: the placeholder has to come from t() too.
    expect(screen.getByLabelText(/Job title/)).toHaveAttribute('placeholder', '⟦e.g. Contracts manager⟧')
  })

  it('reads in Arabic, with the name and the email as they are', async () => {
    const arCommon = (await import('../../../../public/locales/ar/common.json')).default
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    render(<ProfileSection />)
    expect(screen.getByRole('heading', { level: 2, name: 'الملف الشخصي' })).toBeInTheDocument()
    expect(screen.getByLabelText('الاسم الكامل')).toHaveValue('Amina Al-Harbi')
    expect(screen.getByLabelText('البريد الإلكتروني')).toHaveAttribute('dir', 'ltr')
    expect(screen.getByText('معرّف المؤسسة')).toBeInTheDocument()
    expect(screen.getByText('مسؤول امتثال')).toBeInTheDocument()
    expect(screen.getByText('tnt_6789abcd')).toHaveAttribute('dir', 'ltr')
  })
})
