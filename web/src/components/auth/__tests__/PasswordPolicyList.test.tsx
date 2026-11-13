import { afterEach, describe, expect, it } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import i18n from 'i18next'

import { PasswordPolicyList } from '../PasswordPolicyList'
import { DEFAULT_PASSWORD_POLICY, PASSWORD_SPECIALS, type PasswordPolicy } from '@/lib/passwordPolicy'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { findLiteralText, installPseudoLocale } from '@/test/pseudoLocale'
import arAuth from '../../../../public/locales/ar/auth.json'

afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

const RELAXED: PasswordPolicy = {
  min_length: 8,
  require_upper: true,
  require_lower: true,
  require_digit: true,
  require_special: false,
}

const row = (name: string | RegExp) => screen.getByText(name).closest('li') as HTMLElement
const reads = (li: HTMLElement) => li.textContent

describe('<PasswordPolicyList>', () => {
  it('has one row for each rule, in the order of the rule list', () => {
    render(<PasswordPolicyList password="" confirm="" />)
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Not met:12 to 72 characters',
      'Not met:An uppercase letter',
      'Not met:A lowercase letter',
      'Not met:A number',
      `Not met:One of ${PASSWORD_SPECIALS}`,
      'Not met:Both passwords match',
    ])
  })

  it('shows today\'s six rules when it is given no policy, and when it is given the default', () => {
    const { unmount } = render(<PasswordPolicyList password="" confirm="" />)
    const bare = screen.getAllByRole('listitem').map((li) => li.textContent)
    unmount()
    render(<PasswordPolicyList password="" confirm="" policy={DEFAULT_PASSWORD_POLICY} />)
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(bare)
    expect(bare).toHaveLength(6)
  })

  it('states the minimum of the policy it is given and the 72 ceiling that no policy sets', () => {
    render(<PasswordPolicyList password="" confirm="" policy={RELAXED} />)
    expect(screen.getByText('8 to 72 characters')).toBeInTheDocument()
    expect(screen.queryByText('12 to 72 characters')).not.toBeInTheDocument()
  })

  it('reads the default policy as 12 to 72 characters, and the highest minimum as 72 to 72', () => {
    const { unmount } = render(<PasswordPolicyList password="" confirm="" />)
    expect(screen.getByText('12 to 72 characters')).toBeInTheDocument()
    unmount()
    render(<PasswordPolicyList password="" confirm="" policy={{ ...RELAXED, min_length: 72 }} />)
    expect(screen.getByText('72 to 72 characters')).toBeInTheDocument()
  })

  it('shows the length rule unmet past the ceiling, and its text says where the ceiling is', () => {
    render(<PasswordPolicyList password={'ب'.repeat(37)} confirm="" policy={RELAXED} />)
    const li = row('8 to 72 characters')
    expect(reads(li)).toMatch(/^Not met:/)
    expect(reads(li)).toContain('72')
  })

  it('shows only the rules the policy asks for, in the order of the rule list', () => {
    render(<PasswordPolicyList password="" confirm="" policy={RELAXED} />)
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Not met:8 to 72 characters',
      'Not met:An uppercase letter',
      'Not met:A lowercase letter',
      'Not met:A number',
      'Not met:Both passwords match',
    ])
  })

  it('drops each class the policy leaves out, and keeps the length and the match', () => {
    const bare = { ...RELAXED, require_upper: false, require_lower: false, require_digit: false }
    render(<PasswordPolicyList password="" confirm="" policy={bare} />)
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Not met:8 to 72 characters',
      'Not met:Both passwords match',
    ])
  })

  it('ticks the rules against the policy: a password of 8 bytes with no special meets all five', () => {
    render(<PasswordPolicyList password="Abcdefg1" confirm="Abcdefg1" policy={RELAXED} />)
    expect(screen.getAllByRole('listitem').every((li) => li.textContent?.startsWith('Met:'))).toBe(true)
  })

  it('fails the length rule of a policy by bytes, 37 Arabic letters among them (RF 1)', () => {
    const { rerender } = render(<PasswordPolicyList password={'ب'.repeat(36)} confirm="" policy={RELAXED} />)
    expect(reads(row('8 to 72 characters'))).toMatch(/^Met:/)
    rerender(<PasswordPolicyList password={'ب'.repeat(37)} confirm="" policy={RELAXED} />)
    expect(reads(row('8 to 72 characters'))).toMatch(/^Not met:/)
  })

  it('takes the id that its fields point their description at', () => {
    render(<PasswordPolicyList id="rules" password="" confirm="" />)
    expect(screen.getByRole('list')).toHaveAttribute('id', 'rules')
  })

  it('reads ? as no special: the server accepts only its own eight', () => {
    render(<PasswordPolicyList password="Abcdefghij1?" confirm="Abcdefghij1?" />)
    expect(reads(row(/^One of/))).toMatch(/^Not met:/)
    expect(reads(row('12 to 72 characters'))).toMatch(/^Met:/)
    expect(reads(row('Both passwords match'))).toMatch(/^Met:/)
  })

  it('shows every rule met for a password the server takes, typed twice', () => {
    render(<PasswordPolicyList password="Abcdefghij1!" confirm="Abcdefghij1!" />)
    expect(screen.getAllByRole('listitem').every((li) => li.textContent?.startsWith('Met:'))).toBe(true)
  })

  it('fails the length rule past the 72 bytes bcrypt can hash, where the server would answer 500', () => {
    const atLimit = `Aa1!${'x'.repeat(68)}`
    const { rerender } = render(<PasswordPolicyList password={atLimit} confirm="" />)
    expect(reads(row('12 to 72 characters'))).toMatch(/^Met:/)
    rerender(<PasswordPolicyList password={`${atLimit}x`} confirm="" />)
    expect(reads(row('12 to 72 characters'))).toMatch(/^Not met:/)
  })

  it('leaves the match rule unmet while both fields are empty', () => {
    render(<PasswordPolicyList password="" confirm="" />)
    expect(reads(row('Both passwords match'))).toMatch(/^Not met:/)
  })

  it('isolates the special glyphs left to right', () => {
    render(<PasswordPolicyList password="" confirm="" />)
    const bdi = within(row(/^One of/)).getByText(PASSWORD_SPECIALS)
    expect(bdi.tagName).toBe('BDI')
    expect(bdi).toHaveAttribute('dir', 'ltr')
  })

  it('keeps the same glyphs in Arabic, isolated', async () => {
    i18n.addResourceBundle('ar', 'auth', arAuth, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    const { container } = render(<PasswordPolicyList password="" confirm="" />)
    expect(container.querySelector('bdi[dir="ltr"]')).toHaveTextContent(PASSWORD_SPECIALS)
  })

  it('says the minimum in Arabic with the number from the policy, and only the rules asked for', async () => {
    i18n.addResourceBundle('ar', 'auth', arAuth, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    render(<PasswordPolicyList password="" confirm="" policy={{ ...RELAXED, min_length: 10 }} />)
    const items = screen.getAllByRole('listitem')
    expect(items).toHaveLength(5)
    expect(items[0]).toHaveTextContent('من 10 إلى 72 حرفًا')
    expect(items[0].textContent).not.toContain('{{')
    expect(items[0].textContent).not.toMatch(/[A-Za-z]/)
  })

  it('hides the drawn mark from readers and tells them in words', () => {
    const { container } = render(<PasswordPolicyList password="a" confirm="" />)
    for (const li of container.querySelectorAll('li')) {
      expect(li.querySelector('[aria-hidden="true"] svg')).not.toBeNull()
      expect(li.querySelector('.sr-only')).not.toBeNull()
    }
  })

  it('draws a met rule in the success colour and an unmet one muted', () => {
    const { container } = render(<PasswordPolicyList password="a" confirm="" />)
    expect(container.querySelector('svg.text-chart-2')).not.toBeNull() // lowercase, met
    expect(container.querySelector('svg.text-muted-foreground')).not.toBeNull()
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(inMode(<PasswordPolicyList password="a" confirm="" />, mode))
    await expectNoAxeViolations(container)
  })

  it('has no literal text', async () => {
    await installPseudoLocale()
    const { container } = render(<PasswordPolicyList password="a" confirm="" />)
    expect(findLiteralText(container)).toEqual([])
  })
})
