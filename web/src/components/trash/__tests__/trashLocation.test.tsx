// Trash rows must say where a restore will land (BUG-13).
//
// The trash tables listed Title / Size / Deleted and nothing else, so
// "Restore" was a blind action — there was no way to tell which
// workspace or folder the document would reappear in.
//
// The other half of the requirement is a NEGATIVE one: neither trash
// endpoint returns a purge or retention date
// (services/document/internal/handler/trash_handler.go trashEntry has
// id/title/workspace_id/folder_id/mime_type/total_size_bytes/
// lifecycle_state/created_by*/deleted_by*/deleted_at/user_cleared and
// nothing else), so no such column exists and none must be invented.

import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

import { TrashLocation } from '@/components/trash/TrashLocation'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

// The router Link becomes a plain anchor whose href has the `$param` segments
// of `to` filled from `params`.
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

describe('<TrashLocation>', () => {
  it('shows workspace and folder', () => {
    render(<TrashLocation location={{ workspaceName: 'Legal', folderName: 'Contracts' }} />)
    expect(screen.getByText(/Legal/)).toBeInTheDocument()
    expect(screen.getByText(/Contracts/)).toBeInTheDocument()
  })

  it('degrades to the workspace when the folder cannot be resolved', () => {
    // A folder deleted in the same cascade as the document 404s on
    // lookup. Showing the workspace alone is honest; guessing is not.
    render(<TrashLocation location={{ workspaceName: 'Legal' }} />)
    expect(screen.getByText(/Legal/)).toBeInTheDocument()
  })

  it('renders an em dash rather than inventing a location', () => {
    render(<TrashLocation location={{}} />)
    expect(screen.getByText('—')).toBeInTheDocument()
  })

  describe('bare', () => {
    it('renders the location as plain text in a <bdi>, with no icon', () => {
      const { container } = render(
        <TrashLocation bare location={{ workspaceName: 'Legal', folderName: 'Contracts' }} />,
      )

      const bdi = container.querySelector('bdi')
      expect(bdi).not.toBeNull()
      expect(bdi).toHaveTextContent('Legal › Contracts')
      expect(container.querySelector('svg')).toBeNull()
      // The wrapper IS the bdi: it drops into a sentence ("From …") unwrapped.
      expect(container.firstElementChild).toBe(bdi)
    })

    it('leaves mirroring to the browser: the separator is hidden from assistive tech and is not a box a rotation could flip', () => {
      const { container } = render(
        <TrashLocation bare location={{ workspaceName: 'Legal', folderName: 'Contracts' }} />,
      )

      const sep = screen.getByText('›')
      expect(sep).toHaveAttribute('aria-hidden', 'true')
      // U+203A is a mirrored character: in an RTL sentence the browser already draws it
      // reversed. Giving it a box (inline-block) would let rtl:rotate-180 act and turn it
      // back, so the span must stay inline, exactly like the icon form's.
      expect(sep).not.toHaveClass('inline-block')
      expect(sep).toHaveClass('rtl:rotate-180')
      expect(container.querySelector('bdi')?.textContent).toBe('Legal › Contracts')
    })

    it('degrades to the workspace alone, with no separator', () => {
      const { container } = render(<TrashLocation bare location={{ workspaceName: 'Legal' }} />)
      expect(container.querySelector('bdi')).toHaveTextContent(/^Legal$/)
      expect(screen.queryByText('›')).toBeNull()
    })

    it('shows an em dash rather than inventing a location', () => {
      const { container } = render(<TrashLocation bare location={{}} />)
      expect(container.querySelector('bdi')).toHaveTextContent(/^—$/)
    })

    it('does not invent an English workspace name when only the folder resolved', () => {
      const { container } = render(<TrashLocation bare location={{ folderName: 'Contracts' }} />)
      expect(container.textContent).not.toMatch(/unknown/i)
      expect(container.querySelector('bdi')).toHaveTextContent('— › Contracts')
    })

    it.each(AXE_MODES)('has no axe violations (%s)', async (mode) => {
      const { container } = render(
        inMode(
          <p>
            From <TrashLocation bare location={{ workspaceName: 'Legal', folderName: 'Contracts' }} />
          </p>,
          mode,
        ),
      )
      await expectNoAxeViolations(container)
    })

    describe('with a workspaceId', () => {
      it('turns the workspace name into the link to that workspace, and only the workspace', () => {
        const { container } = render(
          <TrashLocation
            bare
            workspaceId="ws-1"
            location={{ workspaceName: 'Legal', folderName: 'Contracts' }}
          />,
        )
        const link = screen.getByRole('link', { name: 'Legal' })
        expect(link).toHaveAttribute('href', '/workspaces/ws-1')
        expect(screen.getAllByRole('link')).toHaveLength(1)
        // The text is the same sentence fragment, link or not, inside the one <bdi>.
        expect(container.querySelector('bdi')).toHaveTextContent('Legal › Contracts')
        expect(container.firstElementChild).toBe(container.querySelector('bdi'))
      })

      it('links the workspace when the folder did not resolve', () => {
        render(<TrashLocation bare workspaceId="ws-1" location={{ workspaceName: 'Legal' }} />)
        expect(screen.getByRole('link', { name: 'Legal' })).toHaveAttribute('href', '/workspaces/ws-1')
      })

      it('draws no link around the em dash of an unresolved workspace', () => {
        const { container } = render(
          <TrashLocation bare workspaceId="ws-1" location={{ folderName: 'Contracts' }} />,
        )
        expect(screen.queryByRole('link')).toBeNull()
        expect(container.querySelector('bdi')).toHaveTextContent('— › Contracts')
      })

      it('draws no link when no workspaceId is given', () => {
        render(<TrashLocation bare location={{ workspaceName: 'Legal', folderName: 'Contracts' }} />)
        expect(screen.queryByRole('link')).toBeNull()
      })

      it.each(AXE_MODES)('has no axe violations inside a sentence (%s)', async (mode) => {
        const { container } = render(
          inMode(
            <p>
              From{' '}
              <TrashLocation
                bare
                workspaceId="ws-1"
                location={{ workspaceName: 'Legal', folderName: 'Contracts' }}
              />{' '}
              · 2.0 KB
            </p>,
            mode,
          ),
        )
        await expectNoAxeViolations(container)
      })
    })
  })

  it('keeps the icon form when bare is not set', () => {
    const { container } = render(<TrashLocation location={{ workspaceName: 'Legal' }} />)
    expect(container.querySelector('svg')).not.toBeNull()
    expect(container.querySelector('bdi')).toBeNull()
  })
})
