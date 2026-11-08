// Private vs shared.
//
// The trap this pins: member_count is NOT a sharing signal. Creating a
// workspace auto-enrols the creator, so every workspace reports one member
// whether or not anyone else can see it — reading "1 member" as "shared"
// would label every private workspace shared, which is the exact failure
// that makes such a badge worse than none.

import { afterEach, beforeEach, describe, it, expect } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import i18n from 'i18next'

import arCommon from '../../../../public/locales/ar/common.json'
import { formatNumber } from '@/lib/formatters'
import { WorkspaceAccessBadge } from '../WorkspaceAccessBadge'

describe('<WorkspaceAccessBadge>', () => {
  it('reads Private when nobody else has access', () => {
    render(<WorkspaceAccessBadge sharedWithCount={0} memberCount={1} />)
    expect(screen.getByText('Private')).toBeInTheDocument()
  })

  it('reads Shared with the count once someone else has access', () => {
    const { container } = render(<WorkspaceAccessBadge sharedWithCount={3} memberCount={4} />)
    expect(container.textContent).toContain('Shared')
    expect(container.textContent).toContain('3')
    expect(screen.queryByText('Private')).not.toBeInTheDocument()
  })

  it('is Private for a grant-only workspace with a single member', () => {
    // The creator alone. Trusting member_count here would say "shared".
    render(<WorkspaceAccessBadge sharedWithCount={0} memberCount={1} />)
    expect(screen.getByText('Private')).toBeInTheDocument()
  })

  it('is Shared when access comes from a grant and adds no member row', () => {
    // member_count stays 1 (creator only); the grant is what shares it.
    const { container } = render(<WorkspaceAccessBadge sharedWithCount={1} memberCount={1} />)
    expect(container.textContent).toContain('Shared')
  })

  it('falls back to member_count on responses that predate shared_with_count', () => {
    render(<WorkspaceAccessBadge memberCount={1} />)
    expect(screen.getByText('Private')).toBeInTheDocument()

    const { container } = render(<WorkspaceAccessBadge memberCount={5} />)
    expect(container.textContent).toContain('Shared')
    expect(container.textContent).toContain('4') // 5 members minus the creator
  })

  it('explains itself on hover rather than relying on the icon alone', () => {
    const { container: priv } = render(<WorkspaceAccessBadge sharedWithCount={0} />)
    expect(priv.querySelector('[title]')?.getAttribute('title')).toMatch(/only you/i)

    const { container: shared } = render(<WorkspaceAccessBadge sharedWithCount={1} />)
    expect(shared.querySelector('[title]')?.getAttribute('title')).toMatch(/1 person has/i)
  })

  // protobuf int64 → JSON string. This is the shape the real API sends, so
  // it is the shape most worth testing: `"1" === 1` is false, which is
  // exactly why the meta row next to this badge used to read "1 members".
  it('handles the string counts the API actually returns', () => {
    render(<WorkspaceAccessBadge sharedWithCount={'0'} memberCount={'1'} />)
    expect(screen.getByText('Private')).toBeInTheDocument()

    const { container } = render(<WorkspaceAccessBadge sharedWithCount={'3'} memberCount={'1'} />)
    expect(container.textContent).toContain('Shared')
    expect(container.textContent).toContain('3')
  })

  it('falls back correctly when only a string member_count is present', () => {
    const { container } = render(<WorkspaceAccessBadge memberCount={'5'} />)
    expect(container.textContent).toContain('4')
  })

  it('never renders a negative count', () => {
    const { container } = render(<WorkspaceAccessBadge memberCount={0} />)
    expect(screen.getByText('Private')).toBeInTheDocument()
    expect(container.textContent).not.toContain('-')
  })

  // The count is printed through formatNumber, in the badge and in its tooltip.
  it('groups thousands in the badge and in the title ("1,200 people")', () => {
    const { container } = render(<WorkspaceAccessBadge sharedWithCount={'1200'} memberCount={'1201'} />)
    expect(container.textContent).toContain('1,200')
    expect(container.querySelector('[title]')).toHaveAttribute('title', '1,200 people have been given access to this workspace.')
  })

  it('keeps the singular title for one person', () => {
    const { container } = render(<WorkspaceAccessBadge sharedWithCount={'1'} />)
    expect(container.querySelector('[title]')).toHaveAttribute('title', '1 person has been given access to this workspace.')
  })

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

    it('prints the number through formatNumber in every plural form of the title', () => {
      const title = (n: number) => {
        const { container, unmount } = render(<WorkspaceAccessBadge sharedWithCount={n} />)
        const value = container.querySelector('[title]')?.getAttribute('title')
        unmount()
        return value
      }
      // few (3-10), many (11-99) and other (100+) all carry the number.
      expect(title(3)).toBe(`مُنح ${formatNumber(3)} أشخاص حق الوصول إلى مساحة العمل هذه.`)
      expect(title(12)).toBe(`مُنح ${formatNumber(12)} شخصًا حق الوصول إلى مساحة العمل هذه.`)
      expect(title(1200)).toBe(`مُنح ${formatNumber(1200)} شخص حق الوصول إلى مساحة العمل هذه.`)
      expect(title(1200)).toContain('1,200')
      // one and two have no number.
      expect(title(1)).toBe('مُنح شخص واحد حق الوصول إلى مساحة العمل هذه.')
      expect(title(2)).toBe('مُنح شخصان حق الوصول إلى مساحة العمل هذه.')
    })

    it('prints the number in the badge through formatNumber', () => {
      const { container } = render(<WorkspaceAccessBadge sharedWithCount={1200} />)
      expect(container.querySelector('.tabular-nums')).toHaveTextContent(formatNumber(1200))
    })
  })
})
