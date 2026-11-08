// CleanupBanner — the admin maintenance line above the workspaces (above the Trash table until QA 2026-11-04 #20).
//
// Two things are easy to get wrong and are pinned here: the "+" that says the
// scan stopped at its limit must sit right after the count ("200+ empty
// folders"), not after the sentence's full stop ("…subfolders).+"), and the
// ids the e2e journeys and the page tests drive must survive the redesign.
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { CleanupBanner } from '@/components/workspaces/CleanupBanner'
import i18n from '@/i18n'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'

// A count with a "+" is one LTR unit (lib/bidi isolateCount).
const more = (n: string) => `\u2066${n}+\u2069`

const banner = (over: Partial<Parameters<typeof CleanupBanner>[0]> = {}) => (
  <CleanupBanner count={3} truncated={false} busy={false} onClean={() => {}} {...over} />
)

describe('<CleanupBanner>', () => {
  it('says how many empty folders there are', () => {
    render(banner())
    expect(screen.getByTestId('empty-folder-cleanup')).toHaveTextContent(
      '3 empty folders in your workspaces (no documents or subfolders).',
    )
  })

  it('uses the singular for one folder', () => {
    render(banner({ count: 1 }))
    expect(screen.getByTestId('empty-folder-cleanup')).toHaveTextContent(
      '1 empty folder in your workspaces (no documents or subfolders).',
    )
  })

  it('puts the "+" after the count when the scan was truncated, not after the full stop', () => {
    render(banner({ truncated: true }))
    const text = screen.getByTestId('empty-folder-cleanup').textContent ?? ''
    expect(text).toContain(`${more('3')} empty folders`)
    expect(text).not.toMatch(/\.\s*\+/)
  })

  it('groups a large count', () => {
    render(banner({ count: 1200, truncated: true }))
    expect(screen.getByTestId('empty-folder-cleanup')).toHaveTextContent(`${more('1,200')} empty folders`)
  })

  it('keeps the button id and calls onClean when pressed', async () => {
    const onClean = vi.fn()
    render(banner({ onClean }))

    const button = screen.getByTestId('cleanup-empty-folders')
    expect(button).toHaveTextContent('Clean up')
    expect(button).toBeEnabled()
    await userEvent.setup().click(button)

    expect(onClean).toHaveBeenCalledTimes(1)
  })

  it('disables Clean up and says Cleaning while busy', async () => {
    const onClean = vi.fn()
    render(banner({ busy: true, onClean }))

    const button = screen.getByTestId('cleanup-empty-folders')
    expect(button).toBeDisabled()
    expect(button).toHaveTextContent('Cleaning…')
    // Same container and button ids while busy.
    expect(screen.getByTestId('empty-folder-cleanup')).toBeInTheDocument()
    await userEvent.setup().click(button)
    expect(onClean).not.toHaveBeenCalled()
  })

  it('reads the Arabic plural forms with the "+" after the number', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.changeLanguage('ar')
    try {
      const { rerender } = render(banner({ count: 3, truncated: true }))
      expect(screen.getByTestId('empty-folder-cleanup').textContent).toContain(`${more('3')} مجلدات فارغة`)

      rerender(banner({ count: 11, truncated: false }))
      expect(screen.getByTestId('empty-folder-cleanup').textContent).toContain('11 مجلدًا فارغًا')

      rerender(banner({ count: 200, truncated: true }))
      expect(screen.getByTestId('empty-folder-cleanup').textContent).toContain(`${more('200')} مجلد فارغ`)
      expect(screen.getByTestId('cleanup-empty-folders')).toHaveTextContent(arCommon.trash.clean_up)
    } finally {
      await i18n.changeLanguage('en')
    }
  })

  it.each(AXE_MODES)('has no axe violations (%s)', async (mode) => {
    const { container } = render(inMode(banner({ truncated: true }), mode))
    await expectNoAxeViolations(container)
  })
})
