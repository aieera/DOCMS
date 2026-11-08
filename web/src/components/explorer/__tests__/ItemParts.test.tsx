import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { toFileItem, toFolderItem } from '@/components/explorer/explorerItem'

import { ItemTypeTile, SuggestionFlag, WormFlag } from '../ItemParts'
import { makeDoc, makeFolder } from './harness'

// BB-305 is off in the catalogue; a test turns it on. `can` and `Capable` are replaced together:
// `Capable` calls the module's own `can`, which a spy on the export alone does not reach.
const capability = vi.hoisted(() => ({ rowSuggestionFlag: false }))
vi.mock('@/lib/capabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/capabilities')>()
  const can = (cap: Parameters<typeof actual.can>[0]) => (cap === 'files.rowSuggestionFlag' ? capability.rowSuggestionFlag : actual.can(cap))
  return {
    ...actual,
    can,
    Capable: (p: { cap: Parameters<typeof actual.can>[0]; children: ReactNode; fallback?: ReactNode }) =>
      can(p.cap) ? p.children : (p.fallback ?? null),
  }
})

afterEach(() => {
  capability.rowSuggestionFlag = false
})

describe('SuggestionFlag', () => {
  const pending = (count: unknown) => toFileItem(makeDoc({ id: 'p', pending_tag_suggestion_count: count as number }))

  it('is drawn for a file with a pending suggestion where the capability is on: a sparkle, and the words for a screen reader', () => {
    capability.rowSuggestionFlag = true
    const { container } = render(<SuggestionFlag item={pending(2)} />)
    expect(screen.getByText('AI tag suggestion waiting')).toHaveClass('sr-only')
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('reads the count as a number: it arrives as a string on the wire', () => {
    capability.rowSuggestionFlag = true
    render(<SuggestionFlag item={pending('3')} />)
    expect(screen.getByText('AI tag suggestion waiting')).toBeInTheDocument()
  })

  it('is not drawn while the capability is off, whatever the count', () => {
    const { container } = render(<SuggestionFlag item={pending(2)} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('is not drawn for a count of 0, a missing count, a count that is not a number, or a folder', () => {
    capability.rowSuggestionFlag = true
    for (const item of [pending(0), pending(undefined), pending('many'), toFolderItem(makeFolder({ id: 'f' }))]) {
      const { container, unmount } = render(<SuggestionFlag item={item} />)
      expect(container).toBeEmptyDOMElement()
      unmount()
    }
  })
})

describe('ItemTypeTile', () => {
  it('is the folder glyph for a folder and the kind of the file for a file, at the size asked for', () => {
    const { rerender } = render(<ItemTypeTile item={toFolderItem(makeFolder({ id: 'f' }))} size={52} />)
    expect(screen.getByTestId('file-type-tile')).toHaveClass('h-[52px]', 'w-[52px]')
    // (The element is reused by the next render, so what it looks like is read now.)
    const folder = { glyph: screen.getByTestId('file-type-tile').innerHTML, style: screen.getByTestId('file-type-tile').getAttribute('style') }

    rerender(<ItemTypeTile item={toFileItem(makeDoc({ id: 'd', mime_type: 'image/png' }))} size={28} />)
    const image = screen.getByTestId('file-type-tile')
    expect(image).toHaveClass('h-7', 'w-7')
    // A folder and an image are different kinds: different glyph, different colour.
    expect(image.innerHTML).not.toBe(folder.glyph)
    expect(image.getAttribute('style')).not.toBe(folder.style)
  })

  it('takes the kind from the mime type', () => {
    const { rerender } = render(<ItemTypeTile item={toFileItem(makeDoc({ id: 'a', mime_type: 'application/pdf' }))} size={40} />)
    const pdf = screen.getByTestId('file-type-tile').getAttribute('style')
    rerender(<ItemTypeTile item={toFileItem(makeDoc({ id: 'b', mime_type: 'image/png' }))} size={40} />)
    expect(screen.getByTestId('file-type-tile').getAttribute('style')).not.toBe(pdf)
  })

  it('lets the document type win over the mime type: a note stays a note whatever its mime type says', () => {
    const style = () => screen.getByTestId('file-type-tile').getAttribute('style')
    const glyph = () => screen.getByTestId('file-type-tile').innerHTML
    const { rerender } = render(<ItemTypeTile item={toFileItem(makeDoc({ id: 'n', mime_type: 'application/pdf', doc_type: 'note' }))} size={40} />)
    const note = { style: style(), glyph: glyph() }
    rerender(<ItemTypeTile item={toFileItem(makeDoc({ id: 'p', mime_type: 'application/pdf' }))} size={40} />)
    const pdf = { style: style(), glyph: glyph() }
    expect(note.style).not.toBe(pdf.style)
    expect(note.glyph).not.toBe(pdf.glyph)
    // The same note with another mime type is the same tile.
    rerender(<ItemTypeTile item={toFileItem(makeDoc({ id: 'n2', mime_type: 'image/png', doc_type: 'note' }))} size={40} />)
    expect({ style: style(), glyph: glyph() }).toEqual(note)
  })
})

describe('WormFlag', () => {
  it('marks a locked file, with the day for the eye and for a screen reader', () => {
    const { container } = render(<WormFlag item={toFileItem(makeDoc({ id: 'l', worm_retain_until: '2099-03-01T00:00:00Z' }))} />)
    expect(screen.getByText('WORM-locked until Mar 1, 2099')).toHaveClass('sr-only')
    expect(container.querySelector('[title="WORM-locked until Mar 1, 2099"]')).not.toBeNull()
  })

  it('draws nothing for a file with no lock, an expired one, or a folder', () => {
    for (const item of [
      toFileItem(makeDoc({ id: 'a' })),
      toFileItem(makeDoc({ id: 'b', worm_retain_until: '2020-01-01T00:00:00Z' })),
      toFolderItem(makeFolder({ id: 'f' })),
    ]) {
      const { container, unmount } = render(<WormFlag item={item} />)
      expect(container).toBeEmptyDOMElement()
      unmount()
    }
  })
})
