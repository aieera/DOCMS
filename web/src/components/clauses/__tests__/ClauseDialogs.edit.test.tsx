import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { Clause } from '@/api/clauses'
import { clauseOf, deferred, plain, QUIET, resetClauseMocks, withClient } from './ClauseDialogs.harness'
import { patchClause } from '@/api/clauses'
import { notify } from '@/lib/notify'
import { EditClauseDialog } from '../ClauseDialogs'

beforeEach(resetClauseMocks)

describe('<EditClauseDialog>', () => {
  function setup(clause: Clause = clauseOf()) {
    const onClose = vi.fn()
    const onSaved = vi.fn()
    const view = render(withClient(<EditClauseDialog clause={clause} onClose={onClose} onSaved={onSaved} />))
    return { ...view, onClose, onSaved, user: userEvent.setup() }
  }

  const nameBox = () => screen.getByRole('textbox', { name: 'Name' })
  const bodyBox = () => screen.getByRole('textbox', { name: 'Body' })
  const jurisdictionBox = () => screen.getByRole('textbox', { name: 'Jurisdiction' })
  const tagsBox = () => screen.getByRole('textbox', { name: 'Tags (comma-separated)' })
  const saveButton = () => screen.getByRole('button', { name: 'Save' })

  /** Replaces a box's text in one step (typing character by character would also work, but is slow for a body). */
  const setText = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } })

  it('titles the dialog with the clause name and prefills every field', () => {
    setup()
    expect(plain(screen.getByRole('heading', { level: 2 }).textContent)).toBe('Edit "Indemnity"')
    expect(nameBox()).toHaveValue('Indemnity')
    expect(bodyBox()).toHaveValue('Each party shall indemnify the other.')
    expect(jurisdictionBox()).toHaveValue('US-CA')
    expect(tagsBox()).toHaveValue('indemnity, mutual')
  })

  it('keeps Save disabled until a field changes, and again once the change is undone', async () => {
    const { user } = setup()
    expect(saveButton()).toBeDisabled()

    await user.type(nameBox(), '!')
    expect(saveButton()).toBeEnabled()

    await user.type(nameBox(), '{Backspace}')
    expect(saveButton()).toBeDisabled()
  })

  it('does not enable Save for a tag reorder or for spaces around the jurisdiction', () => {
    setup()
    setText(tagsBox(), 'mutual, indemnity')
    expect(saveButton()).toBeDisabled()
    setText(tagsBox(), 'indemnity, mutual')
    setText(jurisdictionBox(), '  US-CA ')
    expect(saveButton()).toBeDisabled()
  })

  it('sends only the changed fields: a body edit is just the body', async () => {
    vi.mocked(patchClause).mockResolvedValue(clauseOf({ version: 4 }))
    const { user, onSaved } = setup()
    setText(bodyBox(), 'Each party shall indemnify and hold harmless the other.')
    await user.click(saveButton())

    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(patchClause).toHaveBeenCalledTimes(1)
    expect(patchClause).toHaveBeenCalledWith('c-1', { body_text: 'Each party shall indemnify and hold harmless the other.' }, QUIET)
  })

  it('trims the jurisdiction and every tag before saving', async () => {
    vi.mocked(patchClause).mockResolvedValue(clauseOf({ version: 4 }))
    const { user, onSaved } = setup()
    setText(jurisdictionBox(), '  EU  ')
    setText(tagsBox(), '  renewal ,  term,, ')
    await user.click(saveButton())

    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(patchClause).toHaveBeenCalledWith('c-1', { jurisdiction: 'EU', tags: ['renewal', 'term'] }, QUIET)
  })

  it('can clear the jurisdiction and the tags', async () => {
    vi.mocked(patchClause).mockResolvedValue(clauseOf({ version: 4 }))
    const { user, onSaved } = setup()
    setText(jurisdictionBox(), '')
    setText(tagsBox(), '')
    await user.click(saveButton())
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(patchClause).toHaveBeenCalledWith('c-1', { jurisdiction: '', tags: [] }, QUIET)
  })

  it('does not call a clause saved with a padded jurisdiction or tag "changed" until the user edits it', async () => {
    // Rows saved before the dialogs trimmed can hold " US " or "a ". Opening one is not an edit.
    vi.mocked(patchClause).mockResolvedValue(clauseOf({ version: 4 }))
    const { user, onSaved } = setup(clauseOf({ jurisdiction: ' US ', tags: ['a ', 'b'] }))
    expect(saveButton()).toBeDisabled()

    // Tidying the padding is a change, and is sent trimmed.
    setText(jurisdictionBox(), 'US')
    expect(saveButton()).toBeEnabled()
    await user.click(saveButton())
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(patchClause).toHaveBeenCalledWith('c-1', { jurisdiction: 'US' }, QUIET)
  })

  it('keeps Save disabled when the name or the body is emptied', () => {
    setup()
    setText(nameBox(), '   ')
    expect(saveButton()).toBeDisabled()
    setText(nameBox(), 'Indemnity v2')
    expect(saveButton()).toBeEnabled()
    setText(bodyBox(), '')
    expect(saveButton()).toBeDisabled()
  })

  it('says a draft save bumps the version, and does not talk about approval', () => {
    setup(clauseOf({ version: 3, approved_at: null }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Saving bumps the clause to v4.', { exact: false })).toBeVisible()
    expect(within(dialog).queryByText(/returns it to draft/i)).not.toBeInTheDocument()
    expect(within(dialog).queryByText(/approval resets/i)).not.toBeInTheDocument()
  })

  it('adds that changing the wording returns an approved clause to draft', () => {
    setup(clauseOf({ version: 3, approved_at: '2026-10-02T09:00:00Z', approved_by: 'u-2' }))
    const dialog = screen.getByRole('dialog')
    const description = dialog.getAttribute('aria-describedby')
    expect(description).toBeTruthy()
    expect(plain(document.getElementById(description!)?.textContent ?? '')).toBe(
      'Saving bumps the clause to v4. Changing the wording returns it to draft. An admin or owner must approve it again.',
    )
  })

  it('reports the new version and hands the saved clause to onSaved', async () => {
    const saved = clauseOf({ version: 4, body_text: 'New wording.' })
    vi.mocked(patchClause).mockResolvedValue(saved)
    const { user, onSaved, onClose } = setup()
    setText(bodyBox(), 'New wording.')
    await user.click(saveButton())

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved))
    expect(notify.success).toHaveBeenCalledWith('Clause saved — now v4')
    expect(notify.error).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('saves once on a double click, so the version is bumped once', async () => {
    const request = deferred<Clause>()
    vi.mocked(patchClause).mockReturnValue(request.promise)
    const { user, onSaved } = setup()
    setText(bodyBox(), 'New wording.')

    const button = saveButton()
    act(() => {
      button.click()
      button.click()
    })
    await user.dblClick(button)

    expect(patchClause).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled()
    await act(async () => {
      request.resolve(clauseOf({ version: 4 }))
    })
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
  })

  it('says "Save failed" once, stays open and keeps the edit when the save fails', async () => {
    vi.mocked(patchClause).mockRejectedValue(new Error('boom'))
    const { user, onSaved, onClose } = setup()
    setText(bodyBox(), 'New wording.')
    await user.click(saveButton())

    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Save failed'))
    expect(notify.error).toHaveBeenCalledTimes(1)
    expect(notify.success).not.toHaveBeenCalled()
    expect(onSaved).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeVisible()
    expect(bodyBox()).toHaveValue('New wording.')
    expect(saveButton()).toBeEnabled()
  })

  it('can be retried after a failed save', async () => {
    vi.mocked(patchClause).mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(clauseOf({ version: 4 }))
    const { user, onSaved } = setup()
    setText(bodyBox(), 'New wording.')
    await user.click(saveButton())
    await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))
    await user.click(saveButton())
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(patchClause).toHaveBeenCalledTimes(2)
  })

  it('closes through Cancel and sends nothing', async () => {
    const { user, onClose } = setup()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(patchClause).not.toHaveBeenCalled()
  })

  it('closes on Escape', async () => {
    const { user, onClose } = setup()
    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('puts dir="auto" on the prefilled name, body, jurisdiction and tags; the body is not monospace', () => {
    setup()
    for (const box of [nameBox(), bodyBox(), jurisdictionBox(), tagsBox()]) {
      expect(box).toHaveAttribute('dir', 'auto')
    }
    expect(bodyBox()).not.toHaveClass('font-mono')
  })

  it('opens wide: the Edit dialog uses the large size', () => {
    setup()
    expect(screen.getByRole('dialog')).toHaveClass('max-w-2xl')
  })

  it('tolerates a clause whose tags or jurisdiction the service sent as null', () => {
    setup(clauseOf({ tags: null as unknown as string[], jurisdiction: null as unknown as string }))
    expect(tagsBox()).toHaveValue('')
    expect(jurisdictionBox()).toHaveValue('')
    expect(saveButton()).toBeDisabled()
  })
})
