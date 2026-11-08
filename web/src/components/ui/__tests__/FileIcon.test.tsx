import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import {
  File,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Folder,
  FolderOpen,
  NotebookPen,
  Presentation,
  StickyNote,
} from 'lucide-react'

import {
  FileIcon,
  FileTypeTile,
  fileKindColor,
  fileKindIcon,
  fileKindOf,
  type FileKind,
} from '@/components/ui/FileIcon'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

describe('fileKindOf()', () => {
  it.each<[string | null | undefined, string | null | undefined, FileKind]>([
    ['application/pdf', null, 'pdf'],
    ['image/png', null, 'image'],
    ['video/mp4', null, 'video'],
    ['text/csv', null, 'sheet'],
    [XLSX, null, 'sheet'],
    ['application/vnd.ms-excel', null, 'sheet'],
    ['application/vnd.ms-excel.sheet.macroEnabled.12', null, 'sheet'],
    ['application/vnd.oasis.opendocument.spreadsheet', null, 'sheet'],
    [DOCX, null, 'word'],
    ['application/msword', null, 'word'],
    ['application/vnd.ms-word.document.macroEnabled.12', null, 'word'],
    ['application/vnd.oasis.opendocument.text', null, 'word'],
    [PPTX, null, 'slides'],
    ['application/vnd.ms-powerpoint', null, 'slides'],
    ['application/vnd.ms-powerpoint.presentation.macroEnabled.12', null, 'slides'],
    ['application/vnd.oasis.opendocument.presentation', null, 'slides'],
    ['text/plain', null, 'text'],
    ['text/markdown', null, 'text'],
    ['application/zip', null, 'other'],
    ['text/markdown', 'note', 'note'],
    ['text/markdown', 'wiki', 'wiki'],
    ['application/pdf', 'folder', 'folder'],
    ['', 'folder', 'folder'],
    [null, 'workspace', 'workspace'],
    [null, null, 'other'],
    [undefined, undefined, 'other'],
    ['', '', 'other'],
  ])('mime %j + docType %j -> %s', (mime, docType, kind) => {
    expect(fileKindOf(mime, docType)).toBe(kind)
  })

  it('lets note, wiki, folder and workspace docTypes win over the mime', () => {
    expect(fileKindOf('application/pdf', 'note')).toBe('note')
    expect(fileKindOf('image/png', 'wiki')).toBe('wiki')
    expect(fileKindOf('text/csv', 'workspace')).toBe('workspace')
  })

  it('ignores any other docType and reads the mime', () => {
    expect(fileKindOf('application/pdf', 'contract')).toBe('pdf')
  })

  it('ignores mime case and parameters', () => {
    expect(fileKindOf('IMAGE/PNG')).toBe('image')
    expect(fileKindOf('text/csv; charset=utf-8')).toBe('sheet')
    expect(fileKindOf('Text/Plain; charset=utf-8')).toBe('text')
  })
})

describe('fileKindIcon() and fileKindColor()', () => {
  it.each<[FileKind, unknown, string]>([
    ['folder', Folder, 'var(--foreground)'],
    ['pdf', FileText, 'var(--chart-1)'],
    ['image', FileImage, 'var(--chart-2)'],
    ['text', FileText, 'var(--chart-3)'],
    ['word', FileText, 'var(--chart-3)'],
    ['sheet', FileSpreadsheet, 'var(--foreground)'],
    ['slides', Presentation, 'var(--chart-1)'],
    ['video', FileVideo, 'var(--chart-4)'],
    ['note', StickyNote, 'var(--chart-5)'],
    ['wiki', NotebookPen, 'var(--chart-3)'],
    ['workspace', FolderOpen, 'var(--foreground)'],
    ['other', File, 'var(--muted-foreground)'],
  ])('%s -> its glyph and colour', (kind, icon, color) => {
    expect(fileKindIcon(kind)).toBe(icon)
    expect(fileKindColor(kind)).toBe(color)
  })

  it('maps image to chart-2 and sheet to the spreadsheet glyph', () => {
    expect(fileKindColor('image')).toBe('var(--chart-2)')
    expect(fileKindIcon('sheet')).toBe(FileSpreadsheet)
  })
})

