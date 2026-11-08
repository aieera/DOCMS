import { initiateUpload, uploadToPresigned, completeUpload } from '@/api/upload'
import { createDocument, createVersion } from '@/api/documents'
import i18n from '@/i18n'

/**
 * Upload one file as a new document under (workspaceId, folderId), reusing the
 * standard pipeline: initiate → PUT → complete → createDocument → createVersion.
 * Because it goes through the same endpoints as a normal single upload, virus
 * scan / OCR / region_pin all apply automatically. Storage never hands back an
 * existing blob at initiate (DEC-12), so there is no skip-the-PUT path.
 *
 * The document row is created only AFTER the bytes are stored (QA SD-06):
 * this path had no rollback, so the old create-first order left an orphan
 * "No content" document behind every refused upload.
 */
export async function uploadFileToFolder(args: {
  file: File
  title: string
  workspaceId: string
  folderId?: string
  onProgress?: (pct: number) => void
}): Promise<{ documentId: string }> {
  const { file, title, workspaceId, folderId, onProgress } = args

  const session = await initiateUpload({
    filename: file.name,
    mime_type: file.type || 'application/octet-stream',
    size_bytes: file.size,
    workspace_id: workspaceId,
    folder_id: folderId,
  })

  await uploadToPresigned(session.presigned_put_url, file, onProgress)
  const completion = await completeUpload(session.upload_id)
  const blobId = (completion as { content_blob_id?: string } | null)?.content_blob_id
  if (!blobId) throw new Error(i18n.t('errors.upload_not_stored', { ns: 'common' }))

  const doc = await createDocument({ workspace_id: workspaceId, folder_id: folderId, title })
  await createVersion({ document_id: doc.id, content_blob_id: blobId, change_summary: 'initial' })
  return { documentId: doc.id }
}
