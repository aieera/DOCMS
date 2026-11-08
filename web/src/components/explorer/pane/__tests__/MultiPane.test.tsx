import { screen, within } from '@testing-library/react'
import i18n from 'i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { isolate } from '@/lib/bidi'
import { toFileItem, toFolderItem, type ExplorerItem } from '@/components/explorer/explorerItem'
import { formatFileSize as formatBytes } from '@/lib/formatters'

import { axeInModes, makeDoc, makeFolder, renderWithExplorer, type DeepPartial } from '../../__tests__/harness'
import type { ExplorerContextValue } from '../../ExplorerProvider'
import { MultiPane } from '../MultiPane'

// The multi-selection pane reads `actions` and `selection` from the explorer context. The BB-303
// capability (folder sizes in a selection) is off in the catalogue; a test turns it on. `can` and
// `Capable` are replaced together, as the other explorer tests do.
const capability = vi.hoisted(() => ({ folderSize: false }))
vi.mock('@/lib/capabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/capabilities')>()
  const can = (cap: Parameters<typeof actual.can>[0]) => (cap === 'files.folderSize' ? capability.folderSize : actual.can(cap))
  return {
    ...actual,
    can,
    Capable: (p: { cap: Parameters<typeof actual.can>[0]; children: React.ReactNode; fallback?: React.ReactNode }) =>
      can(p.cap) ? p.children : (p.fallback ?? null),
  }
})

afterEach(() => {
  capability.folderSize = false
})

/** A size as the DOM reads it for a matcher: the formatter glues its number to the unit with a no-break space. */
const formatFileSize = (bytes: number) => formatBytes(bytes).replace(/\u00A0/g, ' ')

/** A file as the wire sends it: its size is a JSON string. */
const file = (id: string, size: string, over: Parameters<typeof makeDoc>[0] = {}) =>
  toFileItem(makeDoc({ id, total_size_bytes: size as unknown as number, ...over }))

const A = file('a', '1024')
const B = file('b', '2048')
const FOLDER = toFolderItem(makeFolder({ id: 'f1', name: 'Drafts' }))

const renderPane = (items: ExplorerItem[], value: DeepPartial<ExplorerContextValue> = {}, opts: Parameters<typeof renderWithExplorer>[1] = {}) =>
  renderWithExplorer(<MultiPane items={items} />, { value, ...opts })

