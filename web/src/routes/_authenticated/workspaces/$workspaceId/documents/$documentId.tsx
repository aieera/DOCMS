import { createFileRoute } from '@tanstack/react-router'

import { DocumentViewer } from '@/components/viewer/document/DocumentViewer'
import { parseViewerSearch } from '@/components/viewer/document/viewerSearch'

// The document viewer (SP4). The page, mode, copy and inspector tab are the link (`?page=4` from an
// Ask citation, `?tab=analysis` from "Ask about this file", `?doctype=note` for a new note); the
// viewer draws its own header, so the route takes the bare shell.
export const Route = createFileRoute('/_authenticated/workspaces/$workspaceId/documents/$documentId')({
  validateSearch: parseViewerSearch,
  staticData: { shell: 'bare' },
  component: function DocumentPage() {
    const { documentId, workspaceId } = Route.useParams()
    return <DocumentViewer documentId={documentId} workspaceId={workspaceId} />
  },
})
