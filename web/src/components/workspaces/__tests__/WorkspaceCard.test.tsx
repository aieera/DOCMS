import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { WorkspaceCard } from '@/components/workspaces/WorkspaceCard'
import type { KebabItem } from '@/components/ui/KebabMenu'
import { isolate } from '@/lib/bidi'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import type { Workspace } from '@/types/api'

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

// The gateway sends proto int64 counts as JSON strings, so the fixtures do too.
const ws = (over: Record<string, unknown> = {}): Workspace =>
  ({
    id: 'w1',
    name: 'Contracts',
    description: 'Signed agreements',
    document_count: '12',
    member_count: '3',
    shared_with_count: '2',
    created_at: '2026-03-04T10:00:00Z',
    ...over,
  }) as unknown as Workspace

const OPEN: KebabItem[] = [
  { id: 'open', label: 'Open workspace', to: '/workspaces/$workspaceId', params: { workspaceId: 'w1' } },
]

const renderCard = (over: Record<string, unknown> = {}, menu: KebabItem[] = OPEN, pct = 42) => {
  const onUpload = vi.fn()
  const utils = render(<WorkspaceCard ws={ws(over)} pct={pct} menu={menu} onUpload={onUpload} />)
  return { onUpload, ...utils }
}

describe('<WorkspaceCard>', () => {
  it('title is the link to /workspaces/$workspaceId; no description shows the italic "No description"', () => {
    renderCard({ description: undefined })
    const link = screen.getByRole('link', { name: 'Contracts' })
    expect(link).toHaveAttribute('href', '/workspaces/w1')
    // The title link is the card's stretched target.
    expect(link).toHaveClass('after:absolute', 'after:inset-0')
    expect(link.closest('h2')).not.toBeNull()
    expect(screen.getByTestId('workspace-card-w1')).toHaveClass('relative')
    expect(screen.getByText('No description')).toHaveClass('italic')
  })

  it('the title link has no title attribute: the cover would pop it anywhere on the card and it repeats the name', () => {
    renderCard()
    expect(screen.getByRole('link', { name: 'Contracts' })).not.toHaveAttribute('title')
  })

  // QA #18: the inline title link was its text tall (about 19px), a target under 24px. It is a block
  // that fills the title's 24px line (and cuts a long name there itself).
  it('the title link fills the title\'s 24px line, and truncates a long name itself', () => {
    renderCard()
    const link = screen.getByRole('link', { name: 'Contracts' })
    expect(link).toHaveClass('block', 'truncate')
    expect(link.closest('h2')).toHaveClass('leading-6')
  })

  it('the usage bar ignores the pointer, or it would paint over the cover and leave a dead strip', () => {
    const { container } = renderCard()
    expect(container.querySelector('[role="progressbar"]')).toHaveClass('pointer-events-none')
  })

  it('the title link comes before the kebab in the DOM and in Tab order; the kebab stays at the top corner', async () => {
    renderCard()
    const link = screen.getByRole('link', { name: 'Contracts' })
    const kebab = screen.getByRole('button', { name: 'More actions for ' + isolate('Contracts') })
    expect(link.compareDocumentPosition(kebab) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // Positioned over the card's top end corner, above the cover.
    expect(kebab).toHaveClass('absolute', 'end-3', 'z-[1]')

    await userEvent.tab()
    expect(link).toHaveFocus()
    await userEvent.tab()
    expect(kebab).toHaveFocus()
  })

  it('makes room for the kebab beside the access badge, and none without a menu', () => {
    const { unmount } = renderCard()
    expect(screen.getByText(/^Shared/)).toHaveClass('me-7')
    unmount()
    renderCard({}, [])
    expect(screen.getByText(/^Shared/)).not.toHaveClass('me-7')
  })

  it('shows the description when there is one, and not the placeholder', () => {
    renderCard()
    expect(screen.getByText('Signed agreements')).toBeInTheDocument()
    expect(screen.queryByText('No description')).not.toBeInTheDocument()
  })

  it('treats a blank description as none', () => {
    renderCard({ description: '   ' })
    expect(screen.getByText('No description')).toBeInTheDocument()
  })

  it('shows the access badge, "12 documents", an aria-hidden Progress and "42% of library" with the % inside <bdi>', () => {
    const { container } = renderCard()
    // shared_with_count "2" (a string) makes the badge the shared one.
    expect(screen.getByText(/^Shared/)).toBeInTheDocument()
    expect(screen.getByText('12 documents')).toBeInTheDocument()

    const bar = container.querySelector('[role="progressbar"]')
    expect(bar).toHaveAttribute('aria-hidden', 'true')
    expect(bar).toHaveAttribute('aria-valuenow', '42')

    const pct = screen.getByText('42%')
    expect(pct.tagName).toBe('BDI')
    expect(pct.parentElement).toHaveTextContent('42% of library')
  })

  it('uses the singular for one document and counts members and the creation date in the footer', () => {
    renderCard({ document_count: '1', member_count: '1', shared_with_count: '0' })
    expect(screen.getByText('1 document')).toBeInTheDocument()
    expect(screen.getByText('Private')).toBeInTheDocument()
    expect(screen.getByText('1 member')).toBeInTheDocument()
    const created = screen.getByText(/^Created/)
    expect(created.querySelector('bdi')).toHaveTextContent(/2026/)
  })

  it('an empty workspace shows the dashed "No documents yet" row; its ghost Upload is named "Upload to Contracts" and calls onUpload', async () => {
    const { onUpload, container } = renderCard({ document_count: '0' })
    const row = screen.getByText('No documents yet').parentElement as HTMLElement
    expect(row).toHaveClass('border-dashed')
    expect(container.querySelector('[role="progressbar"]')).toBeNull()
    expect(screen.queryByText(/of library/)).not.toBeInTheDocument()

    const upload = within(row).getByRole('button', { name: 'Upload to ' + isolate('Contracts') })
    expect(upload).toHaveTextContent('Upload')
    // Above the title link's cover, or the card would swallow the click.
    expect(upload).toHaveClass('relative', 'z-[1]')
    await userEvent.click(upload)
    expect(onUpload).toHaveBeenCalledTimes(1)
  })

  it('a workspace with documents has no Upload button', () => {
    renderCard()
    expect(screen.queryByRole('button', { name: /^Upload to/ })).not.toBeInTheDocument()
    expect(screen.queryByText('No documents yet')).not.toBeInTheDocument()
  })

  it('the kebab is named "More actions for Contracts" and is absent when menu is []', async () => {
    const { unmount } = renderCard()
    const kebab = screen.getByRole('button', { name: 'More actions for ' + isolate('Contracts') })
    expect(kebab).toHaveClass('z-[1]')
    await userEvent.click(kebab)
    const item = await screen.findByRole('menuitem', { name: 'Open workspace' })
    expect(item).toHaveAttribute('href', '/workspaces/w1')
    unmount()

    renderCard({}, [])
    expect(screen.queryByRole('button', { name: /More actions/ })).not.toBeInTheDocument()
  })

  it('a mixed-script name `Q4 合同 עברית <b>x</b>` renders as text under dir="auto" with no <b> element', () => {
    const name = 'Q4 合同 עברית <b>x</b>'
    const { container } = renderCard({ name, description: 'עברית <i>y</i> 合同' })
    const link = screen.getByRole('link', { name })
    expect(link.closest('[dir="auto"]')).not.toBeNull()
    expect(link).toHaveTextContent(name)
    expect(screen.getByText('עברית <i>y</i> 合同').closest('[dir="auto"]')).not.toBeNull()
    expect(container.querySelector('b')).toBeNull()
    expect(container.querySelector('i')).toBeNull()
  })

  it('missing counts read as zero instead of NaN', () => {
    const { container } = renderCard({ document_count: undefined, member_count: undefined, shared_with_count: undefined })
    expect(screen.getByText('No documents yet')).toBeInTheDocument()
    expect(container).not.toHaveTextContent('NaN')
  })

  it.each(AXE_MODES)('has no axe violations (%s)', async (mode) => {
    const { container } = render(
      inMode(
        <div>
          <WorkspaceCard ws={ws()} pct={42} menu={OPEN} onUpload={() => {}} />
          <WorkspaceCard ws={ws({ id: 'w2', name: 'Empty one', document_count: '0' })} pct={0} menu={OPEN} onUpload={() => {}} />
        </div>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
