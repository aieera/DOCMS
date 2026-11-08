// The viewer before it has a document (Task 14, fix round 1): the skeleton and the error pages, on
// the full page (an h1, the way back to the workspace) and in Quick look (the dialog's h1, Close in
// place of the way back, so the explorer behind keeps its folder).
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

import { viewerErrorKind } from '../viewerErrors'
import { ViewerError, ViewerSkeleton } from '../ViewerStates'
import { renderInViewer } from './viewerTestUtils'

const retry = () => {}

describe('<ViewerSkeleton>', () => {
  it('says what is loading, and draws the rest for the eye only', () => {
    renderInViewer(<ViewerSkeleton />)
    expect(screen.getByRole('status')).toHaveTextContent('Loading document…')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('keeps Close in Quick look, so the dialog can be left while the document loads', async () => {
    const onClose = vi.fn()
    renderInViewer(<ViewerSkeleton embedded={{ onClose }} />)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Close document' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('document-viewer-modal-close')).toBeInTheDocument()
  })

  it.each([undefined, { onClose: () => {} }])('has no axe violations (embedded: %o)', async (embedded) => {
    for (const mode of AXE_MODES) {
      const r = renderInViewer(inMode(<ViewerSkeleton embedded={embedded} />, mode))
      await expectNoAxeViolations(r.container)
      r.unmount()
    }
  })
})

describe('<ViewerError>', () => {
  it.each([
    ['not_found', 'Document not found'],
    ['forbidden', "You don't have access to this document"],
  ] as const)('on the full page, %s is the page heading (h1) with the way back', (kind, title) => {
    renderInViewer(<ViewerError kind={kind} workspaceId="ws-1" onRetry={retry} />)
    expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to workspace' })).toHaveAttribute('href', '/workspaces/ws-1')
    expect(screen.queryByRole('button', { name: 'Close document' })).not.toBeInTheDocument()
  })

  it.each([
    ['not_found', 'Document not found'],
    ['forbidden', "You don't have access to this document"],
  ] as const)('in Quick look, %s is the dialog\'s h1 with Close and no way back', async (kind, title) => {
    const onClose = vi.fn()
    renderInViewer(<ViewerError kind={kind} workspaceId="ws-1" onRetry={retry} embedded={{ onClose }} />)
    // The dialog's outline is its own (the page behind is hidden): its first heading is an h1, as
    // the loaded viewer's title is (C-M-12).
    expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Back to workspace' })).not.toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Close document' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('offers Retry for a failure that may pass, under an h1 on the full page, and the way back', async () => {
    const onRetry = vi.fn()
    renderInViewer(<ViewerError kind="other" workspaceId="ws-1" onRetry={onRetry} />)
    expect(screen.getByRole('heading', { level: 1, name: 'Document viewer' })).toBeInTheDocument()
    // The bare shell has no rail or top bar: without this link the page is a dead end (C-M-5).
    expect(screen.getByRole('link', { name: 'Back to workspace' })).toHaveAttribute('href', '/workspaces/ws-1')
    expect(screen.getByText("The document couldn't be loaded.")).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('offers Retry and Close in Quick look, without a page heading', () => {
    renderInViewer(<ViewerError kind="other" workspaceId="ws-1" onRetry={retry} embedded={{ onClose: () => {} }} />)
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Close document' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Back to workspace' })).not.toBeInTheDocument()
  })

  it.each(['not_found', 'forbidden', 'other'] as const)('has no axe violations (%s, full page and Quick look)', async (kind) => {
    for (const embedded of [undefined, { onClose: () => {} }]) {
      for (const mode of AXE_MODES) {
        const r = renderInViewer(inMode(<ViewerError kind={kind} workspaceId="ws-1" onRetry={retry} embedded={embedded} />, mode))
        await expectNoAxeViolations(r.container)
        r.unmount()
      }
    }
  })
})

describe('viewerErrorKind', () => {
  it('reads 404 and 403 from the response; anything else may pass', () => {
    expect(viewerErrorKind({ response: { status: 404 } })).toBe('not_found')
    expect(viewerErrorKind({ response: { status: 403 } })).toBe('forbidden')
    expect(viewerErrorKind({ response: { status: 503 } })).toBe('other')
    expect(viewerErrorKind(new Error('Network Error'))).toBe('other')
    expect(viewerErrorKind(null)).toBe('other')
  })
})