describe('<FileTypeTile>', () => {
  it('defaults to 32px: radius 8, 16px glyph, aria-hidden, test id file-type-tile', () => {
    render(<FileTypeTile mime="application/pdf" />)
    const tile = screen.getByTestId('file-type-tile')
    expect(tile).toHaveAttribute('aria-hidden', 'true')
    expect(tile).toHaveClass('h-8', 'w-8', 'rounded-[8px]', 'inline-flex', 'items-center', 'justify-center', 'shrink-0')
    expect(tile.querySelector('svg')).toHaveClass('h-4', 'w-4')
  })

  it.each<[28 | 32 | 40 | 52, string[], string[]]>([
    [28, ['h-7', 'w-7', 'rounded-[7px]'], ['h-4', 'w-4']],
    [32, ['h-8', 'w-8', 'rounded-[8px]'], ['h-4', 'w-4']],
    [40, ['h-10', 'w-10', 'rounded-[10px]'], ['h-5', 'w-5']],
    [52, ['h-[52px]', 'w-[52px]', 'rounded-[12px]'], ['h-[26px]', 'w-[26px]']],
  ])('size %i: tile classes and glyph classes', (size, tileClasses, glyphClasses) => {
    render(<FileTypeTile size={size} kind="pdf" />)
    const tile = screen.getByTestId('file-type-tile')
    expect(tile).toHaveClass(...tileClasses)
    expect(tile.querySelector('svg')).toHaveClass(...glyphClasses)
  })

  it('size 52 is a 12px radius (rounded-[12px], not rounded-xl, which is 14px here), a 26px glyph and aria-hidden', () => {
    render(<FileTypeTile size={52} kind="pdf" />)
    const tile = screen.getByTestId('file-type-tile')
    expect(tile).toHaveClass('rounded-[12px]')
    expect(tile).not.toHaveClass('rounded-xl')
    expect(tile.querySelector('svg')).toHaveClass('h-[26px]', 'w-[26px]')
    expect(tile).toHaveAttribute('aria-hidden', 'true')
  })

  it('tints with the kind colour: 12% background mix and the colour as text colour', () => {
    render(<FileTypeTile kind="image" />)
    const tile = screen.getByTestId('file-type-tile')
    expect(tile.style.color).toBe('var(--chart-2)')
    expect(tile.style.backgroundColor).toBe('color-mix(in oklab, var(--chart-2) 12%, transparent)')
  })

  it('resolves the kind from mime and docType when kind is not given; kind wins when it is', () => {
    const { rerender } = render(<FileTypeTile mime={PPTX} />)
    expect(screen.getByTestId('file-type-tile').style.color).toBe('var(--chart-1)')
    rerender(<FileTypeTile mime="image/png" docType="note" />)
    expect(screen.getByTestId('file-type-tile').style.color).toBe('var(--chart-5)')
    rerender(<FileTypeTile mime="image/png" kind="folder" />)
    expect(screen.getByTestId('file-type-tile').style.color).toBe('var(--foreground)')
    rerender(<FileTypeTile />)
    expect(screen.getByTestId('file-type-tile').style.color).toBe('var(--muted-foreground)')
  })

  it('merges a caller className and accepts its own test id', () => {
    render(<FileTypeTile kind="pdf" className="me-2" data-testid="row-tile" />)
    const tile = screen.getByTestId('row-tile')
    expect(tile).toHaveClass('me-2', 'rounded-[8px]')
    expect(screen.queryByTestId('file-type-tile')).not.toBeInTheDocument()
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(
      inMode(
        <div>
          <ul>
            <li>
              <FileTypeTile kind="pdf" size={40} /> Contract.pdf
            </li>
            <li>
              <FileTypeTile kind="folder" size={28} /> Archive
            </li>
            <li>
              <FileTypeTile mime="image/png" size={52} /> Scan.png
            </li>
          </ul>
        </div>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})

describe('<FileIcon>', () => {
  it('keeps its API: a 20px icon in the kind colour class, not a hard-coded palette colour', () => {
    const { container } = render(<FileIcon mime="application/pdf" />)
    const svg = container.querySelector('svg')
    expect(svg).toHaveClass('h-5', 'w-5', 'text-chart-1')
    expect(svg).not.toHaveClass('text-red-500')
  })

  it('lets a caller colour class win through cn', () => {
    const { container } = render(<FileIcon mime="application/pdf" className="text-white" />)
    const svg = container.querySelector('svg')
    expect(svg).toHaveClass('text-white')
    expect(svg).not.toHaveClass('text-chart-1')
  })

  it('lets a caller size class win over the default size', () => {
    const { container } = render(<FileIcon mime="application/pdf" className="h-12 w-12" />)
    const svg = container.querySelector('svg')
    expect(svg).toHaveClass('h-12', 'w-12')
    expect(svg).not.toHaveClass('h-5')
    expect(svg).not.toHaveClass('w-5')
  })

  it.each<[string | null | undefined, string | null | undefined, string]>([
    ['application/pdf', null, 'text-chart-1'],
    [PPTX, null, 'text-chart-1'],
    ['image/png', null, 'text-chart-2'],
    ['text/plain', null, 'text-chart-3'],
    [DOCX, null, 'text-chart-3'],
    ['text/markdown', 'wiki', 'text-chart-3'],
    ['video/mp4', null, 'text-chart-4'],
    ['text/markdown', 'note', 'text-chart-5'],
    [XLSX, null, 'text-foreground'],
    ['', 'folder', 'text-foreground'],
    [null, 'workspace', 'text-foreground'],
    [null, null, 'text-muted-foreground'],
    [undefined, undefined, 'text-muted-foreground'],
  ])('mime %j + docType %j draws in %s', (mime, docType, colorClass) => {
    const { container } = render(<FileIcon mime={mime} docType={docType} />)
    expect(container.querySelector('svg')).toHaveClass(colorClass)
  })

  it('does not crash on a null mime (a document whose first upload has not completed)', () => {
    expect(() => render(<FileIcon mime={null} />)).not.toThrow()
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(
      inMode(
        <div>
          <p>
            <FileIcon mime="application/pdf" /> Contract.pdf
          </p>
          <p>
            <FileIcon docType="folder" /> Archive
          </p>
          <p>
            <FileIcon /> Unknown
          </p>
        </div>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
