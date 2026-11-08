import { useState } from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { deferred, QUIET, resetClauseMocks, withClient } from './ClauseDialogs.harness'
import { createClause } from '@/api/clauses'
import { notify } from '@/lib/notify'
import { CreateClauseDialog } from '../ClauseDialogs'

beforeEach(resetClauseMocks)

// The page owns `open`; this stands in for it, with a button to bring the dialog back.
function Reopener({ onCreated }: { onCreated: (id: string) => void }) {
  const [open, setOpen] = useState(true)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>reopen</button>
      <CreateClauseDialog open={open} onOpenChange={setOpen} onCreated={onCreated} />
    </>
  )
}

describe('<CreateClauseDialog>', () => {
  function setup() {
    const onCreated = vi.fn()
    const onOpenChange = vi.fn()
    const ui = withClient(<CreateClauseDialog open onOpenChange={onOpenChange} onCreated={onCreated} />)
    const view = render(ui)
    return { ...view, onCreated, onOpenChange, user: userEvent.setup() }
  }

  const nameBox = () => screen.getByRole('textbox', { name: 'Name' })
  const bodyBox = () => screen.getByRole('textbox', { name: 'Body' })
  const jurisdictionBox = () => screen.getByRole('textbox', { name: 'Jurisdiction (optional)' })
  const tagsBox = () => screen.getByRole('textbox', { name: 'Tags (comma-separated)' })
  const createButton = () => screen.getByRole('button', { name: 'Create clause' })

  it('opens as "New clause"', () => {
    setup()
    expect(screen.getByRole('dialog', { name: 'New clause' })).toBeVisible()
  })

  it('asks for a name and a body inline, marks the body invalid, and sends nothing', async () => {
    const { user, onCreated } = setup()
    expect(screen.queryByText('Enter a name.')).not.toBeInTheDocument()

    await user.click(createButton())

    const nameError = screen.getByText('Enter a name.')
    const bodyError = screen.getByText('Enter the clause body.')
    expect(bodyBox()).toHaveAttribute('aria-invalid', 'true')
    expect(nameBox()).toHaveAttribute('aria-invalid', 'true')
    // The reason is wired to its field, so a screen reader reads it after "invalid".
    expect(bodyBox()).toHaveAccessibleDescription('Enter the clause body.')
    expect(nameBox()).toHaveAccessibleDescription('Enter a name.')
    expect(nameError).toBeVisible()
    expect(bodyError).toBeVisible()
    expect(createClause).not.toHaveBeenCalled()
    expect(notify.error).not.toHaveBeenCalled()
    expect(onCreated).not.toHaveBeenCalled()
  })

  it('treats a name or body of only spaces as empty', async () => {
    const { user } = setup()
    await user.type(nameBox(), '   ')
    await user.type(bodyBox(), '   ')
    await user.click(createButton())
    expect(screen.getByText('Enter a name.')).toBeVisible()
    expect(screen.getByText('Enter the clause body.')).toBeVisible()
    expect(createClause).not.toHaveBeenCalled()
  })

  it('creates the clause once, even on a double click, then reports it and closes', async () => {
    const request = deferred<{ id: string }>()
    vi.mocked(createClause).mockReturnValue(request.promise)
    const { user, onCreated, onOpenChange } = setup()

    await user.type(nameBox(), 'Indemnity')
    await user.type(bodyBox(), 'Each party shall indemnify the other.')
    await user.type(jurisdictionBox(), 'US-CA')
    await user.type(tagsBox(), 'indemnity, mutual')

    // Two clicks in the same tick: the second must not see the first one's request as finished.
    const button = createButton()
    act(() => {
      button.click()
      button.click()
    })
    await user.dblClick(button)

    expect(createClause).toHaveBeenCalledTimes(1)
    expect(createClause).toHaveBeenCalledWith(
      {
        name: 'Indemnity',
        body_text: 'Each party shall indemnify the other.',
        jurisdiction: 'US-CA',
        tags: ['indemnity', 'mutual'],
      },
      QUIET,
    )
    expect(onCreated).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Creating…' })).toBeDisabled()

    await act(async () => {
      request.resolve({ id: 'c-9' })
    })

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('c-9'))
    expect(onCreated).toHaveBeenCalledTimes(1)
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(notify.success).toHaveBeenCalledWith('Clause created')
  })

  it('trims the jurisdiction and every tag, and drops empty tags, before saving', async () => {
    vi.mocked(createClause).mockResolvedValue({ id: 'c-9' })
    const { user, onCreated } = setup()
    await user.type(nameBox(), 'Term')
    await user.type(bodyBox(), 'This agreement runs for one year.')
    await user.type(jurisdictionBox(), '  EU  ')
    await user.type(tagsBox(), '  renewal ,  term,, ,  ')
    await user.click(createButton())

    await waitFor(() => expect(onCreated).toHaveBeenCalled())
    expect(createClause).toHaveBeenCalledWith(
      { name: 'Term', body_text: 'This agreement runs for one year.', jurisdiction: 'EU', tags: ['renewal', 'term'] },
      QUIET,
    )
  })

  it('sends an empty jurisdiction and no tags when both are left blank or spaces', async () => {
    vi.mocked(createClause).mockResolvedValue({ id: 'c-9' })
    const { user, onCreated } = setup()
    await user.type(nameBox(), 'Term')
    await user.type(bodyBox(), 'This agreement runs for one year.')
    await user.type(jurisdictionBox(), '   ')
    await user.click(createButton())
    await waitFor(() => expect(onCreated).toHaveBeenCalled())
    expect(createClause).toHaveBeenCalledWith(
      { name: 'Term', body_text: 'This agreement runs for one year.', jurisdiction: '', tags: [] },
      QUIET,
    )
  })

  it('splits tags on the Arabic comma too, as the Arabic placeholder is written with it', async () => {
    vi.mocked(createClause).mockResolvedValue({ id: 'c-9' })
    const { user, onCreated } = setup()
    await user.type(nameBox(), 'Term')
    await user.type(bodyBox(), 'This agreement runs for one year.')
    await user.type(tagsBox(), 'تعويض،متبادل, vendor')
    await user.click(createButton())
    await waitFor(() => expect(onCreated).toHaveBeenCalled())
    expect(vi.mocked(createClause).mock.calls[0][0].tags).toEqual(['تعويض', 'متبادل', 'vendor'])
  })

  it('keeps what was typed and says "Create failed" once when the request fails', async () => {
    vi.mocked(createClause).mockRejectedValue(new Error('network'))
    const { user, onCreated, onOpenChange } = setup()
    await user.type(nameBox(), 'Indemnity')
    await user.type(bodyBox(), 'Each party shall indemnify the other.')
    await user.click(createButton())

    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Create failed'))
    expect(notify.error).toHaveBeenCalledTimes(1)
    expect(notify.success).not.toHaveBeenCalled()
    expect(onCreated).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: 'New clause' })).toBeVisible()
    expect(nameBox()).toHaveValue('Indemnity')
    expect(createButton()).toBeEnabled()
  })

  it("adds the service's reason to the failure toast when it gave one", async () => {
    vi.mocked(createClause).mockRejectedValue({ response: { status: 400, data: { error: 'a clause with that name exists' } } })
    const { user } = setup()
    await user.type(nameBox(), 'Indemnity')
    await user.type(bodyBox(), 'Each party shall indemnify the other.')
    await user.click(createButton())

    await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))
    const [message, opts] = vi.mocked(notify.error).mock.calls[0]
    expect(message).toBe('Create failed')
    expect(opts?.description).toMatch(/a clause with that name exists/i)
  })

  it('puts dir="auto" on name, body, jurisdiction and tags once they hold text, and leaves an empty box alone', async () => {
    const { user } = setup()
    for (const box of [nameBox(), bodyBox(), jurisdictionBox(), tagsBox()]) {
      // An empty box under dir="auto" would pull its Arabic placeholder from the start side over to the left.
      expect(box).not.toHaveAttribute('dir')
    }
    await user.type(nameBox(), 'عقد')
    await user.type(bodyBox(), 'نص البند')
    await user.type(jurisdictionBox(), 'EU')
    await user.type(tagsBox(), 'تعويض')
    for (const box of [nameBox(), bodyBox(), jurisdictionBox(), tagsBox()]) {
      expect(box).toHaveAttribute('dir', 'auto')
    }
  })

  it('sets the body in the sans stack, not monospace', () => {
    setup()
    expect(bodyBox()).not.toHaveClass('font-mono')
  })

  it('opens empty and without errors the next time after a clause was created', async () => {
    vi.mocked(createClause).mockResolvedValue({ id: 'c-9' })
    const onCreated = vi.fn()
    const user = userEvent.setup()
    render(withClient(<Reopener onCreated={onCreated} />))
    await user.type(nameBox(), 'Indemnity')
    await user.type(bodyBox(), 'Each party shall indemnify the other.')
    await user.type(tagsBox(), 'mutual')
    await user.click(createButton())
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'reopen' }))

    expect(await screen.findByRole('dialog', { name: 'New clause' })).toBeVisible()
    expect(nameBox()).toHaveValue('')
    expect(bodyBox()).toHaveValue('')
    expect(tagsBox()).toHaveValue('')
    expect(screen.queryByText('Enter a name.')).not.toBeInTheDocument()
    expect(screen.queryByText('Enter the clause body.')).not.toBeInTheDocument()
  })

  it('keeps what was typed but not its error messages when cancelled and reopened', async () => {
    const user = userEvent.setup()
    render(withClient(<Reopener onCreated={vi.fn()} />))
    await user.type(nameBox(), 'Indemnity')
    await user.click(createButton())
    expect(screen.getByText('Enter the clause body.')).toBeVisible()

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'reopen' }))

    expect(await screen.findByRole('dialog', { name: 'New clause' })).toBeVisible()
    expect(nameBox()).toHaveValue('Indemnity')
    expect(screen.queryByText('Enter the clause body.')).not.toBeInTheDocument()
    expect(bodyBox()).not.toHaveAttribute('aria-invalid')
    expect(createClause).not.toHaveBeenCalled()
  })
})
