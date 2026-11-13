// QA 2026-11-07: in Arabic the Notifications page was not translated at all. Its own words were
// hard-coded English and the rows are English sentences from the server (lib/notificationText).
import { screen } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import i18n from 'i18next'
import type { ComponentType, ReactNode } from 'react'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import arCommon from '../../../public/locales/ar/common.json'
import { server } from '@/test/mocks/server'
import { renderWithProviders } from '@/test/renderWithProviders'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ children }: { children: ReactNode }) => <a href="/settings/notifications">{children}</a>,
  useNavigate: () => vi.fn(),
  createFileRoute: () => (o: Record<string, unknown>) => ({ ...o, options: o }),
}))

import { Route } from '../_authenticated/notifications'

const Page = (Route as unknown as { options: { component: ComponentType } }).options.component

const now = new Date().toISOString()
const rows = [
  { id: 'n1', type: 'document.uploaded', title: 'Document uploaded', body: '"report.pdf" v1 is ready.', read: false, created_at: now, resource_type: 'document', resource_id: 'd1' },
  { id: 'n2', type: 'task.overdue', title: 'Task is overdue', body: 'Renew the lease', read: false, created_at: now, resource_type: 'task', resource_id: 't1' },
  { id: 'n3', type: 'workflow.step_assigned', title: 'Workflow task assigned', body: 'You have a new workflow task: Approval', read: true, created_at: '2020-01-01T00:00:00Z' },
]

describe('The Notifications page in Arabic', () => {
  beforeAll(async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.changeLanguage('ar')
  })
  afterAll(async () => {
    await i18n.changeLanguage('en')
  })
  beforeEach(() => {
    server.use(http.get('*/api/v1/notifications', () => HttpResponse.json({ items: rows, total: rows.length })))
  })

  it('has no English left but the document\'s name and the user\'s own words', async () => {
    const { container } = renderWithProviders(<Page />)
    const text = arCommon.notif_text.title.document_uploaded
    await screen.findByText(text)

    const shown = (container.textContent ?? '')
      .replace('report.pdf', '')
      .replace('Renew the lease', '')
      .replace('Approval', '')
    expect(shown).not.toMatch(/[A-Za-z]{2,}/)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(arCommon.notifications_menu.title)
    expect(screen.getByRole('region', { name: arCommon.notifications_page.group.today })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: new RegExp(arCommon.notifications_page.cat.task) })).toBeInTheDocument()
  })

  // QA 2026-11-07: "+971…" read "…971+" inside an Arabic sentence. The body is the server's text.
  it('holds a phone number in a notification body left to right', async () => {
    document.documentElement.setAttribute('dir', 'rtl')
    server.use(http.get('*/api/v1/notifications', () => HttpResponse.json({
      items: [{ id: 'n9', type: 'task.overdue', title: 'Task is overdue', body: 'اتصل بالمورد +971 55 808 6462', read: false, created_at: now, resource_type: 'task', resource_id: 't9' }],
      total: 1,
    })))
    renderWithProviders(<Page />)
    const row = await screen.findByTestId('notif-open-n9')
    expect(row.querySelector('bdi[dir="ltr"]')?.textContent).toBe('+971 55 808 6462')
    document.documentElement.removeAttribute('dir')
  })

  it('translates the labels a screen reader and a tooltip use', async () => {
    renderWithProviders(<Page />)
    await screen.findByText(arCommon.notif_text.title.document_uploaded)
    expect(screen.getByRole('navigation', { name: arCommon.notifications_page.filter_label })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: new RegExp('تأجيل إشعارات') }).length).toBeGreaterThan(0)
    expect(screen.getByTestId('notif-read-n1')).toHaveAttribute('title', arCommon.notifications_menu.mark_as_read)
  })
})
