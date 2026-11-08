import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import i18n from 'i18next'

import type { Citation } from '@/api/doc-qa'
import { fileKindColor } from '@/components/ui/FileIcon'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'
import { CitationChips } from '../CitationChips'
import { citedCitations, groupSources, type SourceGroup } from '../citations'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ children, to, params, ...rest }:
    { children: React.ReactNode; to: string; params: Record<string, string> } & Record<string, unknown>) =>
    <a href={to.replace('$workspaceId', params.workspaceId).replace('$documentId', params.documentId)} {...rest}>{children}</a>,
}))

afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('en') })
})

const cite = (marker: number, extra: Partial<Citation> = {}): Citation => ({
  chunk_index: 0, text: '', similarity_score: 0.8, document_id: 'doc-1', document_title: 'Vendor.pdf',
  version_id: 'v-1', marker, workspace_id: 'ws-1', ...extra,
})

const source = (extra: Partial<SourceGroup> = {}): SourceGroup => ({
  id: 'doc-1', title: 'Vendor.pdf', markers: [1], pages: [], workspaceId: 'ws-1', ...extra,
})

const chipId = (i: number) => `chip-${i}`

function renderChips(sources: SourceGroup[], highlighted: number | null = null) {
  return render(<CitationChips sources={sources} chipId={chipId} highlighted={highlighted} />)
}

const chip = (i: number) => document.getElementById(chipId(i)) as HTMLElement

describe('CitationChips — what a chip says', () => {
  it('gives two citations of one document one chip with its pages in order, linked to the document', () => {
    renderChips(groupSources([cite(1, { page: 5 }), cite(1, { page: 2 })], 'Untitled document'))
    expect(within(screen.getByRole('list', { name: 'Sources' })).getAllByRole('listitem')).toHaveLength(1)
    const link = screen.getByRole('link', { name: /Vendor\.pdf/ })
    expect(link).toHaveAttribute('href', '/workspaces/ws-1/documents/doc-1')
    expect(link).toHaveTextContent('[1] Vendor.pdf pp. 2, 5')
  })

  it('lists every marker that cites the document (QA #2)', () => {
    renderChips(groupSources([cite(2, { page: 9 }), cite(1, { page: 3 })], 'Untitled document'))
    expect(screen.getByRole('link')).toHaveTextContent('[1, 2] Vendor.pdf pp. 3, 9')
  })

  it('says p. for a single page, as the citation journey expects', () => {
    renderChips([source({ pages: [3] })])
    const link = screen.getByRole('link')
    expect(link).toHaveTextContent(/p\. ?3/)
    expect(link).not.toHaveTextContent('pp.')
  })

  it('collapses a run of three pages or more into a range', () => {
    renderChips([source({ pages: [1, 3, 4, 5, 9] })])
    expect(screen.getByRole('link')).toHaveTextContent('pp. 1, 3–5, 9')
  })

  it('sets the marker apart as an LTR bdi, and the title as a bdi of its own', () => {
    renderChips([source({ markers: [1, 2], title: 'عقد الإيجار.pdf' })])
    const marker = screen.getByText('[1, 2]')
    expect(marker.tagName).toBe('BDI')
    expect(marker).toHaveAttribute('dir', 'ltr')
    expect(screen.getByText('عقد الإيجار.pdf').tagName).toBe('BDI')
  })

  it.each([
    ['slash', 'Article 5 / Section 5.2', 'Section 5.2'],
    ['angle bracket', 'Part II > Article 5 > Section 5.2', 'Section 5.2'],
    ['no separator', 'Article 5', 'Article 5'],
  ])('falls back to the last section with no page (%s)', (_, sectionPath, shown) => {
    renderChips([source({ sectionPath })])
    expect(screen.getByRole('link')).toHaveTextContent(`[1] Vendor.pdf ${shown}`)
  })

  it('prefers the pages over the section', () => {
    renderChips([source({ pages: [7], sectionPath: 'Article 5' })])
    expect(screen.getByRole('link')).toHaveTextContent('p. 7')
    expect(screen.getByRole('link')).not.toHaveTextContent('Article 5')
  })

  it('has no reference at all without a page or a section', () => {
    renderChips([source()])
    expect(screen.getByRole('link').textContent?.trim()).toBe('[1] Vendor.pdf')
  })

  it('reads "Untitled document" for an empty title', () => {
    renderChips(groupSources([cite(1, { document_title: '' })], i18n.t('ask.untitled')))
    expect(screen.getByRole('link')).toHaveTextContent('Untitled document')
  })

  it('colours the glyph by the file type in the title', () => {
    renderChips([source(), source({ id: 'doc-2', title: 'Register.xlsx' })])
    const glyph = (i: number) => chip(i).querySelector('svg') as SVGElement
    expect(glyph(0).style.color).toBe(fileKindColor('pdf'))
    expect(glyph(1).style.color).toBe(fileKindColor('sheet'))
  })
})

