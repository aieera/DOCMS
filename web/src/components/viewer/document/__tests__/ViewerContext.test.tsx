// The viewer context and the helper every part's test renders through. The derivations asserted
// here are the ones `DocumentViewer` makes (Task 14): the helper is only as good as its likeness.

import { useDirection } from '@radix-ui/react-direction'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useRouter } from '@tanstack/react-router'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { canRerunOcr, deriveViewerAccess, useViewer, type ViewerContextValue } from '../ViewerContext'
import { PDF_CAPS, makeDoc, renderInViewer, type RenderInViewerOptions } from './viewerTestUtils'
import { typeCapsOf } from '../typeCaps'

/** Renders a probe and returns the context value it read. */
function contextOf(opts?: RenderInViewerOptions): ViewerContextValue {
  let seen: ViewerContextValue | undefined
  function Probe() {
    seen = useViewer()
    return null
  }
  renderInViewer(<Probe />, opts)
  if (!seen) throw new Error('the probe did not render')
  return seen
}

describe('deriveViewerAccess', () => {
  it('allows everything on a document that sent no permissions (the server enforces)', () => {
    expect(deriveViewerAccess({ lifecycle_state: 'draft' })).toEqual({
      isManager: false,
      canEdit: true,
      canShare: true,
      canDelete: true,
      onHold: false,
    })
    expect(deriveViewerAccess({ lifecycle_state: 'draft', permissions: {} })).toMatchObject({ canEdit: true, canShare: true, canDelete: true })
  })

  it('turns off exactly what the document says is off', () => {
    const base = { lifecycle_state: 'active' }
    expect(deriveViewerAccess({ ...base, permissions: { can_edit: false } })).toMatchObject({ canEdit: false, canShare: true, canDelete: true })
    expect(deriveViewerAccess({ ...base, permissions: { can_share: false } })).toMatchObject({ canEdit: true, canShare: false, canDelete: true })
    expect(deriveViewerAccess({ ...base, permissions: { can_delete: false } })).toMatchObject({ canEdit: true, canShare: true, canDelete: false })
    // `true` and a key the viewer does not read change nothing.
    expect(deriveViewerAccess({ ...base, permissions: { can_edit: true, can_view: false, can_admin: false } })).toMatchObject({
      canEdit: true,
      canShare: true,
      canDelete: true,
    })
  })

  it('holds under legal hold in either wire shape (PF-19), and under no other state', () => {
    expect(deriveViewerAccess({ lifecycle_state: 'legal_hold' }).onHold).toBe(true)
    expect(deriveViewerAccess({ lifecycle_state: 'LIFECYCLE_STATE_LEGAL_HOLD' }).onHold).toBe(true)
    for (const state of ['draft', 'in_review', 'active', 'LIFECYCLE_STATE_DRAFT', 'LIFECYCLE_STATE_UNSPECIFIED', '', 'legal_hold_released']) {
      expect(deriveViewerAccess({ lifecycle_state: state }).onHold, state).toBe(false)
    }
  })

  it('does not let the hold change what the permissions say (the hold is its own fact)', () => {
    expect(deriveViewerAccess({ lifecycle_state: 'legal_hold', permissions: { can_edit: true } })).toMatchObject({ onHold: true, canEdit: true })
  })

  it('makes managers of owner, admin and compliance_officer, and nobody else', () => {
    const doc = { lifecycle_state: 'active' }
    for (const role of ['owner', 'admin', 'compliance_officer']) expect(deriveViewerAccess(doc, role).isManager, role).toBe(true)
    for (const role of ['member', 'guest', 'viewer', '', null, undefined]) expect(deriveViewerAccess(doc, role).isManager, String(role)).toBe(false)
  })
})

