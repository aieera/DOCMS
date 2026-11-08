// TrashRowActions - the end cell of a Trash row: Restore, the trash icon button
// and (admins, on their own uncleared documents) a kebab.
//
// What these pin:
//  - the trash button is the sentence for the viewer's authority: an admin
//    "Delete X forever", a member "Remove X from my trash" (never "forever"),
//  - a folder cohort that cannot be restored hides Restore but keeps delete,
//  - the kebab (Remove from my trash) is only on the viewer's own documents
//    that are still in their trash,
//  - the test ids the e2e journeys and the old page used.
import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

// The kebab's Open workspace item is a router link; a plain anchor stands in for it.
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({
    children,
    to,
    params,
    ...rest
  }: { children?: React.ReactNode; to?: string; params?: Record<string, string> } & Record<string, unknown>) => (
    <a href={(to ?? '').replace('$workspaceId', params?.workspaceId ?? '')} {...rest}>
      {children}
    </a>
  ),
}))

import { TrashRowActions } from '@/components/trash/TrashRowActions'
import { isolate } from '@/lib/bidi'
import type { TrashRow } from '@/lib/trashRows'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

const docRow = (extra: Partial<TrashRow> = {}): TrashRow => ({
  key: 'doc:d1',
  kind: 'document',
  id: 'd1',
  name: 'Q3-forecast.xlsx',
  workspaceId: 'ws-1',
  legalHold: false,
  userCleared: false,
  restorable: true,
  isPrivate: false,
  mine: false,
  ...extra,
})

const folderRow = (extra: Partial<TrashRow> = {}): TrashRow => ({
  key: 'folder:f1',
  kind: 'folder',
  id: 'f1',
  name: 'Contracts',
  workspaceId: 'ws-1',
  legalHold: false,
  userCleared: false,
  restorable: true,
  isPrivate: false,
  mine: false,
  ...extra,
})

const makeHandlers = () => ({ restore: vi.fn(), requestDelete: vi.fn(), requestRemove: vi.fn() })

function setup(row: TrashRow, over: { canManage?: boolean; busy?: boolean } = {}) {
  const handlers = makeHandlers()
  const utils = render(
    <TrashRowActions row={row} canManage={over.canManage ?? false} busy={over.busy ?? false} handlers={handlers} />,
  )
  return { handlers, ...utils }
}

const name = (n: string) => isolate(n)