describe('MultiPane', () => {
  describe('the title and the size', () => {
    it('counts the items and sums the wire-string sizes of two files ("1024" + "2048" is 3 KB)', async () => {
      await renderPane([A, B])
      expect(screen.getByRole('heading', { level: 2, name: '2 items selected' })).toBeInTheDocument()
      expect(screen.getByText(`${formatFileSize(3072)} in total`)).toBeInTheDocument()
      expect(formatBytes(3072)).toContain('3.0')
    })

    it('draws the count on the top sheet of the preview, hidden from assistive technology', async () => {
      await renderPane([A, B])
      const preview = screen.getByText('2', { selector: 'span' }).closest('[aria-hidden="true"]')
      expect(preview).not.toBeNull()
    })

    it('sums sizes that arrive as strings by value, not by joining them ("1" x 12 and "1024" x 3)', async () => {
      // (MultiPane has no wire-count path: it counts `items.length`. Only the sizes are int64 strings.)
      const items = Array.from({ length: 15 }, (_, i) => file(`d${i}`, i < 12 ? '1' : '1024'))
      await renderPane(items)
      expect(screen.getByRole('heading', { level: 2, name: '15 items selected' })).toBeInTheDocument()
      expect(screen.getByText(`${formatFileSize(12 + 3 * 1024)} in total`)).toBeInTheDocument()
    })

    it('names the files alone when a folder is selected, since a folder has no size yet ("1 KB in 1 file")', async () => {
      await renderPane([file('a', '1024'), FOLDER])
      expect(screen.getByRole('heading', { level: 2, name: '2 items selected' })).toBeInTheDocument()
      expect(screen.getByText(`${formatFileSize(1024)} in 1 file`)).toBeInTheDocument()
      expect(screen.queryByText(/in total/)).not.toBeInTheDocument()
    })

    it('says "in 2 files" for two files beside a folder', async () => {
      await renderPane([A, B, FOLDER])
      expect(screen.getByText(`${formatFileSize(3072)} in 2 files`)).toBeInTheDocument()
    })

    it('has no size line for folders alone', async () => {
      const other = toFolderItem(makeFolder({ id: 'f2', name: 'Final' }))
      await renderPane([FOLDER, other])
      expect(screen.getByRole('heading', { level: 2, name: '2 items selected' })).toBeInTheDocument()
      expect(screen.queryByText(/in total|in \d+ file/)).not.toBeInTheDocument()
    })

    it('adds the folders\' sizes to the total once BB-303 is on', async () => {
      capability.folderSize = true
      const sized = toFolderItem(makeFolder({ id: 'f2', name: 'Final', total_size_bytes: '4096' }))
      await renderPane([A, B, sized])
      expect(screen.getByText(`${formatFileSize(3072 + 4096)} in total`)).toBeInTheDocument()
      expect(screen.queryByText(/in \d+ files?$/)).not.toBeInTheDocument()
    })

    it('still says "in 2 files" while BB-303 is off, though the folder carries a size', async () => {
      const sized = toFolderItem(makeFolder({ id: 'f2', name: 'Final', total_size_bytes: '4096' }))
      await renderPane([A, B, sized])
      expect(screen.getByText(`${formatFileSize(3072)} in 2 files`)).toBeInTheDocument()
    })
  })

  describe('the names', () => {
    const seven = Array.from({ length: 7 }, (_, i) => file(`n${i}`, '1', { title: `report-${i}.pdf` }))

    it('lists the first five and counts the rest', async () => {
      await renderPane(seven)
      const list = screen.getByRole('list')
      expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
        'report-0.pdf',
        'report-1.pdf',
        'report-2.pdf',
        'report-3.pdf',
        'report-4.pdf',
      ])
      expect(screen.getByText(/more$/).textContent?.replace(/[\u2066-\u2069]/g, '')).toBe('+2 more')
    })

    it('keeps the "+N" whole and left to right, so Arabic does not put the plus behind the digits', async () => {
      await renderPane(seven)
      expect(screen.getByText(/more$/).textContent).toContain('\u2066+2\u2069')
    })

    it('has no "more" line for five names or fewer', async () => {
      await renderPane(seven.slice(0, 5))
      expect(screen.queryByText(/more$/)).not.toBeInTheDocument()
    })

    it('puts each name under dir="auto" and truncates it, the whole name in a tooltip (QA #17.6)', async () => {
      await renderPane([file('a', '1', { title: 'العقد.pdf' }), B])
      const name = screen.getByText('العقد.pdf')
      expect(name).toHaveAttribute('dir', 'auto')
      expect(name).toHaveClass('truncate')
      expect(name).toHaveAttribute('title', isolate('العقد.pdf'))
    })

    it('marks each name with a square in its kind\'s colour: a PDF, an image, a folder', async () => {
      await renderPane([file('a', '1', { title: 'a.pdf', mime_type: 'application/pdf' }), file('b', '1', { title: 'b.png', mime_type: 'image/png' }), FOLDER])
      const colour = (name: string) => (screen.getByText(name).previousElementSibling as HTMLElement).style.backgroundColor
      expect(colour('a.pdf')).toBe('var(--chart-1)')
      expect(colour('b.png')).toBe('var(--chart-2)')
      expect(colour('Drafts')).toBe('var(--foreground)')
      expect(screen.getByText('a.pdf').previousElementSibling).toHaveAttribute('aria-hidden', 'true')
    })
  })

  describe('the buttons', () => {
    it('downloads the selection: "Download 2 files" runs the download command on the items', async () => {
      const { value, user } = await renderPane([A, B])
      await user.click(screen.getByRole('button', { name: 'Download 2 files' }))
      expect(value.actions.run).toHaveBeenCalledTimes(1)
      expect(value.actions.run).toHaveBeenCalledWith('download', [A, B])
    })

    it('downloads the files alone when a folder is selected too: no refusal, and the folder is left out', async () => {
      const { value, user } = await renderPane([A, FOLDER, B])
      await user.click(screen.getByRole('button', { name: 'Download 2 files' }))
      expect(value.actions.run).toHaveBeenCalledTimes(1)
      expect(value.actions.run).toHaveBeenCalledWith('download', [A, B])
    })

    it('says "Download 1 file" for one file beside a folder', async () => {
      const { value, user } = await renderPane([A, FOLDER])
      await user.click(screen.getByRole('button', { name: 'Download 1 file' }))
      expect(value.actions.run).toHaveBeenCalledWith('download', [A])
    })

    it('moves the selection', async () => {
      const { value, user } = await renderPane([A, B])
      await user.click(screen.getByRole('button', { name: 'Move to folder…' }))
      expect(value.actions.run).toHaveBeenCalledWith('move')
    })

    it('tags the selection', async () => {
      const { value, user } = await renderPane([A, B])
      await user.click(screen.getByRole('button', { name: 'Add tags…' }))
      expect(value.actions.run).toHaveBeenCalledWith('tag')
    })

    it('exports the selection\'s metadata', async () => {
      const { value, user } = await renderPane([A, B])
      await user.click(screen.getByRole('button', { name: 'Export metadata' }))
      expect(value.actions.run).toHaveBeenCalledWith('export')
    })

    it('clears the selection', async () => {
      const { value, user } = await renderPane([A, B])
      await user.click(screen.getByRole('button', { name: 'Clear selection' }))
      expect(value.selection.clear).toHaveBeenCalledTimes(1)
    })

    it('draws the buttons in a column, the download first and the clear last', async () => {
      await renderPane([A, B])
      const names = screen.getAllByRole('button').map((b) => b.textContent)
      expect(names).toEqual(['Download 2 files', 'Move to folder…', 'Add tags…', 'Export metadata', 'Clear selection'])
    })

    it('draws every button 32px high with the canvas\'s padding, and the download\'s icon 6px from its label', async () => {
      await renderPane([A, B])
      for (const button of screen.getAllByRole('button')) expect(button).toHaveClass('h-8', 'px-3')
      expect(screen.getByRole('button', { name: 'Download 2 files' })).toHaveClass('gap-1.5')
    })

    it('offers neither download, tags nor export for folders alone, which none of them can act on', async () => {
      await renderPane([FOLDER, toFolderItem(makeFolder({ id: 'f2', name: 'Final' }))])
      expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Move to folder…', 'Clear selection'])
    })
  })

  describe('in Arabic', () => {
    it('speaks the title, the size line, the "more" line and the buttons', async () => {
      const seven = Array.from({ length: 7 }, (_, i) => file(`n${i}`, '1024', { title: `report-${i}.pdf` }))
      await renderPane([...seven, FOLDER], {}, { lang: 'ar' })
      expect(screen.getByRole('heading', { level: 2, name: '8 عناصر محددة' })).toBeInTheDocument()
      expect(screen.getByText(/في 7 ملفات$/)).toBeInTheDocument()
      expect(screen.getByText(/عناصر إضافية$/).textContent).toContain('\u2066+3\u2069')
      expect(screen.getByRole('button', { name: 'تنزيل 7 ملفات' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'نقل إلى مجلد…' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'إضافة وسوم…' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'إلغاء التحديد' })).toBeInTheDocument()
    })

    it.each([
      [0, '0 عنصر محدد'],
      [1, 'عنصر واحد محدد'],
      [2, 'عنصران محددان'],
      [3, '3 عناصر محددة'],
      [11, '11 عنصرًا محددًا'],
      [100, '100 عنصر محدد'],
    ])('titles %i items «%s»', (count, expected) => {
      expect(i18n.t('explorer.multi.title', { count, lng: 'ar' })).toBe(expected)
    })

    it.each([
      [0, 'تنزيل 0 ملف'],
      [1, 'تنزيل ملف واحد'],
      [2, 'تنزيل ملفين'],
      [3, 'تنزيل 3 ملفات'],
      [11, 'تنزيل 11 ملفًا'],
      [100, 'تنزيل 100 ملف'],
    ])('labels the download of %i files «%s»', (count, expected) => {
      expect(i18n.t('explorer.multi.download', { count, lng: 'ar' })).toBe(expected)
    })

    it.each([
      [1, 'ملف واحد'],
      [2, 'ملفين'],
      [3, '3 ملفات'],
      [11, '11 ملفًا'],
    ])('sizes a selection beside folders: %i files', (count, files) => {
      expect(i18n.t('explorer.multi.size_files', { count, size: '5', lng: 'ar' })).toBe(`5 في ${files}`)
    })

    it.each([
      [1, '+1 عنصر إضافي'],
      [2, '+2 عنصران إضافيان'],
      [3, '+3 عناصر إضافية'],
      [11, '+11 عنصرًا إضافيًا'],
      [100, '+100 عنصر إضافي'],
    ])('counts %i more «%s»', (count, expected) => {
      expect(i18n.t('explorer.multi.more', { count, figure: `+${count}`, lng: 'ar' })).toBe(expected)
    })
  })

  describe('accessibility', () => {
    it('has no axe violations for several files and a folder, in light, dark and RTL', async () => {
      const seven = Array.from({ length: 7 }, (_, i) => file(`n${i}`, '1024', { title: `report-${i}.pdf` }))
      await axeInModes(async (mode) => renderPane([...seven, FOLDER], {}, { mode }))
    })
  })
})
