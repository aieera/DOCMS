import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { getDocument } from '@/api/documents'
import { getRequest } from '@/api/signatures'
import { useAuthStore } from '@/store/authStore'
import type { Notification } from '@/types/api'

/**
 * Opens what a notification is about, for the bell's menu and the notifications page alike.
 *
 * A notification carries only its resource's own id, and the document page's address also needs
 * the workspace, so a document is read first to learn it. Doing that here rather than adding the
 * workspace to the notification means the ones already in people's inboxes work too. A document
 * that is gone, or that the reader can no longer see, is reported where they are.
 *
 * A signing invitation names the request (services/signature): it opens the signing page as the
 * reader's own pending signer on it, which needs no link token since the session is theirs, and
 * the document once they have nothing left to sign there.
 */
export function useOpenNotification() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { t } = useTranslation('common')

  return useCallback(
    async (n: Notification) => {
      const openDocument = async (documentId: string) => {
        let workspaceId: string | undefined
        try {
          const doc = await queryClient.fetchQuery({
            queryKey: ['document', documentId],
            // This reports the failure itself, so the client's generic toast stays off.
            queryFn: () => getDocument(documentId, { suppressErrorToast: true }),
            staleTime: 60_000,
          })
          workspaceId = doc.workspace_id
        } catch {
          workspaceId = undefined
        }
        if (!workspaceId) {
          toast.error(t('notifications_menu.document_unavailable'))
          return
        }
        await navigate({
          to: '/workspaces/$workspaceId/documents/$documentId',
          params: { workspaceId, documentId },
        })
      }
      if (n.resource_type === 'document' && n.resource_id) {
        await openDocument(n.resource_id)
        return
      }
      if (n.resource_type === 'signature_request' && n.resource_id) {
        const requestId = n.resource_id
        let request
        try {
          request = await queryClient.fetchQuery({
            queryKey: ['signature-request', requestId],
            queryFn: () => getRequest(requestId, { suppressErrorToast: true }),
            staleTime: 0,
          })
        } catch {
          toast.error(t('notifications_menu.signature_unavailable'))
          return
        }
        const me = useAuthStore.getState().user?.email?.trim().toLowerCase()
        const mine = me
          ? request.signers.find(
              (s) => s.status !== 'signed' && s.status !== 'declined' && s.email.trim().toLowerCase() === me,
            )
          : undefined
        if (mine?.id) {
          await navigate({ to: '/sign/$requestId/$signerId', params: { requestId, signerId: mine.id } })
          return
        }
        await openDocument(request.document_id)
        return
      }
      if (n.resource_type === 'task' && n.resource_id) {
        await navigate({ to: '/tasks' })
        return
      }
      await navigate({ to: '/notifications' })
    },
    [navigate, queryClient, t],
  )
}