describe('<TrashRowActions> as an admin', () => {
  it('offers Restore and "Delete <name> forever"', async () => {
    const user = userEvent.setup()
    const row = docRow()
    const { handlers } = setup(row, { canManage: true })

    const restore = screen.getByRole('button', { name: `Restore ${name('Q3-forecast.xlsx')}` })
    expect(restore).toHaveTextContent('Restore')
    expect(restore).toHaveAttribute('data-testid', 'trash-restore-d1')
    await user.click(restore)
    expect(handlers.restore).toHaveBeenCalledWith(row)

    const del = screen.getByRole('button', { name: `Delete ${name('Q3-forecast.xlsx')} forever` })
    expect(del).toHaveAttribute('data-testid', 'trash-purge-d1')
    await user.click(del)
    expect(handlers.requestDelete).toHaveBeenCalledWith(row)
    expect(handlers.requestRemove).not.toHaveBeenCalled()
  })

  it('has no "Remove from my trash" button: that is the member’s trash button', () => {
    setup(docRow(), { canManage: true })
    expect(screen.queryByRole('button', { name: /remove .* from my trash/i })).toBeNull()
    expect(screen.queryByTestId('trash-remove-d1')).toBeNull()
  })

  it('uses the folder test ids for a folder cohort', async () => {
    const user = userEvent.setup()
    const row = folderRow()
    const { handlers } = setup(row, { canManage: true })

    expect(screen.getByTestId('trash-folder-restore-f1')).toHaveAccessibleName(`Restore ${name('Contracts')}`)
    await user.click(screen.getByTestId('trash-folder-purge-f1'))
    expect(handlers.requestDelete).toHaveBeenCalledWith(row)
    expect(screen.getByTestId('trash-folder-purge-f1')).toHaveAccessibleName(`Delete ${name('Contracts')} forever`)
  })

  it('hides Restore for a folder that cannot be restored, and keeps delete', () => {
    setup(folderRow({ restorable: false }), { canManage: true })
    expect(screen.queryByTestId('trash-folder-restore-f1')).toBeNull()
    expect(screen.queryByRole('button', { name: /^restore/i })).toBeNull()
    expect(screen.getByTestId('trash-folder-purge-f1')).toBeInTheDocument()
  })

  it('the trash icon button is destructive-toned, an icon with no text of its own', () => {
    setup(docRow(), { canManage: true })
    const del = screen.getByTestId('trash-purge-d1')
    expect(del).toHaveClass('text-destructive')
    expect(del).toHaveTextContent('')
    expect(del.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })
})

describe('<TrashRowActions> as a member', () => {
  it('offers Restore and "Remove <name> from my trash", never "forever"', async () => {
    const user = userEvent.setup()
    const row = docRow({ mine: true })
    const { handlers } = setup(row)

    expect(screen.getByTestId('trash-restore-d1')).toHaveAccessibleName(`Restore ${name('Q3-forecast.xlsx')}`)
    const remove = screen.getByRole('button', { name: `Remove ${name('Q3-forecast.xlsx')} from my trash` })
    expect(remove).toHaveAttribute('data-testid', 'trash-remove-d1')
    await user.click(remove)
    expect(handlers.requestRemove).toHaveBeenCalledWith(row)
    expect(handlers.requestDelete).not.toHaveBeenCalled()

    expect(screen.queryByRole('button', { name: /forever/i })).toBeNull()
    expect(screen.queryByTestId('trash-purge-d1')).toBeNull()
  })

  it('has no kebab: the trash button already is "Remove from my trash"', () => {
    setup(docRow({ mine: true }))
    expect(screen.queryByRole('button', { name: /more actions/i })).toBeNull()
  })

  it('Restore calls the restore handler with the row', async () => {
    const user = userEvent.setup()
    const row = docRow({ mine: true })
    const { handlers } = setup(row)
    await user.click(screen.getByTestId('trash-restore-d1'))
    expect(handlers.restore).toHaveBeenCalledWith(row)
  })
})

describe('<TrashRowActions> column alignment', () => {
  it('an administrator’s row without a kebab keeps its kebab’s width, so Restore and the trash button line up down the column', () => {
    const { unmount } = setup(docRow({ mine: true }), { canManage: true })
    expect(screen.getByRole('button', { name: /more actions/i })).toBeInTheDocument()
    expect(screen.queryByTestId('trash-menu-spacer-d1')).toBeNull()
    unmount()

    setup(docRow({ mine: false }), { canManage: true })
    const spacer = screen.getByTestId('trash-menu-spacer-d1')
    expect(spacer).toHaveAttribute('aria-hidden', 'true')
    expect(spacer).toHaveClass('w-8', 'shrink-0')
    expect(spacer).toBeEmptyDOMElement()
  })

  it('a member’s row has no spacer: there is no kebab to line up with', () => {
    setup(docRow({ mine: true }))
    expect(screen.queryByTestId('trash-menu-spacer-d1')).toBeNull()
  })
})

describe('<TrashRowActions> kebab', () => {
  const kebabName = `More actions for ${name('Q3-forecast.xlsx')}`

  it('appears on an admin’s own document that is still in their trash, and removes it from there', async () => {
    const user = userEvent.setup()
    const row = docRow({ mine: true })
    const { handlers } = setup(row, { canManage: true })

    await user.click(screen.getByRole('button', { name: kebabName }))
    await user.click(await screen.findByRole('menuitem', { name: 'Remove from my trash' }))

    await waitFor(() => expect(handlers.requestRemove).toHaveBeenCalledWith(row))
    expect(handlers.requestDelete).not.toHaveBeenCalled()
  })

  it.each([
    ['a document somebody else deleted', docRow({ mine: false })],
    ['a document the admin has already cleared', docRow({ mine: true, userCleared: true })],
  ])('is absent for %s', (_label, row) => {
    setup(row, { canManage: true })
    expect(screen.queryByRole('button', { name: /more actions/i })).toBeNull()
  })

  // QA #20: document rows had a "⋯" menu and folder rows did not. A folder cohort has no
  // per-user trash to clear itself from, so its menu holds the one thing that applies: the
  // workspace it came from.
  it('is on a folder cohort too, with an Open workspace link and no Remove item', async () => {
    const user = userEvent.setup()
    setup(folderRow(), { canManage: true })
    const kebab = screen.getByRole('button', { name: `More actions for ${name('Contracts')}` })
    expect(kebab).toHaveAttribute('data-testid', 'trash-menu-f1')
    expect(screen.queryByTestId('trash-menu-spacer-f1')).toBeNull()

    await user.click(kebab)
    const open = await screen.findByRole('menuitem', { name: 'Open workspace' })
    expect(open.closest('a')?.getAttribute('href') ?? open.getAttribute('href')).toBe('/workspaces/ws-1')
    expect(screen.queryByRole('menuitem', { name: 'Remove from my trash' })).toBeNull()
  })

  it('is absent for a folder cohort that names no workspace (nothing to open)', () => {
    setup(folderRow({ workspaceId: '' }), { canManage: true })
    expect(screen.queryByRole('button', { name: /more actions/i })).toBeNull()
    expect(screen.getByTestId('trash-menu-spacer-f1')).toBeInTheDocument()
  })

  it('has its Remove item disabled while a call runs', async () => {
    const user = userEvent.setup()
    const { handlers } = setup(docRow({ mine: true }), { canManage: true, busy: true })
    await user.click(screen.getByRole('button', { name: kebabName }))
    const item = await screen.findByRole('menuitem', { name: 'Remove from my trash' })
    expect(item).toHaveAttribute('aria-disabled', 'true')
    await user.click(item)
    expect(handlers.requestRemove).not.toHaveBeenCalled()
  })
})

describe('<TrashRowActions> while busy', () => {
  // Never natively `disabled`: a focused button that disables itself drops keyboard focus to
  // <body> (the HTML focus fixup), and the row that then leaves has nothing to give it back.
  it('marks Restore and the trash button aria-disabled, not disabled, and keeps the dimmed look', () => {
    setup(docRow({ mine: true }), { busy: true })
    for (const id of ['trash-restore-d1', 'trash-remove-d1']) {
      const button = screen.getByTestId(id)
      expect(button).toHaveAttribute('aria-disabled', 'true')
      expect(button).not.toBeDisabled()
      expect(button.className).toContain('aria-disabled:opacity-50')
    }
  })

  it('is not aria-disabled when idle', () => {
    setup(docRow({ mine: true }))
    expect(screen.getByTestId('trash-restore-d1')).not.toHaveAttribute('aria-disabled')
    expect(screen.getByTestId('trash-remove-d1')).not.toHaveAttribute('aria-disabled')
  })

  it('does not call a handler from an aria-disabled button', async () => {
    const user = userEvent.setup()
    const { handlers } = setup(docRow(), { canManage: true, busy: true })
    await user.click(screen.getByTestId('trash-restore-d1'))
    await user.click(screen.getByTestId('trash-purge-d1'))
    expect(handlers.restore).not.toHaveBeenCalled()
    expect(handlers.requestDelete).not.toHaveBeenCalled()
  })

  it('keeps keyboard focus on Restore when the row turns busy', () => {
    const handlers = makeHandlers()
    const row = docRow()
    const { rerender } = render(<TrashRowActions row={row} canManage={false} busy={false} handlers={handlers} />)
    const restore = screen.getByTestId('trash-restore-d1')
    restore.focus()
    rerender(<TrashRowActions row={row} canManage={false} busy handlers={handlers} />)
    expect(screen.getByTestId('trash-restore-d1')).toBe(restore)
    expect(restore).toHaveFocus()
  })
})

describe('<TrashRowActions> names', () => {
  it('isolates a user-typed name so it cannot reorder the sentence around it', () => {
    setup(docRow({ name: 'تقرير Q3' }), { canManage: true })
    expect(screen.getByTestId('trash-restore-d1').getAttribute('aria-label')).toBe(`Restore ${isolate('تقرير Q3')}`)
  })
})

describe('<TrashRowActions> accessibility', () => {
  it.each(AXE_MODES)('has no axe violations (admin row with kebab, %s)', async (mode) => {
    const { container } = render(
      inMode(
        <table>
          <tbody>
            <tr>
              <td>
                <TrashRowActions
                  row={docRow({ mine: true })}
                  canManage
                  busy={false}
                  handlers={makeHandlers()}
                />
              </td>
            </tr>
          </tbody>
        </table>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('has no axe violations (member row, %s)', async (mode) => {
    const { container } = render(
      inMode(
        <table>
          <tbody>
            <tr>
              <td>
                <TrashRowActions row={docRow({ mine: true })} canManage={false} busy={false} handlers={makeHandlers()} />
              </td>
            </tr>
          </tbody>
        </table>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })

  it('has no axe violations with the kebab open (scans the portal on document.body)', async () => {
    const user = userEvent.setup()
    setup(docRow({ mine: true }), { canManage: true })
    await user.click(screen.getByRole('button', { name: `More actions for ${name('Q3-forecast.xlsx')}` }))
    await screen.findByRole('menuitem', { name: 'Remove from my trash' })
    await expectNoAxeViolations(document.body)
  })
})
