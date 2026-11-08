import { useRef, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import { TenantField } from '../TenantField'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { findLiteralText, installPseudoLocale } from '@/test/pseudoLocale'

// A controlled host, as the sign-in steps use the field.
function Host(p: {
  initial?: string
  initiallyLocked: boolean
  changeable?: boolean
  error?: string | null
  onChange?: (v: string) => void
}) {
  const [value, setValue] = useState(p.initial ?? 'acme')
  return (
    <TenantField
      value={value}
      onChange={(v) => {
        setValue(v)
        p.onChange?.(v)
      }}
      initiallyLocked={p.initiallyLocked}
      changeable={p.changeable}
      error={p.error}
    />
  )
}

afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

describe('<TenantField> locked', () => {
  it('shows the slug and its initial in a group named Tenant', () => {
    render(<Host initiallyLocked />)
    const chip = screen.getByRole('group', { name: 'Tenant' })
    expect(chip).toBe(screen.getByTestId('tenant-chip'))
    expect(within(chip).getByText('acme')).toHaveAttribute('dir', 'ltr')
    expect(within(chip).getByText('A')).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('upper-cases the initial of a slug that starts in lower case or with a digit', () => {
    const { rerender } = render(<TenantField value="globex" onChange={vi.fn()} initiallyLocked />)
    expect(within(screen.getByTestId('tenant-chip')).getByText('G')).toBeInTheDocument()
    rerender(<TenantField value="9lives" onChange={vi.fn()} initiallyLocked />)
    expect(within(screen.getByTestId('tenant-chip')).getByText('9')).toBeInTheDocument()
  })

  it('swaps in the input on Change, focused with its text selected', async () => {
    const user = userEvent.setup()
    render(<Host initiallyLocked />)
    await user.click(screen.getByRole('button', { name: 'Change tenant acme' }))
    const input = screen.getByRole('textbox', { name: 'Tenant' })
    expect(input).toHaveFocus()
    expect((input as HTMLInputElement).selectionStart).toBe(0)
    expect((input as HTMLInputElement).selectionEnd).toBe(4)
    expect(screen.queryByTestId('tenant-chip')).toBeNull()
    expect(screen.queryByTestId('tenant-change')).toBeNull()
  })

  it('names the button Change on screen and for the slug to assistive tech', () => {
    render(<Host initiallyLocked />)
    const change = screen.getByTestId('tenant-change')
    expect(change).toHaveTextContent('Change')
    expect(change).toHaveAccessibleName('Change tenant acme')
  })

  it('offers no Change when changeable is false', () => {
    render(<Host initiallyLocked changeable={false} />)
    expect(screen.getByRole('group', { name: 'Tenant' })).toBeInTheDocument()
    expect(screen.queryByTestId('tenant-change')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('keeps a 63-character slug in one truncating element', () => {
    const slug = 'a'.repeat(63)
    render(<Host initial={slug} initiallyLocked />)
    const el = within(screen.getByTestId('tenant-chip')).getByText(slug)
    expect(el.tagName).toBe('BDI')
    expect(el).toHaveAttribute('dir', 'ltr')
    // The truncating box keeps the page's direction, so in Arabic the slug starts by the tile (seat A M-3).
    expect(el.parentElement).toHaveClass('truncate')
    expect(el.parentElement).not.toHaveAttribute('dir')
  })

  it.each([
    ['a bidi control', 'acme\u202e'],
    ['an isolate', '\u2067acme'],
    ['a space', 'ac me'],
    ['a path', '../x'],
    ['a trailing newline', 'acme\n'],
    ['too long', 'a'.repeat(64)],
    ['empty', ''],
  ])('renders %s as the editable input, never as a chip', (_what, value) => {
    render(<Host initiallyLocked initial={value} />)
    expect(screen.queryByTestId('tenant-chip')).toBeNull()
    expect(screen.queryByTestId('tenant-change')).toBeNull()
    // A text input drops line breaks from its value itself, so compare without them.
    expect(screen.getByRole('textbox', { name: 'Tenant' })).toHaveValue(value.replace(/[\r\n]/g, ''))
  })

  it('shows an error under the chip and ties it to the group', () => {
    render(<Host initiallyLocked error="Tenant not found" />)
    expect(screen.getByRole('group', { name: 'Tenant' })).toHaveAccessibleDescription('Tenant not found')
  })
})

describe('<TenantField> editable', () => {
  it('renders a labelled input with the organization attributes and its help as the description', () => {
    render(<Host initiallyLocked={false} />)
    const input = screen.getByRole('textbox', { name: 'Tenant' })
    expect(input).toHaveAttribute('autocomplete', 'organization')
    expect(input).toHaveAttribute('name', 'tenantSlug')
    expect(input).toHaveAttribute('autocapitalize', 'none')
    expect(input).toHaveAttribute('spellcheck', 'false')
    expect(input).toHaveAttribute('dir', 'ltr')
    expect(input).toHaveAttribute('placeholder', 'e.g. acme')
    expect(input).toHaveClass('h-10')
    expect(input).toHaveValue('acme')
    expect(input).toHaveAccessibleDescription(/organization's ID/)
    expect(screen.queryByTestId('tenant-chip')).toBeNull()
  })

  it('reports each edit through onChange', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Host initiallyLocked={false} initial="" onChange={onChange} />)
    await user.type(screen.getByRole('textbox', { name: 'Tenant' }), 'gx')
    expect(onChange).toHaveBeenLastCalledWith('gx')
  })

  it('marks the input invalid and adds the error to its description', () => {
    render(<Host initiallyLocked={false} error="Enter your organization's ID" />)
    const input = screen.getByRole('textbox', { name: 'Tenant' })
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAccessibleDescription(/Enter your organization's ID/)
    expect(input).toHaveAccessibleDescription(/Ask your admin/)
  })

  it('has no aria-invalid without an error', () => {
    render(<Host initiallyLocked={false} />)
    expect(screen.getByRole('textbox', { name: 'Tenant' })).not.toHaveAttribute('aria-invalid')
  })

  it('hands the input to inputRef, and keeps it after Change', async () => {
    const user = userEvent.setup()
    let seen: HTMLInputElement | null = null
    function Probe() {
      const ref = useRef<HTMLInputElement | null>(null)
      return (
        <>
          <TenantField value="acme" onChange={vi.fn()} initiallyLocked inputRef={ref} />
          <button type="button" onClick={() => { seen = ref.current }}>
            probe
          </button>
        </>
      )
    }
    render(<Probe />)
    await user.click(screen.getByRole('button', { name: 'probe' }))
    expect(seen).toBeNull() // locked: no input to hand over
    await user.click(screen.getByRole('button', { name: 'Change tenant acme' }))
    await user.click(screen.getByRole('button', { name: 'probe' }))
    expect(seen).toBe(screen.getByRole('textbox', { name: 'Tenant' }))
  })

  it('does not steal focus when it starts editable', () => {
    render(<Host initiallyLocked={false} />)
    expect(screen.getByRole('textbox', { name: 'Tenant' })).not.toHaveFocus()
  })
})

describe('<TenantField> accessibility and copy', () => {
  it.each(AXE_MODES)('locked has no axe violations in %s', async (mode) => {
    const { container } = render(inMode(<Host initiallyLocked />, mode))
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('locked with an error has no axe violations in %s', async (mode) => {
    const { container } = render(inMode(<Host initiallyLocked error="Tenant not found" />, mode))
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('editable with an error has no axe violations in %s', async (mode) => {
    const { container } = render(inMode(<Host initiallyLocked={false} error="Required" />, mode))
    await expectNoAxeViolations(container)
  })

  it.each([true, false])('has no English literal under the pseudo-locale (locked %s)', async (locked) => {
    await installPseudoLocale()
    const { container } = render(<Host initiallyLocked={locked} />)
    expect(findLiteralText(container, ['acme', 'A'])).toEqual([])
  })

  it('reads in Arabic', async () => {
    const arAuth = (await import('../../../../public/locales/ar/auth.json')).default
    i18n.addResourceBundle('ar', 'auth', arAuth, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    render(<Host initiallyLocked />)
    expect(screen.getByRole('group', { name: 'المؤسسة' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'تغيير المؤسسة acme' })).toBeInTheDocument()
  })
})
