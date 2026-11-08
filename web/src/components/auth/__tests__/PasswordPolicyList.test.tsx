import { afterEach, describe, expect, it } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import i18n from 'i18next'

import { PasswordPolicyList } from '../PasswordPolicyList'
import { PASSWORD_SPECIALS } from '@/lib/passwordPolicy'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { findLiteralText, installPseudoLocale } from '@/test/pseudoLocale'
import arAuth from '../../../../public/locales/ar/auth.json'

afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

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
