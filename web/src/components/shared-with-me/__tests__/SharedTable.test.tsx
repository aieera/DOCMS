// SharedTable - the one flat table of what other people shared with the viewer.
//
// What these pin (spec 8.2, 8.3, 8.5):
//  - the frame carries `shared-with-me-list`, rows `shared-doc-<id>` / `shared-folder-<id>`,
//  - columns Name / Shared by / Your access / Shared,
//  - the name is the row's link: documents to the document, folders to the workspace with
//    `?folder=`, and the meta line under it ("in Legal · 12.0 KB", "Folder in Legal"),
//  - folders (and an unresolved sharer or an unknown level) show a dash,
//  - a group share adds "Via group" with the existing tooltip text as its title,
//  - five skeleton rows while loading, the caller's empty block when there are no rows.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import i18n from 'i18next'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({
    children,
    to,
    params,
    search,
    ...rest
  }: {
    children?: React.ReactNode
    to?: string
    params?: Record<string, string>
    search?: Record<string, string>
  } & Record<string, unknown>) => (
    <a
      data-to={to}
      data-params={params ? JSON.stringify(params) : undefined}
      data-search={search ? JSON.stringify(search) : undefined}
      href="#"
      {...rest}
    >
      {children}
    </a>
  ),
}))

import arCommon from '../../../../public/locales/ar/common.json'
import { SharedTable } from '@/components/shared-with-me/SharedTable'
import { formatDate, formatFileSize } from '@/lib/formatters'
import type { SharedItem } from '@/lib/sharedItems'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

const doc = (id: string, over: Partial<SharedItem> = {}): SharedItem => ({
  key: `doc:${id}`,
  kind: 'document',
  id,
  name: `Report ${id}.pdf`,
  mime: 'application/pdf',
  workspaceId: 'ws-1',
  workspaceName: 'Legal',
  sharedById: 'u-ada',
  sharedByName: 'Ada Lovelace',
  access: 'edit',
  via: 'user',
  sharedAt: '2026-10-24T09:00:00Z',
  sizeBytes: 12288,
  ...over,
})

const folder = (id: string, over: Partial<SharedItem> = {}): SharedItem => ({
  key: `folder:${id}`,
  kind: 'folder',
  id,
  name: `Folder ${id}`,
  workspaceId: 'ws-2',
  workspaceName: 'Finance',
  via: 'user',
  sharedAt: '2026-10-20T09:00:00Z',
  ...over,
})

const EMPTY = <p data-testid="caller-empty">Nothing here</p>

const renderTable = (items: SharedItem[], isLoading = false) =>
  render(<SharedTable items={items} isLoading={isLoading} emptyState={EMPTY} />)

const row = (testId: string) => screen.getByTestId(testId)
const cellsOf = (testId: string) => within(row(testId)).getAllByRole('cell')

afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

