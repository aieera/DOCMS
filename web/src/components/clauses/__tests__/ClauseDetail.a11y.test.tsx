import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import { getClauseVariations } from '@/api/clauses'
import { renderWithProviders } from '@/test/renderWithProviders'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'
import { ClauseDetail } from '../ClauseDetail'
import { APPROVED_AT, makeClause, makeGroup, makeVariations, plain } from './clauseDetail.fixtures'

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const { MockLink } = await import('./MockLink')
  return { ...(await importOriginal<typeof import('@tanstack/react-router')>()), Link: MockLink }
})
vi.mock('@/api/clauses', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/clauses')>()),
  getClauseVariations: vi.fn(),
}))

beforeEach(() => {
  vi.mocked(getClauseVariations).mockReset().mockResolvedValue(
    makeVariations(7, [makeGroup({ document_ids: ['d-1', 'd-2'] })]),
  )
})

afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('en') })
})

function renderDetail(over: Partial<React.ComponentProps<typeof ClauseDetail>> = {}) {
  const fns = { onEdit: vi.fn(), onApprove: vi.fn(), onRevoke: vi.fn(), onDelete: vi.fn(), onClose: vi.fn(), onEscape: vi.fn() }
  const view = renderWithProviders(<ClauseDetail clause={makeClause()} canManage={true} {...fns} {...over} />)
  return { ...fns, ...view }
}

const moreMenu = () => screen.getByRole('button', { name: (n) => plain(n).startsWith('More actions for') })

describe('ClauseDetail — Esc', () => {
  it('calls onEscape for Esc pressed inside the pane', async () => {
    const user = userEvent.setup()
    const { onEscape } = renderDetail()
    screen.getByRole('button', { name: 'Edit' }).focus()
    await user.keyboard('{Escape}')
    expect(onEscape).toHaveBeenCalledTimes(1)
  })

  it('leaves the Esc that closes the More menu to the menu', async () => {
    const user = userEvent.setup()
    const { onEscape } = renderDetail()
    await user.click(moreMenu())
    expect(screen.getByRole('menu')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(onEscape).not.toHaveBeenCalled()
  })

  it('is harmless without a handler', async () => {
    const user = userEvent.setup()
    renderDetail({ onEscape: undefined })
    screen.getByRole('button', { name: 'Edit' }).focus()
    await user.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: 'Edit' })).toHaveFocus()
  })
})

describe('ClauseDetail — More menu while a change is in flight', () => {
  it('keeps Copy wording and waits to Delete', async () => {
    const user = userEvent.setup()
    renderDetail({ busy: true })
    await user.click(moreMenu())
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('menuitem', { name: 'Copy wording' })).not.toHaveAttribute('aria-disabled')
  })
})

describe('ClauseDetail — Arabic', () => {
  async function inArabic() {
    await act(async () => {
      i18n.addResourceBundle('ar', 'common', arCommon, true, true)
      await i18n.changeLanguage('ar')
    })
  }

  it('says Approve and Approved in the approval family, never معتمد or اعتماد', async () => {
    await inArabic()
    const draft = renderDetail()
    expect(screen.getByText('مسودة')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'موافقة' })).toBeInTheDocument()
    await screen.findByText('mutual')
    draft.unmount()

    renderDetail({ clause: makeClause({ approved_at: APPROVED_AT }) })
    expect(screen.getByText('موافق عليه')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'سحب الموافقة' })).toBeInTheDocument()
    await waitFor(() => expect(plain(document.body.textContent)).toContain('مستخدم في 7 مستندات'))
    expect(document.body.textContent).not.toMatch(/معتمد|اعتماد|معتمَد/)
  })

  it('keeps the plural forms and Latin digits of the character count', async () => {
    await inArabic()
    renderDetail({ clause: makeClause({ body_text: 'ب'.repeat(1234) }) })
    expect(screen.getByText('1,234 حرفًا')).toBeInTheDocument()
  })
})

describe('ClauseDetail — axe', () => {
  it.each(AXE_MODES)('has no violations in %s, with usage and variations loaded', async (mode) => {
    if (mode === 'rtl') await act(async () => { await i18n.addResourceBundle('ar', 'common', arCommon, true, true); await i18n.changeLanguage('ar') })
    const { container } = renderWithProviders(
      inMode(
        <ClauseDetail
          clause={makeClause({ approved_at: APPROVED_AT, name: mode === 'rtl' ? 'اتفاقية سرية متبادلة' : 'Mutual NDA' })}
          canManage
          onEdit={vi.fn()} onApprove={vi.fn()} onRevoke={vi.fn()} onDelete={vi.fn()} onClose={vi.fn()}
        />,
        mode,
      ),
    )
    await screen.findAllByRole('link')
    await expectNoAxeViolations(container)
  })
})
