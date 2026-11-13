// The dialog that shows an administrator the reset link of one user: the link, a copy button, when it
// stops working, and what using it does. The token lives only in the `issued` prop; the table that
// owns it drops it on close, so there is nothing for a reopened dialog to show.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { useState } from 'react'

const copyTextMock = vi.hoisted(() => vi.fn(async (_text: string) => {}))
vi.mock('@/lib/clipboard', () => ({ copyText: copyTextMock }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { findLiteralText, installPseudoLocale } from '@/test/pseudoLocale'
import { formatDateTime } from '@/lib/formatters'
import arCommon from '../../../../public/locales/ar/common.json'
import enCommon from '../../../../public/locales/en/common.json'
import { ResetLinkDialog, type IssuedResetLink } from '../ResetLinkDialog'

// "<tenant_id>.<64 hex>": the shape the server mints (service/password_reset.go).
const TOKEN_A = `019a5c1e-0000-7000-8000-000000000002.${'a1'.repeat(32)}`
const TOKEN_B = `019a5c1e-0000-7000-8000-000000000002.${'b2'.repeat(32)}`
const EXPIRES = '2026-11-12T10:30:00Z'

const issued = (over: Partial<IssuedResetLink> = {}): IssuedResetLink => ({
  email: 'new@acme.test',
  reset_token: TOKEN_A,
  expires_at: EXPIRES,
  ...over,
})
const linkOf = (token: string) => `${window.location.origin}/reset-password?token=${encodeURIComponent(token)}`
const t = enCommon.identity.users

beforeEach(() => {
  copyTextMock.mockReset().mockResolvedValue(undefined)
  toast.success.mockReset()
  toast.error.mockReset()
})
afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

describe('<ResetLinkDialog>', () => {
  it('shows nothing while there is no link', () => {
    render(<ResetLinkDialog issued={null} onClose={() => {}} />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('shows the link to the reset page with that exact token, in a read-only field', () => {
    render(<ResetLinkDialog issued={issued()} onClose={() => {}} />)
    const dialog = screen.getByRole('dialog', { name: t.reset_link_title })
    const field = within(dialog).getByLabelText(t.reset_link_label)
    expect(field).toHaveValue(linkOf(TOKEN_A))
    expect(field).toHaveAttribute('readonly')
    // A URL is never reordered: the field reads left to right in an RTL page too.
    expect(field).toHaveAttribute('dir', 'ltr')
  })

  it('encodes the token into the query as one value', () => {
    render(<ResetLinkDialog issued={issued({ reset_token: 'a b/c&d.e' })} onClose={() => {}} />)
    expect(screen.getByLabelText(t.reset_link_label)).toHaveValue(
      `${window.location.origin}/reset-password?token=a%20b%2Fc%26d.e`,
    )
  })

  it('names the user, with the address kept left to right', () => {
    render(<ResetLinkDialog issued={issued()} onClose={() => {}} />)
    const email = screen.getByText('new@acme.test')
    expect(email.tagName).toBe('BDI')
    expect(email).toHaveAttribute('dir', 'ltr')
  })

  it('copies that link, and says so', async () => {
    const user = userEvent.setup()
    render(<ResetLinkDialog issued={issued()} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: t.copy_link }))
    expect(copyTextMock).toHaveBeenCalledTimes(1)
    expect(copyTextMock).toHaveBeenCalledWith(linkOf(TOKEN_A))
    expect(toast.success).toHaveBeenCalledWith(t.link_copied)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('says once that the copy failed, and still shows the link to copy by hand', async () => {
    copyTextMock.mockRejectedValue(new Error('no clipboard'))
    const user = userEvent.setup()
    render(<ResetLinkDialog issued={issued()} onClose={() => {}} />)
    await user.click(screen.getByRole('button', { name: t.copy_link }))
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(toast.error).toHaveBeenCalledWith(t.copy_failed)
    expect(toast.success).not.toHaveBeenCalled()
    expect(screen.getByLabelText(t.reset_link_label)).toHaveValue(linkOf(TOKEN_A))
  })

  it('shows when the link stops working as a local time, not as the ISO string', () => {
    render(<ResetLinkDialog issued={issued()} onClose={() => {}} />)
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain(formatDateTime(EXPIRES))
    expect(dialog.textContent).not.toContain(EXPIRES)
    expect(dialog.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}T/)
  })

  it('says what using it does, and that it works once for 30 minutes', () => {
    render(<ResetLinkDialog issued={issued()} onClose={() => {}} />)
    expect(screen.getByText('Using it signs the user out everywhere.')).toBeInTheDocument()
    expect(screen.getByText(t.reset_link_once)).toHaveTextContent(/once/i)
    expect(screen.getByText(t.reset_link_once)).toHaveTextContent(/30 minutes/)
  })

  it('closes from Done and from the close button', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<ResetLinkDialog issued={issued()} onClose={onClose} />)
    await user.click(screen.getByRole('button', { name: t.done }))
    expect(onClose).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  describe('closing and opening again', () => {
    // The owner of the state: closing sets it to null, issuing sets it to a new link.
    function Owner() {
      const [link, setLink] = useState<IssuedResetLink | null>(issued())
      return (
        <>
          <button type="button" onClick={() => setLink(issued({ reset_token: TOKEN_B }))}>issue again</button>
          <ResetLinkDialog issued={link} onClose={() => setLink(null)} />
        </>
      )
    }

    it('leaves no trace of the first token, and shows only the new one after a new issue', async () => {
      const user = userEvent.setup()
      render(<Owner />)
      expect(screen.getByLabelText(t.reset_link_label)).toHaveValue(linkOf(TOKEN_A))

      await user.click(screen.getByRole('button', { name: t.done }))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(screen.queryByDisplayValue(/reset-password/)).not.toBeInTheDocument()
      expect(document.body.innerHTML).not.toContain(TOKEN_A)

      await user.click(screen.getByRole('button', { name: 'issue again' }))
      expect(screen.getByLabelText(t.reset_link_label)).toHaveValue(linkOf(TOKEN_B))
      expect(document.body.innerHTML).not.toContain(TOKEN_A)
    })
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    render(inMode(<ResetLinkDialog issued={issued()} onClose={() => {}} />, mode))
    await expectNoAxeViolations(document.body)
  })

  it('has no English typed into the component: every word is the catalogue\'s', async () => {
    await installPseudoLocale()
    render(<ResetLinkDialog issued={issued()} onClose={() => {}} />)
    // Data, not words: the user's address and the formatted time.
    expect(findLiteralText(document.body, ['new@acme.test', formatDateTime(EXPIRES)])).toEqual([])
  })

  describe('in Arabic', () => {
    it('is in Arabic from the title to the note, with the link still left to right', async () => {
      i18n.addResourceBundle('ar', 'common', arCommon, true, true)
      await act(async () => {
        await i18n.changeLanguage('ar')
      })
      const a = arCommon.identity.users
      const user = userEvent.setup()
      render(<ResetLinkDialog issued={issued()} onClose={() => {}} />)

      const dialog = screen.getByRole('dialog', { name: a.reset_link_title })
      expect(within(dialog).getByText(a.reset_link_signs_out)).toBeInTheDocument()
      expect(within(dialog).getByText(a.reset_link_once)).toBeInTheDocument()
      expect(within(dialog).getByRole('button', { name: a.copy_link })).toBeInTheDocument()
      expect(within(dialog).getByRole('button', { name: a.done })).toBeInTheDocument()
      const field = within(dialog).getByLabelText(a.reset_link_label)
      expect(field).toHaveValue(linkOf(TOKEN_A))
      expect(field).toHaveAttribute('dir', 'ltr')

      // None of the English wording is left in the card.
      expect(dialog.textContent).not.toContain(t.reset_link_signs_out)
      expect(dialog.textContent).not.toContain(t.reset_link_once)
      expect(dialog.textContent).not.toContain(t.reset_link_title)

      await user.click(within(dialog).getByRole('button', { name: a.copy_link }))
      expect(toast.success).toHaveBeenCalledWith(a.link_copied)
    })
  })
})
