import { act, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { toFileItem } from '@/components/explorer/explorerItem'
import { formatDate, formatFileSize } from '@/lib/formatters'
import { notify } from '@/lib/notify'
import type { Document } from '@/types/api'
import { axeInModes, makeDoc, makeFolder, renderWithExplorer } from '../../__tests__/harness'
import { FilePane, type FileTab } from '../FilePane'

// BB-306 (page count, image size) is off in the catalogue; a test turns it on. `can` and `Capable`
// are replaced together: `Capable` calls the module's own `can`, which a spy on the export alone
// does not reach.
const capability = vi.hoisted(() => ({ pageInfo: false }))
vi.mock('@/lib/capabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/capabilities')>()
  const can = (cap: Parameters<typeof actual.can>[0]) => (cap === 'files.pageInfo' ? capability.pageInfo : actual.can(cap))
  return {
    ...actual,
    can,
    Capable: (p: { cap: Parameters<typeof actual.can>[0]; children: ReactNode; fallback?: ReactNode }) =>
      can(p.cap) ? p.children : (p.fallback ?? null),
  }
})

const activity = vi.hoisted(() => vi.fn())
vi.mock('@/hooks/useDocumentDetailGQL', () => ({ useActivityForDocument: activity }))

vi.mock('@/api/intelligence', () => ({ listTagSuggestions: vi.fn(), reviewTagSuggestions: vi.fn() }))
vi.mock('@/api/documents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/documents')>()),
  getVersions: vi.fn(),
  restoreVersion: vi.fn(),
  updateDocument: vi.fn(),
}))
vi.mock('@/hooks/useUpload', () => ({ useUpload: () => ({ uploadVersion: vi.fn(), uploadFiles: vi.fn() }) }))
vi.mock('@/lib/notify', () => ({ notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))

import { restoreVersion, getVersions, updateDocument } from '@/api/documents'
import { listTagSuggestions } from '@/api/intelligence'

const HELD = 'LIFECYCLE_STATE_LEGAL_HOLD'

/** A document as the gateway sends it: the size is a string, the way int64 counts arrive. */
const file = (over: Partial<Document> = {}) =>
  makeDoc({
    id: 'd1',
    title: 'contract.pdf',
    total_size_bytes: '1024' as unknown as number,
    description: 'Signed copy',
    tags: ['legal'],
    version_count: 3,
    created_by_name: 'Ada Lovelace',
    ...over,
  })

type Over = Parameters<typeof renderWithExplorer>[1]

function show(doc: Document, tab: FileTab = 'details', opts: Over = {}) {
  const onTabChange = vi.fn()
  return renderWithExplorer(<FilePane doc={doc} tab={tab} onTabChange={onTabChange} />, opts).then((view) => ({ ...view, onTabChange }))
}

beforeEach(() => {
  capability.pageInfo = false
  activity.mockReset()
  activity.mockReturnValue({ data: { nodes: [] }, isLoading: false, isError: false })
  vi.mocked(listTagSuggestions).mockReset().mockResolvedValue({ suggestions: [] } as never)
  vi.mocked(getVersions).mockReset().mockResolvedValue([
    { id: 'v2', document_id: 'd1', version_number: 2, size_bytes: 2048, created_by: 'u-1', created_by_name: 'Ada', created_at: '2026-05-22T00:00:00Z' },
    { id: 'v1', document_id: 'd1', version_number: 1, size_bytes: 1024, created_by: 'u-1', created_by_name: 'Ada', created_at: '2026-05-21T00:00:00Z' },
  ] as never)
  vi.mocked(restoreVersion).mockReset()
  vi.mocked(updateDocument).mockReset().mockResolvedValue({} as never)
  for (const fn of Object.values(notify)) vi.mocked(fn).mockClear()
})

describe('FilePane: the header', () => {
  it('names the file in a level-2 heading that follows its own direction', async () => {
    await show(file())
    const heading = screen.getByRole('heading', { level: 2, name: 'contract.pdf' })
    expect(heading).toHaveAttribute('dir', 'auto')
    expect(heading).toHaveClass('[overflow-wrap:anywhere]')
  })

  it('is a region named Details', async () => {
    await show(file())
    expect(screen.getByRole('complementary', { name: 'Details' })).toBeInTheDocument()
  })

  it('reads the kind and the size under the name, the size from the item (a string on the wire)', async () => {
    await show(file())
    expect(screen.getByText(`PDF document · ${formatFileSize(1024)}`.replace(/\s+/g, ' '))).toBeInTheDocument()
  })

  it('names a kind with no name of its own "File"', async () => {
    await show(file({ mime_type: 'application/zip', title: 'a.zip' }))
    expect(screen.getByText(/^File · /)).toBeInTheDocument()
  })

  it('says nothing of pages or pixels while BB-306 is off, even when the document carries them', async () => {
    await show(file({ page_count: 12 }))
    expect(screen.queryByText(/pages/)).not.toBeInTheDocument()
    expect(screen.queryByText('Pages')).not.toBeInTheDocument()
  })

  it('adds the page count to the meta line once the capability is on', async () => {
    capability.pageInfo = true
    await show(file({ page_count: 12 }))
    expect(screen.getByText(`PDF document · ${formatFileSize(1024)} · 12 pages`.replace(/\s+/g, ' '))).toBeInTheDocument()
  })

  it('reads a page count that arrives as a string (an int64 on the wire)', async () => {
    capability.pageInfo = true
    await show(file({ page_count: '12' as unknown as number }))
    expect(screen.getByText(`PDF document · ${formatFileSize(1024)} · 12 pages`.replace(/\s+/g, ' '))).toBeInTheDocument()
    expect(screen.getByText('Pages', { selector: 'dt' }).nextElementSibling).toHaveTextContent('12')
  })

  it('adds an image\'s pixel size instead, isolated so its figures keep their order', async () => {
    capability.pageInfo = true
    await show(file({ title: 'photo.png', mime_type: 'image/png', image_width_px: 1920, image_height_px: 1080 }))
    // LRI ... PDI around the pair of figures, so an Arabic line cannot swap them.
    expect(screen.getByText(/^Image · /).textContent).toContain('\u20661,920 × 1,080\u2069')
  })

  it('has Open as a link to the full viewer, and Ask about this file as a link to its analysis', async () => {
    await show(file())
    expect(screen.getByRole('link', { name: 'Open' })).toHaveAttribute('href', '/workspaces/ws-1/documents/d1')
    expect(screen.getByRole('link', { name: 'Ask about this file' })).toHaveAttribute('href', '/workspaces/ws-1/documents/d1?tab=analysis')
  })

  it('draws its four actions like the other panes\' buttons: 32px, the Button\'s own 8px radius (not the project\'s 10px rounded-lg)', async () => {
    await show(file())
    const open = screen.getByRole('link', { name: 'Open' })
    expect(open).toHaveClass('h-8', 'px-3', 'flex-1')
    for (const name of ['Download', 'Share', 'Ask about this file']) {
      const action = screen.getByRole(name === 'Ask about this file' ? 'link' : 'button', { name })
      expect(action).toHaveClass('size-8')
    }
    for (const el of [open, ...screen.getAllByRole('button', { name: /^(Download|Share)$/ }), screen.getByRole('link', { name: 'Ask about this file' })]) {
      expect(el).not.toHaveClass('rounded-lg')
    }
  })

  it('Download hands the file to the download action', async () => {
    const { user, value } = await show(file())
    await user.click(screen.getByRole('button', { name: 'Download' }))
    expect(value.actions.download).toHaveBeenCalledTimes(1)
    expect(value.actions.download).toHaveBeenCalledWith([toFileItem(file())])
  })

  it('Share runs the share command on the file', async () => {
    const { user, value } = await show(file())
    await user.click(screen.getByRole('button', { name: 'Share' }))
    expect(value.actions.run).toHaveBeenCalledWith('share', [toFileItem(file())])
  })

  it('gives each icon button a tooltip with its name', async () => {
    const { user } = await show(file())
    await user.hover(screen.getByRole('button', { name: 'Share' }))
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Share')
  })
})

describe('FilePane: the preview', () => {
  it('shows the thumbnail as a decorative image when the document has one', async () => {
    const { container } = await show(file({ has_thumbnail: true, thumbnail_url: '/thumbs/d1.png' }))
    const img = container.querySelector('img')
    expect(img).toHaveAttribute('alt', '')
    expect(img).toHaveAttribute('src', '/thumbs/d1.png')
  })

  it('draws a stand-in page, and no image, without a thumbnail', async () => {
    const { container } = await show(file())
    expect(container.querySelector('img')).toBeNull()
  })

  it('reads the extension in capitals on a chip that stays left to right', async () => {
    await show(file())
    const chip = screen.getByText('PDF', { selector: 'span' })
    expect(chip).toHaveAttribute('dir', 'ltr')
    // Decorative: inside the preview, which is hidden from the accessibility tree (the chip's positioned wrapper is between).
    expect(chip.closest('[aria-hidden="true"]')).not.toBeNull()
  })

  it('draws no chip for a title without an extension', async () => {
    await show(file({ title: 'README' }))
    expect(screen.queryByText('README', { selector: 'span' })).not.toBeInTheDocument()
  })
})

describe('FilePane: the scroll (QA #3)', () => {
  // On a 744px-high screen only the tab body used to scroll, under the preview, the name, the
  // actions and the tab band: about 46px of it. The whole pane is one scroller now, the band sticky.
  it('scrolls the preview, the name, the tab band and the Versions tab as one', async () => {
    await show(file(), 'versions')
    await screen.findByRole('button', { name: 'Upload new version' })
    const scroller = screen.getByRole('heading', { level: 2, name: 'contract.pdf' }).closest('.overflow-y-auto') as HTMLElement
    expect(scroller).not.toBeNull()
    expect(scroller.parentElement).toBe(screen.getByRole('complementary', { name: 'Details' }))
    expect(scroller).toContainElement(screen.getByRole('tablist'))
    expect(screen.getByRole('button', { name: 'Upload new version' }).closest('.overflow-y-auto')).toBe(scroller)
    expect(screen.getByRole('tablist').parentElement).toHaveClass('sticky', 'top-0')
  })
})

describe('FilePane: the tabs', () => {
  it('has Details, Activity and Versions, the given one selected', async () => {
    await show(file(), 'activity')
    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((t) => t.textContent)).toEqual(['Details', 'Activity', 'Versions'])
    expect(screen.getByRole('tab', { name: 'Activity' })).toHaveAttribute('aria-selected', 'true')
  })

  it('reports a click on a tab to the caller (the caller holds the tab)', async () => {
    const { user, onTabChange } = await show(file())
    await user.click(screen.getByRole('tab', { name: 'Versions' }))
    expect(onTabChange).toHaveBeenCalledWith('versions')
  })

  it('asks for the versions of the file on the Versions tab, with the client\'s own toast off (the list draws its own error)', async () => {
    await show(file(), 'versions')
    await screen.findByRole('button', { name: 'Upload new version' })
    expect(getVersions).toHaveBeenCalledWith('d1', { suppressErrorToast: true })
  })

  it('shows only the selected tab, and asks the others for nothing', async () => {
    await show(file(), 'details')
    expect(activity).not.toHaveBeenCalled()
    expect(getVersions).not.toHaveBeenCalled()
  })

  it('keeps the tab the caller holds when the file changes, and shows it for the new file', async () => {
    function Host() {
      const [doc, setDoc] = useState(file())
      const [tab, setTab] = useState<FileTab>('details')
      return (
        <>
          <button type="button" onClick={() => setDoc(file({ id: 'd2', title: 'other.pdf' }))}>
            swap
          </button>
          <FilePane doc={doc} tab={tab} onTabChange={setTab} />
        </>
      )
    }
    const { user } = await renderWithExplorer(<Host />)
    await user.click(screen.getByRole('tab', { name: 'Activity' }))
    expect(activity).toHaveBeenLastCalledWith('d1', undefined)

    await user.click(screen.getByRole('button', { name: 'swap' }))
    expect(screen.getByRole('heading', { name: 'other.pdf' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Activity' })).toHaveAttribute('aria-selected', 'true')
    expect(activity).toHaveBeenLastCalledWith('d2', undefined)
  })

  it('shows the document feed on the Activity tab', async () => {
    activity.mockReturnValue({ data: { nodes: [{ id: 'a1', kind: 'audit', summary: 'Uploaded version 2', actorName: 'Ada', occurredAt: '2026-01-02T00:00:00Z' }] }, isLoading: false, isError: false })
    await show(file(), 'activity')
    expect(activity).toHaveBeenCalledWith('d1', undefined)
    expect(screen.getByText('Uploaded version 2')).toBeInTheDocument()
  })
})

describe('FilePane: Details', () => {
  // The retargeted "shows file details when a file is selected".
  it('shows file details when a file is selected', async () => {
    await show(file())
    expect(screen.getByRole('heading', { level: 2, name: 'contract.pdf' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Description' })).toHaveValue('Signed copy')
    expect(screen.getByRole('group', { name: 'Tags' })).toHaveTextContent('legal')
    expect(screen.getByRole('heading', { level: 3, name: 'Properties' })).toBeInTheDocument()
  })

  it('lists the properties with their labels', async () => {
    await show(file())
    const labels = Array.from(document.querySelectorAll('dt')).map((dt) => dt.textContent)
    expect(labels).toEqual(['Lifecycle', 'Uploaded by', 'Type', 'Size', 'Location', 'Version', 'Uploaded', 'Modified'])
  })

  it('reads each property from the document', async () => {
    await show(file())
    const value = (label: string) => screen.getByText(label, { selector: 'dt' }).nextElementSibling as HTMLElement
    expect(value('Lifecycle')).toHaveTextContent('Approved')
    expect(value('Uploaded by')).toHaveTextContent('Ada Lovelace')
    expect(value('Type')).toHaveTextContent('PDF document')
    expect(value('Size')).toHaveTextContent(formatFileSize(1024).replace(/\s+/g, ' '))
    expect(value('Version')).toHaveTextContent('v3')
    expect(value('Version')).toHaveAttribute('dir', 'ltr')
    expect(value('Uploaded')).toHaveTextContent(formatDate('2026-01-01T09:00:00Z'))
    expect(value('Modified')).toHaveTextContent(formatDate('2026-01-02T09:00:00Z'))
  })

  it('shows a dash for an uploader with no name', async () => {
    await show(file({ created_by_name: '' }))
    expect(screen.getByText('Uploaded by', { selector: 'dt' }).nextElementSibling).toHaveTextContent('—')
  })

  it('has no Pages or Dimensions row while BB-306 is off', async () => {
    await show(file({ page_count: 12 }))
    expect(screen.queryByText('Pages', { selector: 'dt' })).not.toBeInTheDocument()
    expect(screen.queryByText('Dimensions', { selector: 'dt' })).not.toBeInTheDocument()
  })

  it('has a Pages row with the capability on and a page count', async () => {
    capability.pageInfo = true
    await show(file({ page_count: 12 }))
    expect(screen.getByText('Pages', { selector: 'dt' }).nextElementSibling).toHaveTextContent('12')
    expect(screen.queryByText('Dimensions', { selector: 'dt' })).not.toBeInTheDocument()
  })

  it('has a Dimensions row for an image with the capability on', async () => {
    capability.pageInfo = true
    await show(file({ title: 'photo.png', mime_type: 'image/png', image_width_px: 1920, image_height_px: 1080 }))
    // The same isolation as the meta line: the pair of figures is one run, the unit follows.
    expect(screen.getByText('Dimensions', { selector: 'dt' }).nextElementSibling?.textContent).toBe('\u20661,920 × 1,080\u2069 px')
  })

  it('has no Pages row for a document without a page count, even with the capability on', async () => {
    capability.pageInfo = true
    await show(file())
    expect(screen.queryByText('Pages', { selector: 'dt' })).not.toBeInTheDocument()
  })

  describe('Location', () => {
    const where = () => screen.getByText('Location', { selector: 'dt' }).nextElementSibling as HTMLElement

    it('is the workspace alone at the root', async () => {
      await show(file(), 'details', { value: { data: { workspace: { name: 'Contracts' } } } })
      expect(where()).toHaveTextContent(/^Contracts$/)
    })

    it('runs from the workspace to the open folder', async () => {
      await show(file(), 'details', {
        value: { search: { folder: 'f2' }, data: { workspace: { name: 'Contracts' }, folder: makeFolder({ id: 'f2', name: 'NDAs' }) } },
      })
      expect(where()).toHaveTextContent(/^Contracts › NDAs$/)
    })

    it('names the folders between them, each name isolated', async () => {
      await show(file(), 'details', {
        value: {
          search: { folder: 'f3' },
          data: { workspace: { name: 'Acme' }, ancestors: [makeFolder({ id: 'f1', name: 'Legal' }), makeFolder({ id: 'f2', name: 'Contracts' })], folder: makeFolder({ id: 'f3', name: 'NDAs' }) },
        },
      })
      expect(where()).toHaveTextContent(/^Acme › Legal › Contracts › NDAs$/)
      expect(Array.from(where().querySelectorAll('bdi')).map((b) => b.textContent)).toEqual(['Acme', 'Legal', 'Contracts', 'NDAs'])
    })

    it('does not skip folders while the ancestors are still being found', async () => {
      await show(file(), 'details', {
        value: { search: { folder: 'f3' }, data: { workspace: { name: 'Acme' }, isAncestorsLoading: true, folder: makeFolder({ id: 'f3', name: 'NDAs' }) } },
      })
      expect(where()).toHaveTextContent(/^Acme › … › NDAs$/)
    })
  })

  it('keeps an unsent description draft across a switch of file, and saves it to the file it was typed for', async () => {
    let swapTo!: (doc: Document) => void
    function Host() {
      const [doc, setDoc] = useState(file())
      swapTo = setDoc
      return <FilePane doc={doc} tab="details" onTabChange={() => {}} />
    }
    const { user } = await renderWithExplorer(<Host />)
    const box = screen.getByRole('textbox', { name: 'Description' })
    await user.type(box, ' and sealed')
    expect(box).toHaveValue('Signed copy and sealed')

    // The pane moves to another file while the field still has focus: the field is the same one
    // (not keyed by the file), showing the new file's own text.
    act(() => swapTo(file({ id: 'd2', title: 'other.pdf', description: 'Second file' })))
    expect(screen.getByRole('textbox', { name: 'Description' })).toBe(box)
    expect(box).toHaveValue('Second file')
    expect(updateDocument).not.toHaveBeenCalled()

    // Leaving the field saves the draft to the file it was typed for, not the one on show.
    await user.tab()
    await waitFor(() => expect(updateDocument).toHaveBeenCalledTimes(1))
    expect(updateDocument).toHaveBeenCalledWith('d1', { description: 'Signed copy and sealed' }, { suppressErrorToast: true })
  })

  it('offers the one tag suggestion waiting, as a callout', async () => {
    vi.mocked(listTagSuggestions).mockResolvedValue({ suggestions: [{ id: 's1', tag_name: 'nda', confidence: 0.9, status: 'pending', source: 'ner' }] } as never)
    await show(file())
    expect(await screen.findByTestId('tag-suggestion-callout')).toHaveTextContent('Suggested tag: nda')
  })

  // SP3 visual check 5: at 1440x900 the first screen of the pane ended in the middle of the callout, and the
  // status bar clipped its Accept and Dismiss (Chromium: top 834, bottom 862, the pane's scroll area ends at
  // 843). The canvas puts the callout under the description; a description of three rows only lifted the
  // buttons to the fold (816 to 844: still 1px under it), so the callout goes above the description.
  // That is the only change to the tab's order: with no suggestion pending it is the canvas's.
  describe('the first screen', () => {
    const before = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    const PENDING = { suggestions: [{ id: 's1', tag_name: 'nda', confidence: 0.9, status: 'pending', source: 'ner' }] }

    it('puts the suggestion callout above the description, then the tags, then the properties', async () => {
      vi.mocked(listTagSuggestions).mockResolvedValue(PENDING as never)
      await show(file())
      const callout = await screen.findByTestId('tag-suggestion-callout')
      const description = screen.getByRole('textbox', { name: 'Description' })
      const tags = screen.getByRole('group', { name: 'Tags' })
      const properties = screen.getByRole('heading', { level: 3, name: 'Properties' })
      expect(before(callout, description)).toBe(true)
      expect(before(description, tags)).toBe(true)
      expect(before(tags, properties)).toBe(true)
      // Its buttons come before the description's field in the tab order, too.
      expect(before(screen.getByRole('button', { name: 'Accept' }), description)).toBe(true)
    })

    it('keeps the description at the canvas\'s four rows', async () => {
      await show(file())
      expect(screen.getByRole('textbox', { name: 'Description' })).toHaveAttribute('rows', '4')
    })

    it('is the canvas\'s order, description then tags then properties, when no suggestion is waiting', async () => {
      await show(file())
      expect(screen.queryByTestId('tag-suggestion-callout')).not.toBeInTheDocument()
      const description = screen.getByRole('textbox', { name: 'Description' })
      expect(before(description, screen.getByRole('group', { name: 'Tags' }))).toBe(true)
      expect(before(description, screen.getByRole('heading', { level: 3, name: 'Properties' }))).toBe(true)
    })

    it('puts the callout first in Arabic too', async () => {
      vi.mocked(listTagSuggestions).mockResolvedValue(PENDING as never)
      await show(file(), 'details', { lang: 'ar' })
      const callout = await screen.findByTestId('tag-suggestion-callout')
      expect(before(callout, screen.getByRole('textbox', { name: 'الوصف' }))).toBe(true)
    })
  })
})

describe('FilePane: a document under legal hold', () => {
  const held = () => file({ lifecycle_state: HELD })

  it('shows the description and the tags, and edits neither', async () => {
    await show(held())
    expect(screen.getByTestId('description-readonly')).toHaveTextContent('Signed copy')
    expect(screen.queryByRole('textbox', { name: 'Description' })).not.toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Tags' })).toHaveTextContent('legal')
    expect(screen.queryByRole('button', { name: 'Add tag' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Remove / })).not.toBeInTheDocument()
  })

  it('does not fetch or offer tag suggestions', async () => {
    vi.mocked(listTagSuggestions).mockResolvedValue({ suggestions: [{ id: 's1', tag_name: 'nda', confidence: 0.9, status: 'pending', source: 'ner' }] } as never)
    await show(held())
    await screen.findByTestId('description-readonly')
    expect(listTagSuggestions).not.toHaveBeenCalled()
    expect(screen.queryByTestId('tag-suggestion-callout')).not.toBeInTheDocument()
  })

  it('edits both for a document that is not held', async () => {
    await show(file())
    expect(screen.getByRole('textbox', { name: 'Description' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add tag' })).toBeInTheDocument()
    await waitFor(() => expect(listTagSuggestions).toHaveBeenCalledWith('d1', { suppressErrorToast: true }))
  })

  it('tells the version history it is held: Upload new version answers with the block', async () => {
    const { user } = await show(held(), 'versions')
    await user.click(await screen.findByRole('button', { name: 'Upload new version' }))
    expect(notify.info).toHaveBeenCalledWith('1 selected item is under legal hold')
  })

  it('and so does Restore, with no request', async () => {
    const { user } = await show(held(), 'versions')
    await user.click(await screen.findByRole('button', { name: 'Restore version 1' }))
    expect(notify.info).toHaveBeenCalledWith('1 selected item is under legal hold')
    expect(restoreVersion).not.toHaveBeenCalled()
  })

  it('lets a document that is not held restore a version', async () => {
    vi.mocked(restoreVersion).mockResolvedValue({} as never)
    const { user } = await show(file(), 'versions')
    await user.click(await screen.findByRole('button', { name: 'Restore version 1' }))
    await waitFor(() => expect(restoreVersion).toHaveBeenCalledWith('d1', 'v1', { suppressErrorToast: true }))
    expect(notify.info).not.toHaveBeenCalled()
  })
})

describe('FilePane: accessibility', () => {
  it('has no axe violations on the Details tab, in light, dark and RTL', async () => {
    await axeInModes((mode) => show(file(), 'details', { mode }))
  })

  it('has no axe violations on the Activity tab', async () => {
    activity.mockReturnValue({ data: { nodes: [{ id: 'a1', kind: 'audit', summary: 'Uploaded version 2', actorName: 'Ada', occurredAt: '2026-01-02T00:00:00Z' }] }, isLoading: false, isError: false })
    await axeInModes((mode) => show(file(), 'activity', { mode }))
  })

  it('has no axe violations on the Versions tab', async () => {
    await axeInModes(async (mode) => {
      const view = await show(file(), 'versions', { mode })
      await within(view.container).findByRole('button', { name: 'Upload new version' })
      return view
    })
  })

  it('has no axe violations with a thumbnail and with a held document', async () => {
    await axeInModes((mode) => show(file({ has_thumbnail: true, thumbnail_url: '/t.png', lifecycle_state: HELD }), 'details', { mode }))
  })
})

describe('FilePane: Arabic', () => {
  it('reads in Arabic, with the mirrored layout\'s logical properties', async () => {
    await show(file(), 'details', { lang: 'ar' })
    expect(screen.getByRole('link', { name: 'فتح' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'الإصدارات' })).toBeInTheDocument()
    expect(screen.getByText('الخصائص')).toBeInTheDocument()
    expect(screen.getByRole('complementary', { name: 'التفاصيل' })).toBeInTheDocument()
  })
})
