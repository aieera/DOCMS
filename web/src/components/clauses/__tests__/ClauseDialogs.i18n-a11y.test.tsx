import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { clauseOf, plain, resetClauseMocks, withClient } from './ClauseDialogs.harness'
import { patchClause } from '@/api/clauses'
import { notify } from '@/lib/notify'
import { CreateClauseDialog, EditClauseDialog } from '../ClauseDialogs'
import arCommon from '../../../../public/locales/ar/common.json'

beforeEach(resetClauseMocks)

describe('in Arabic', () => {
  beforeEach(async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
  })
  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage('en')
    })
  })

  it('shows the Create validation messages in Arabic', async () => {
    const user = userEvent.setup()
    render(withClient(<CreateClauseDialog open onOpenChange={vi.fn()} onCreated={vi.fn()} />))
    await user.click(screen.getByRole('button', { name: arCommon.clauses.create }))
    expect(screen.getByText(arCommon.clauses.name_required)).toBeVisible()
    expect(screen.getByText(arCommon.clauses.body_required)).toBeVisible()
  })

  it('says in Arabic that changing the wording of an approved clause returns it to draft', () => {
    render(
      withClient(
        <EditClauseDialog
          clause={clauseOf({ version: 3, approved_at: '2026-10-02T09:00:00Z' })}
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />,
      ),
    )
    const dialog = screen.getByRole('dialog')
    const description = plain(document.getElementById(dialog.getAttribute('aria-describedby')!)?.textContent ?? '')
    expect(description).toContain('تغيير النص يعيده إلى مسودة، ويجب أن يوافق عليه مسؤول أو مالك من جديد.')
    expect(description).toContain('v4')
    // The approval wording is the «موافق» family.
    expect(description).not.toMatch(/معتمد|اعتماد/)
  })

  it('reports the saved version in Arabic', async () => {
    vi.mocked(patchClause).mockResolvedValue(clauseOf({ version: 4 }))
    const user = userEvent.setup()
    const onSaved = vi.fn()
    render(withClient(<EditClauseDialog clause={clauseOf()} onClose={vi.fn()} onSaved={onSaved} />))
    fireEvent.change(screen.getByRole('textbox', { name: arCommon.clauses.body }), { target: { value: 'نص جديد' } })
    await user.click(screen.getByRole('button', { name: arCommon.clauses.save }))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(notify.success).toHaveBeenCalledWith(arCommon.clauses.saved_toast.replace('{{version}}', '4'))
  })
})

describe('accessibility', () => {
  it.each(AXE_MODES)('has no axe violations (Create, %s)', async (mode) => {
    render(inMode(withClient(<CreateClauseDialog open onOpenChange={vi.fn()} onCreated={vi.fn()} />), mode))
    await expectNoAxeViolations(document.body)
  })

  it.each(AXE_MODES)('has no axe violations (Edit, an approved clause, %s)', async (mode) => {
    render(
      inMode(
        withClient(
          <EditClauseDialog
            clause={clauseOf({ approved_at: '2026-10-02T09:00:00Z' })}
            onClose={vi.fn()}
            onSaved={vi.fn()}
          />,
        ),
        mode,
      ),
    )
    await expectNoAxeViolations(document.body)
  })

  it('has no axe violations on Create with both errors showing', async () => {
    const user = userEvent.setup()
    render(withClient(<CreateClauseDialog open onOpenChange={vi.fn()} onCreated={vi.fn()} />))
    await user.click(screen.getByRole('button', { name: 'Create clause' }))
    await expectNoAxeViolations(document.body)
  })
})
