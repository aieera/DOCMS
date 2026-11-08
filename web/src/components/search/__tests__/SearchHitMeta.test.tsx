// SearchHitMeta - the line under a search hit that tells two same-named documents apart (QA #13):
// where it lives (workspace › folder) and when it was last modified.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import i18n from 'i18next'

import arCommon from '../../../../public/locales/ar/common.json'
import { formatDate, formatDateTime } from '@/lib/formatters'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { SearchHitMeta } from '../SearchHitMeta'

const UPDATED = '2026-10-20T09:30:00Z'

describe('<SearchHitMeta>', () => {
  it('shows the workspace, the folder and the modified date', () => {
    render(<SearchHitMeta location={{ workspaceName: 'Contracts', folderName: 'Vendor A' }} updatedAt={UPDATED} />)
    const line = screen.getByTestId('search-hit-meta')
    expect(line).toHaveTextContent('Contracts')
    expect(line).toHaveTextContent('Vendor A')
    expect(line).toHaveTextContent(`Modified ${formatDate(UPDATED)}`)
    // The full date and time is one hover away.
    expect(screen.getByText(`Modified ${formatDate(UPDATED)}`)).toHaveAttribute('title', formatDateTime(UPDATED))
  })

  it('falls back to the workspace alone when the folder cannot be named', () => {
    render(<SearchHitMeta location={{ workspaceName: 'Contracts' }} updatedAt={UPDATED} />)
    expect(screen.getByTestId('search-hit-meta')).toHaveTextContent('Contracts')
    expect(screen.getByTestId('search-hit-meta').textContent).not.toContain('›')
  })

  it('shows only the date while neither name has resolved', () => {
    render(<SearchHitMeta location={{}} updatedAt={UPDATED} />)
    const line = screen.getByTestId('search-hit-meta')
    expect(line).toHaveTextContent(`Modified ${formatDate(UPDATED)}`)
    expect(line.textContent).not.toContain('·')
  })

  it('uses the creation time when the index has no modified time', () => {
    render(<SearchHitMeta location={{ workspaceName: 'Contracts' }} createdAt={UPDATED} />)
    expect(screen.getByTestId('search-hit-meta')).toHaveTextContent(`Modified ${formatDate(UPDATED)}`)
  })

  // The index can hand back Go's zero time (0001-01-01) for a field it never filled.
  it.each([undefined, '', '0001-01-01T00:00:00Z'])('ignores an unusable timestamp (%s)', (bad) => {
    render(<SearchHitMeta location={{ workspaceName: 'Contracts' }} updatedAt={bad} createdAt={bad} />)
    expect(screen.getByTestId('search-hit-meta')).toHaveTextContent('Contracts')
    expect(screen.getByTestId('search-hit-meta').textContent).not.toContain('Modified')
  })

  it('draws nothing when it has nothing to say', () => {
    const { container } = render(<SearchHitMeta location={{}} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('isolates the user-typed names, so an Arabic folder cannot reorder the line', () => {
    render(<SearchHitMeta location={{ workspaceName: 'عقود', folderName: 'Vendor A' }} updatedAt={UPDATED} />)
    const bdi = screen.getByTestId('search-hit-meta').querySelector('bdi')
    expect(bdi).not.toBeNull()
    expect(bdi).toHaveTextContent('عقود')
    expect(bdi).toHaveTextContent('Vendor A')
  })

  describe('in Arabic', () => {
    beforeAll(async () => {
      i18n.addResourceBundle('ar', 'common', arCommon, true, true)
      await act(async () => {
        await i18n.changeLanguage('ar')
      })
    })
    afterAll(async () => {
      await act(async () => {
        await i18n.changeLanguage('en')
      })
    })

    it('reads "Modified" from the catalogue', () => {
      render(<SearchHitMeta location={{ workspaceName: 'عقود' }} updatedAt={UPDATED} />)
      expect(screen.getByTestId('search-hit-meta')).toHaveTextContent(
        arCommon.search_hit.modified.replace('{{date}}', formatDate(UPDATED)),
      )
    })
  })

  it.each(AXE_MODES)('has no axe violations (%s)', async (mode) => {
    const { container } = render(
      inMode(<SearchHitMeta location={{ workspaceName: 'Contracts', folderName: 'Vendor A' }} updatedAt={UPDATED} />, mode),
    )
    await expectNoAxeViolations(container)
  })
})