// QA R1 re-review I-1: the server re-runs and corrects OCR (and reprocesses) only for the role owner,
// admin or compliance_officer (403 otherwise, checked first), with edit on the document (403), and
// outside a legal hold (423): services/document/internal/handler/ocr_handler.go rerun and correct.
// Edit and hold without the role offered members a control that answered 403.
describe('canRerunOcr', () => {
  const access = (role: string, over: { can_edit?: boolean; hold?: boolean } = {}) =>
    deriveViewerAccess(
      { lifecycle_state: over.hold ? 'legal_hold' : 'draft', permissions: { can_edit: over.can_edit ?? true } },
      role,
    )

  it('is the server\'s role set, with edit, outside a hold', () => {
    for (const role of ['owner', 'admin', 'compliance_officer']) expect(canRerunOcr(access(role)), role).toBe(true)
    for (const role of ['member', 'viewer', 'guest', 'api_key', '']) expect(canRerunOcr(access(role)), role).toBe(false)
  })

  it('needs edit on the document and no legal hold, whatever the role', () => {
    for (const role of ['owner', 'admin', 'compliance_officer']) {
      expect(canRerunOcr(access(role, { can_edit: false })), `${role} without edit`).toBe(false)
      expect(canRerunOcr(access(role, { hold: true })), `${role} under hold`).toBe(false)
    }
  })
})

describe('makeDoc', () => {
  it('is a PDF draft d1 in workspace ws-1, folder f-1, with version v1', () => {
    expect(makeDoc()).toMatchObject({
      id: 'd1',
      workspace_id: 'ws-1',
      folder_id: 'f-1',
      title: 'Master Services Agreement.pdf',
      mime_type: 'application/pdf',
      lifecycle_state: 'draft',
      current_version_id: 'v1',
    })
  })

  it('takes what the test cares about', () => {
    expect(makeDoc({ title: 'Other.pdf', lifecycle_state: 'active' })).toMatchObject({ title: 'Other.pdf', lifecycle_state: 'active' })
  })
})