describe('CitationChips — link or plain chip', () => {
  it('names the link target in its tooltip, the title isolated', () => {
    renderChips([source()])
    expect(screen.getByRole('link')).toHaveAttribute('title', 'Open ⁨Vendor.pdf⁩')
  })

  it('leaves a chip without a workspace a span that takes focus but is no link', () => {
    renderChips(groupSources([cite(4, { document_title: 'cover.pdf', workspace_id: null })], 'Untitled document'))
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    const plain = chip(0)
    expect(plain.tagName).toBe('SPAN')
    expect(plain).toHaveAttribute('tabindex', '-1')
    expect(plain).toHaveAttribute('title', 'cover.pdf')
    expect(plain).toHaveTextContent('[4] cover.pdf')
  })
})

// AssistantMessage finds a chip through `chipId` and focuses it when its [n] is clicked (QA #2).
describe('CitationChips — the [n] channel', () => {
  const both = [source(), source({ id: 'doc-2', title: 'cover.pdf', markers: [2], workspaceId: null })]

  it('gives each chip the id chipId returns for its position, focusable by script', () => {
    renderChips(both)
    expect(screen.getByRole('link')).toBe(chip(0))
    expect(chip(1).tagName).toBe('SPAN')
    act(() => chip(0).focus())
    expect(chip(0)).toHaveFocus()
    act(() => chip(1).focus())
    expect(chip(1)).toHaveFocus()
  })

  it('marks only the highlighted chip, and none with no highlight', () => {
    const { rerender } = renderChips(both, 1)
    expect(chip(1)).toHaveAttribute('data-highlighted', 'true')
    expect(chip(0)).not.toHaveAttribute('data-highlighted')
    rerender(<CitationChips sources={both} chipId={chipId} highlighted={0} />)
    expect(chip(0)).toHaveAttribute('data-highlighted', 'true')
    expect(chip(1)).not.toHaveAttribute('data-highlighted')
    rerender(<CitationChips sources={both} chipId={chipId} highlighted={null} />)
    expect(chip(0)).not.toHaveAttribute('data-highlighted')
    expect(chip(1)).not.toHaveAttribute('data-highlighted')
  })
})

describe('CitationChips — only what the answer cites (QA #2)', () => {
  const citations = [
    cite(1, { document_id: 'a', document_title: 'Midnight Library.pdf', page: 3 }),
    cite(2, { document_id: 'a', document_title: 'Midnight Library.pdf', page: 9 }),
    cite(3, { document_id: 'b', document_title: 'qa-image.png' }),
    cite(4, { document_id: 'c', document_title: 'cover.pdf', workspace_id: null }),
  ]

  it('shows no chip for a source the text does not cite', () => {
    renderChips(groupSources(citedCitations(citations, 'Midnight Library [1][2] and cover.pdf [4].'), 'Untitled document'))
    const chips = within(screen.getByRole('list', { name: 'Sources' })).getAllByRole('listitem')
    expect(chips).toHaveLength(2)
    expect(chips[0]).toHaveTextContent('[1, 2] Midnight Library.pdf pp. 3, 9')
    expect(chips[1]).toHaveTextContent('[4] cover.pdf')
    expect(screen.queryByText('qa-image.png')).not.toBeInTheDocument()
  })

  it('renders no list at all when the answer cites nothing', () => {
    renderChips(groupSources(citedCitations(citations, 'You have 3 PDFs.'), 'Untitled document'))
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
    expect(screen.queryByText('Sources')).not.toBeInTheDocument()
  })
})

describe('CitationChips — Arabic', () => {
  it('names the list and writes the page reference in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    renderChips([source({ pages: [2, 5] }), source({ id: 'doc-2', title: 'cover.pdf', pages: [3] })])
    expect(screen.getByRole('list', { name: 'المصادر' })).toBeInTheDocument()
    expect(chip(0)).toHaveTextContent('صص. 2، 5')
    expect(chip(1)).toHaveTextContent('ص. 3')
    expect(chip(0)).toHaveAttribute('title', 'فتح ⁨Vendor.pdf⁩')
  })
})

describe('CitationChips — axe', () => {
  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(inMode(
      <CitationChips
        sources={[source({ pages: [3] }), source({ id: 'doc-2', title: 'cover.pdf', markers: [2, 3], workspaceId: null, sectionPath: 'Article 5' })]}
        chipId={chipId}
        highlighted={0}
      />,
      mode,
    ))
    await expectNoAxeViolations(container)
  })
})