describe('SharedTable', () => {
  it('frames the table as shared-with-me-list and names the four columns', () => {
    renderTable([doc('d1')])
    const frame = screen.getByTestId('shared-with-me-list')
    expect(within(frame).getByRole('table')).toBeInTheDocument()
    const headers = within(frame)
      .getAllByRole('columnheader')
      .map((h) => h.textContent)
    expect(headers).toEqual(['Name', 'Shared by', 'Your access', 'Shared'])
  })

  it('keys each row by kind and id', () => {
    renderTable([doc('d1'), folder('f1')])
    expect(screen.getByTestId('shared-doc-d1')).toBeInTheDocument()
    expect(screen.getByTestId('shared-folder-f1')).toBeInTheDocument()
  })

  it('keeps the order it is given (the hook sorts newest first)', () => {
    renderTable([folder('f9'), doc('d1'), doc('d2')])
    const ids = screen.getAllByTestId(/^shared-(doc|folder)-/).map((el) => el.getAttribute('data-testid'))
    expect(ids).toEqual(['shared-folder-f9', 'shared-doc-d1', 'shared-doc-d2'])
  })

  describe('a document row', () => {
    it('is a link to the document under its workspace, named by the title', () => {
      renderTable([doc('d1', { name: 'Vendor onboarding checklist.pdf', workspaceId: 'ws-7' })])
      const link = within(row('shared-doc-d1')).getByRole('link', { name: 'Vendor onboarding checklist.pdf' })
      expect(link).toHaveAttribute('data-to', '/workspaces/$workspaceId/documents/$documentId')
      expect(link).toHaveAttribute('data-params', JSON.stringify({ workspaceId: 'ws-7', documentId: 'd1' }))
      expect(link).not.toHaveAttribute('data-search')
    })

    it('says where it lives and how big it is under the name', () => {
      renderTable([doc('d1')])
      const [name] = cellsOf('shared-doc-d1')
      expect(name.textContent).toContain(`in Legal · ${formatFileSize(12288)}`)
    })

    it('leaves "in …" out when the workspace is unknown (the viewer is not a member)', () => {
      renderTable([doc('d1', { workspaceName: undefined })])
      const [name] = cellsOf('shared-doc-d1')
      expect(name.textContent).not.toContain('in ')
      expect(name.textContent).toContain(formatFileSize(12288))
    })

    it('leaves the size out when it is not known, instead of a dash', () => {
      renderTable([doc('d1', { sizeBytes: undefined })])
      const [name] = cellsOf('shared-doc-d1')
      expect(name).toHaveTextContent(/in Legal$/)
    })

    it('names the sharer, the access level and the date', () => {
      renderTable([doc('d1')])
      const [, by, access, date] = cellsOf('shared-doc-d1')
      expect(by).toHaveTextContent('Ada Lovelace')
      expect(within(access).getByText('Can edit')).toBeInTheDocument()
      expect(date).toHaveTextContent(formatDate('2026-10-24T09:00:00Z'))
    })

    it.each([
      ['view', 'Can view'],
      ['share', 'Can share'],
      ['edit', 'Can edit'],
      ['delete', 'Can delete'],
      ['admin', 'Full access'],
    ] as const)('draws the %s level as "%s"', (access, label) => {
      renderTable([doc('d1', { access })])
      expect(cellsOf('shared-doc-d1')[2]).toHaveTextContent(label)
    })

    it('shows a dash for a sharer the directory cannot name, and for a level outside the five', () => {
      renderTable([doc('d1', { sharedByName: undefined, access: undefined })])
      const [, by, access] = cellsOf('shared-doc-d1')
      expect(by).toHaveTextContent('—')
      expect(access).toHaveTextContent('—')
    })

    it('adds "Via group" with the tooltip text for a group share', () => {
      renderTable([doc('d1', { via: 'group' }), doc('d2', { via: 'user' })])
      const [name] = cellsOf('shared-doc-d1')
      const badge = within(name).getByText('Via group')
      expect(badge.closest('[title]')).toHaveAttribute(
        'title',
        'You can see this because a group you belong to was granted access.',
      )
      expect(within(cellsOf('shared-doc-d2')[0]).queryByText('Via group')).not.toBeInTheDocument()
    })

    it('sets the title under dir="auto", so any script reads in its own direction', () => {
      renderTable([doc('d1', { name: 'تقرير الميزانية السنوي.pdf' })])
      const link = within(row('shared-doc-d1')).getByRole('link')
      expect(link.closest('[dir="auto"]')).not.toBeNull()
    })

    it('holds the workspace name and the sharer name in bidi isolation', () => {
      renderTable([doc('d1', { workspaceName: 'الشؤون القانونية', sharedByName: 'سارة' })])
      const [name, by] = cellsOf('shared-doc-d1')
      expect(within(name).getByText('الشؤون القانونية').tagName).toBe('BDI')
      expect(within(by).getByText('سارة').closest('[dir="auto"]')).not.toBeNull()
    })
  })

  describe('a folder row', () => {
    it('is a link to its workspace, opened on the folder', () => {
      renderTable([folder('f1', { workspaceId: 'ws-9' })])
      const link = within(row('shared-folder-f1')).getByRole('link', { name: 'Folder f1' })
      expect(link).toHaveAttribute('data-to', '/workspaces/$workspaceId')
      expect(link).toHaveAttribute('data-params', JSON.stringify({ workspaceId: 'ws-9' }))
      expect(link).toHaveAttribute('data-search', JSON.stringify({ folder: 'f1' }))
    })

    it('says "Folder in <workspace>" under the name', () => {
      renderTable([folder('f1')])
      expect(cellsOf('shared-folder-f1')[0]).toHaveTextContent('Folder in Finance')
    })

    it('shows a dash for Shared by and for Your access (a folder share has neither)', () => {
      renderTable([folder('f1')])
      const [, by, access, date] = cellsOf('shared-folder-f1')
      expect(by).toHaveTextContent('—')
      expect(access).toHaveTextContent('—')
      expect(date).toHaveTextContent(formatDate('2026-10-20T09:00:00Z'))
    })

    it('adds "Via group" with the tooltip text for a group share', () => {
      renderTable([folder('f1', { via: 'group' })])
      const badge = within(cellsOf('shared-folder-f1')[0]).getByText('Via group')
      expect(badge.closest('[title]')).toHaveAttribute(
        'title',
        'You can see this because a group you belong to was granted access.',
      )
    })
  })

  describe('loading and empty', () => {
    it('draws five skeleton rows, marked busy, while loading', () => {
      renderTable([], true)
      const table = within(screen.getByTestId('shared-with-me-list')).getByRole('table')
      expect(table).toHaveAttribute('aria-busy', 'true')
      expect(within(table).getAllByRole('row')).toHaveLength(1 + 5) // header + 5
      expect(screen.queryByTestId('caller-empty')).not.toBeInTheDocument()
    })

    it('renders the caller\'s empty block when there are no rows', () => {
      renderTable([])
      expect(screen.getByTestId('caller-empty')).toBeInTheDocument()
    })
  })

  describe('in Arabic', () => {
    it('translates the columns, the level, the meta lines and "Via group"', async () => {
      i18n.addResourceBundle('ar', 'common', arCommon, true, true)
      await act(async () => {
        await i18n.changeLanguage('ar')
      })
      renderTable([doc('d1', { via: 'group' }), folder('f1')])
      const headers = within(screen.getByTestId('shared-with-me-list'))
        .getAllByRole('columnheader')
        .map((h) => h.textContent)
      expect(headers).toEqual(['الاسم', 'شاركه', 'صلاحيتك', 'تاريخ المشاركة'])
      const [docName, , docAccess] = cellsOf('shared-doc-d1')
      expect(docName).toHaveTextContent('في Legal')
      expect(docName).toHaveTextContent('عبر مجموعة')
      expect(docAccess).toHaveTextContent('يمكنك التعديل')
      expect(cellsOf('shared-folder-f1')[0]).toHaveTextContent('مجلد في Finance')
    })
  })

  describe.each(AXE_MODES)('axe (%s)', (mode) => {
    it('has no violations (documents, folders, a group share, a dash)', async () => {
      const { container } = render(
        inMode(
          <SharedTable
            items={[
              doc('d1', { via: 'group' }),
              doc('d2', { sharedByName: undefined, access: 'view' }),
              folder('f1', { via: 'group' }),
            ]}
            isLoading={false}
            emptyState={EMPTY}
          />,
          mode,
        ),
      )
      await expectNoAxeViolations(container)
    })
  })
})