describe('renderInViewer', () => {
  it('puts the UI on screen at once (the context is synchronous)', () => {
    renderInViewer(<p>hello</p>)
    expect(screen.getByText('hello')).toBeInTheDocument()
  })

  it('provides a PDF draft on page 1 in preview, with the panels open, to a member', () => {
    const value = contextOf()
    expect(value).toMatchObject({
      documentId: 'd1',
      workspaceId: 'ws-1',
      workspaceName: 'Contracts',
      versionId: 'v1',
      isManager: false,
      canEdit: true,
      canShare: true,
      canDelete: true,
      onHold: false,
      rootWidth: 1440,
      sectionWidth: 1440,
    })
    expect(value.caps).toEqual(PDF_CAPS)
    expect(value.state).toMatchObject({ page: 1, mode: 'preview', copy: undefined, tab: 'overview', zoom: 100, thumbs: true, inspector: true })
    expect(value.wm).toEqual({ status: 'none', pageCount: 0 })
    expect(value.presence).toEqual({ status: null, peers: [] })
    expect(value.embedded).toBeUndefined()
  })

  it('returns `set` and `requestMode` as the mocks the context carries', () => {
    let seen: ViewerContextValue | undefined
    function Probe() {
      seen = useViewer()
      return null
    }
    const { set, requestMode } = renderInViewer(<Probe />)
    expect(vi.isMockFunction(set)).toBe(true)
    expect(vi.isMockFunction(requestMode)).toBe(true)
    seen?.state.set({ page: 2 })
    seen?.requestMode('text')
    expect(set).toHaveBeenCalledWith({ page: 2 })
    expect(requestMode).toHaveBeenCalledWith('text')
  })

  it('lays state over the defaults', () => {
    const value = contextOf({ state: { page: 3, tab: 'analysis', thumbs: false } })
    expect(value.state).toMatchObject({ page: 3, mode: 'preview', tab: 'analysis', zoom: 100, thumbs: false })
  })

  it('wires the access derivation into the context: permissions, hold and role', () => {
    expect(contextOf({ doc: { permissions: { can_edit: false } }, role: 'admin' })).toMatchObject({ canEdit: false, canShare: true, isManager: true, onHold: false })
    expect(contextOf({ doc: { lifecycle_state: 'LIFECYCLE_STATE_LEGAL_HOLD' } }).onHold).toBe(true)
  })

  it('derives what the type offers from the document, unless told', () => {
    expect(contextOf({ doc: { mime_type: 'video/mp4' } }).caps).toEqual(typeCapsOf('video/mp4'))
    expect(contextOf({ doc: { mime_type: 'image/png', current_version_id: undefined } })).toMatchObject({
      versionId: undefined,
      caps: { canvas: 'empty' },
    })
    const caps = typeCapsOf('audio/mpeg')
    expect(contextOf({ caps }).caps).toBe(caps)
  })

  it('shows the copy the watermark status allows (the rule of resolveCopy)', () => {
    expect(contextOf({ wm: { status: 'loading' } }).copy).toBeNull()
    expect(contextOf({ wm: { status: 'none' } }).copy).toBe('original')
    expect(contextOf({ wm: { status: 'ready', pageCount: 3 } }).copy).toBe('watermarked')
    expect(contextOf({ wm: { status: 'ready', pageCount: 3 }, state: { copy: 'original' } }).copy).toBe('original')
    expect(contextOf({ wm: { status: 'failed' }, state: { copy: 'watermarked' } }).copy).toBe('original')
    expect(contextOf({ copy: 'watermarked' }).copy).toBe('watermarked')
  })

  it('carries presence, widths and the embedded host as given', () => {
    const onClose = vi.fn()
    const value = contextOf({
      presence: { status: 'connected', peers: [{ id: 'u-2', name: 'Lee' }] },
      rootWidth: 800,
      sectionWidth: 420,
      embedded: { onClose },
    })
    expect(value.presence).toEqual({ status: 'connected', peers: [{ id: 'u-2', name: 'Lee' }] })
    expect(value).toMatchObject({ rootWidth: 800, sectionWidth: 420 })
    value.embedded?.onClose()
    expect(onClose).toHaveBeenCalled()
  })

  it('gives a wide viewer a wide section, and a narrow one a narrow one', () => {
    expect(contextOf({ rootWidth: 700 })).toMatchObject({ rootWidth: 700, sectionWidth: 700 })
  })

  it('gives the part a router: links resolve', () => {
    renderInViewer(
      <Link to="/workspaces/$workspaceId" params={{ workspaceId: 'ws-1' }} search={{ folder: 'f-1' } as never}>
        back
      </Link>,
    )
    expect(screen.getByRole('link', { name: 'back' })).toHaveAttribute('href', '/workspaces/ws-1?folder=f-1')
  })

  it('reads left to right unless told, and tells Radix when it is right to left', () => {
    let seen = ''
    function Direction() {
      seen = useDirection()
      return null
    }
    renderInViewer(<Direction />)
    expect(seen).toBe('ltr')
    renderInViewer(<Direction />, { dir: 'rtl' })
    expect(seen).toBe('rtl')
  })

  it('gives the part the QueryClient it returns, and keeps the providers on rerender', () => {
    let seen: unknown
    function Probe() {
      seen = useQueryClient()
      return <p>{useViewer().doc.title}</p>
    }
    const { client, rerender } = renderInViewer(<p>one</p>)
    rerender(<Probe />)
    expect(screen.getByText('Master Services Agreement.pdf')).toBeInTheDocument()
    expect(seen).toBe(client)
  })

  describe('window.scrollTo', () => {
    it('is stubbed while the test runs, and a clicked Link navigates without a jsdom error', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      let router: ReturnType<typeof useRouter> | undefined
      function Probe() {
        router = useRouter()
        return (
          <Link to="/workspaces/$workspaceId" params={{ workspaceId: 'ws-9' }}>
            elsewhere
          </Link>
        )
      }
      renderInViewer(<Probe />)
      expect(vi.isMockFunction(window.scrollTo)).toBe(true)
      await userEvent.setup().click(screen.getByRole('link', { name: 'elsewhere' }))
      await waitFor(() => expect(router?.state.location.pathname).toBe('/workspaces/ws-9'))
      expect(error).not.toHaveBeenCalled()
      error.mockRestore()
    })

    // Relies on the test above running first in this file (tests in a file run in order).
    it('is restored when the test is over', () => {
      expect(vi.isMockFunction(window.scrollTo)).toBe(false)
    })
  })
})
