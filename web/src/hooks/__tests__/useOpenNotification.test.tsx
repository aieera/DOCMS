import { act, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useAuthStore } from '@/store/authStore'
import type { Notification, User } from '@/types/api'
import { useOpenNotification } from '../useOpenNotification'

const { navigate, getDocument, getRequest, toastError } = vi.hoisted(() => ({
  navigate: vi.fn(),
  getDocument: vi.fn(),
  getRequest: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate }))
vi.mock('@/api/documents', () => ({ getDocument }))
vi.mock('@/api/signatures', () => ({ getRequest }))
vi.mock('sonner', () => ({ toast: { error: toastError } }))

const DOCUMENT_ID = '11111111-1111-4111-8111-111111111111'
const WORKSPACE_ID = '22222222-2222-4222-8222-222222222222'

const notification = (over: Partial<Notification>) => ({ id: 'n1', ...over }) as Notification

function open(n: Notification) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const { result } = renderHook(() => useOpenNotification(), { wrapper })
  return act(() => result.current(n))
}

describe('useOpenNotification', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('opens a document on its own page, not in search', async () => {
    getDocument.mockResolvedValue({ id: DOCUMENT_ID, workspace_id: WORKSPACE_ID })

    await open(notification({ resource_type: 'document', resource_id: DOCUMENT_ID }))

    expect(getDocument).toHaveBeenCalledWith(DOCUMENT_ID, { suppressErrorToast: true })
    expect(navigate).toHaveBeenCalledExactlyOnceWith({
      to: '/workspaces/$workspaceId/documents/$documentId',
      params: { workspaceId: WORKSPACE_ID, documentId: DOCUMENT_ID },
    })
  })

  it('says so and stays put when the document cannot be opened', async () => {
    getDocument.mockRejectedValue(new Error('404'))

    await open(notification({ resource_type: 'document', resource_id: DOCUMENT_ID }))

    expect(toastError).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/could not be opened/i))
    expect(navigate).not.toHaveBeenCalled()
  })

  it('does not treat a document missing its workspace as openable', async () => {
    getDocument.mockResolvedValue({ id: DOCUMENT_ID })

    await open(notification({ resource_type: 'document', resource_id: DOCUMENT_ID }))

    expect(toastError).toHaveBeenCalledOnce()
    expect(navigate).not.toHaveBeenCalled()
  })

  // services/signature: an invitation links to the request; the signing page
  // is the reader's own signer row on it (no token: the session is theirs).
  describe('a signing invitation', () => {
    const REQUEST_ID = '33333333-3333-4333-8333-333333333333'
    const request = {
      id: REQUEST_ID, document_id: DOCUMENT_ID,
      signers: [
        { id: 'sg-done', email: 'me@x.test', status: 'signed' },
        { id: 'sg-other', email: 'other@x.test', status: 'pending' },
        { id: 'sg-me', email: 'Me@X.test', status: 'pending' },
      ],
    }
    beforeEach(() => {
      useAuthStore.setState({ user: { id: 'u-1', email: 'me@x.test' } as User })
      getRequest.mockResolvedValue(request)
      getDocument.mockResolvedValue({ id: DOCUMENT_ID, workspace_id: WORKSPACE_ID })
    })

    it('opens the signing page as the reader\'s pending signer', async () => {
      await open(notification({ resource_type: 'signature_request', resource_id: REQUEST_ID }))

      expect(getRequest).toHaveBeenCalledWith(REQUEST_ID, { suppressErrorToast: true })
      expect(navigate).toHaveBeenCalledExactlyOnceWith({
        to: '/sign/$requestId/$signerId',
        params: { requestId: REQUEST_ID, signerId: 'sg-me' },
      })
    })

    it('opens the document once the reader has nothing left to sign', async () => {
      useAuthStore.setState({ user: { id: 'u-2', email: 'someone@x.test' } as User })

      await open(notification({ resource_type: 'signature_request', resource_id: REQUEST_ID }))

      expect(navigate).toHaveBeenCalledExactlyOnceWith({
        to: '/workspaces/$workspaceId/documents/$documentId',
        params: { workspaceId: WORKSPACE_ID, documentId: DOCUMENT_ID },
      })
    })

    it('says so when the request cannot be read', async () => {
      getRequest.mockRejectedValue(new Error('404'))

      await open(notification({ resource_type: 'signature_request', resource_id: REQUEST_ID }))

      expect(toastError).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/signature request could not be opened/i))
      expect(navigate).not.toHaveBeenCalled()
    })
  })

  it('sends a task to the tasks page', async () => {
    await open(notification({ resource_type: 'task', resource_id: 'task-1' }))

    expect(navigate).toHaveBeenCalledExactlyOnceWith({ to: '/tasks' })
    expect(getDocument).not.toHaveBeenCalled()
  })

  it.each([
    ['a document with no id', { resource_type: 'document' }],
    ['another kind of notification', { resource_type: 'comment', resource_id: 'c1' }],
    ['a notification about nothing', {}],
  ])('sends %s to the notifications page', async (_name, over) => {
    await open(notification(over))

    expect(navigate).toHaveBeenCalledExactlyOnceWith({ to: '/notifications' })
    expect(getDocument).not.toHaveBeenCalled()
  })
})
