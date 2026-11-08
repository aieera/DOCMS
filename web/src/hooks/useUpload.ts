import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useShallow } from 'zustand/react/shallow'
import { useUploadStore } from '@/store/uploadStore'
import { initiateUpload, uploadToPresigned, completeUpload } from '@/api/upload'
import { findNameConflict, type NameConflict } from './uploadConflicts'
import { createDocument, createVersion, deleteDocument, findDuplicateDocuments, getDocument } from '@/api/documents'
import { getFolders, createFolder } from '@/api/workspaces'
import { findRootFolder } from '@/lib/rootFolder'
import { sendFilingFeedback } from '@/api/predictiveFiling'
import { sha256HexOfFile } from '@/lib/hash'
import { randomId } from '@/lib/id'
import { shortFileName } from '@/lib/uploadNames'
import { invalidateDocuments, invalidateNotifications } from './queryInvalidation'
import type { FilingDecision } from '@/components/documents/FilingSuggestionPanel'
import { toast } from 'sonner'
import i18n from '@/i18n'
import { isolate } from '@/lib/bidi'
import { formatNumber } from '@/lib/formatters'
import { readErrorMessage } from '@/api/client'
import type { Document } from '@/types/api'

// Mirrors services/storage/internal/scanner/mimecheck.go ExecutableMIMEBlocklist
const BLOCKED_MIME_TYPES = new Set([
  'application/x-msdownload',
  'application/x-executable',
  'application/x-dosexec',
  'application/vnd.microsoft.portable-executable',
  'application/x-msdos-program',
  'application/x-ms-installer',
  'application/x-ms-shortcut',
  'application/x-bat',
  'application/x-sh',
  'application/x-python-code',
  'application/vnd.ms-cab-compressed',
])

// Mirrors services/storage/internal/scanner/mimecheck.go ExecutableExtensions
const BLOCKED_EXTENSIONS = new Set([
  '.exe', '.bat', '.cmd', '.sh', '.ps1', '.com', '.scr',
  '.pif', '.msi', '.dll', '.sys', '.vbs', '.js', '.jar', '.app',
])

// The upload flow reports every failure itself ("<file> — <reason>"), so the client's generic
// per-request toast stays off for the calls it makes after initiate (SD-08).
const QUIET = { suppressErrorToast: true }

// Default ceiling from services/storage/internal/service/service.go (5 GiB)
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024 * 1024

export function preflightFile(file: File): string | null {
  if (file.size > MAX_UPLOAD_BYTES) {
    const gb = formatNumber(file.size / (1024 ** 3), { minimumFractionDigits: 1, maximumFractionDigits: 1 })
    return i18n.t('upload.err_size', { gb })
  }
  if (file.type && BLOCKED_MIME_TYPES.has(file.type)) {
    return i18n.t('upload.err_type')
  }
  const dotIdx = file.name.lastIndexOf('.')
  if (dotIdx >= 0) {
    const ext = file.name.slice(dotIdx).toLowerCase()
    if (BLOCKED_EXTENSIONS.has(ext)) {
      return i18n.t('upload.err_ext', { ext: isolate(ext) })
    }
  }
  // SD-06: the server refuses zero-byte uploads anyway (size_bytes must
  // be > 0) — catching it here means no API round-trip, a human message
  // instead of a gRPC code, and no document row to roll back. Checked
  // last so a blocked type is reported as blocked, not merely empty.
  if (file.size === 0) {
    return i18n.t('upload.err_empty')
  }
  return null
}

// Full upload flow:
//   1. InitiateUpload          → upload_session + presigned PUT URL
//   2. PUT to presigned URL    → bytes land in MinIO
//   3. CompleteUpload          → content_blob row + scan + return blob_id
//   4. CreateDocument          → documents row
//   5. CreateVersion           → links blob_id to documents row
//
// CreateDocument used to run FIRST; every refused upload (zero-byte,
// virus-positive, policy) then rolled its row back into Trash, leaving a
// phantom entry for a file the user was told had failed (QA SD-06). The
// row is now created only after the bytes are stored, so refusals leave
// nothing behind. Default title is the filename; description blank;
// tags empty. The UI can grow a "rename / metadata" pre-upload dialog
// later.
export function useUpload(workspaceId?: string, folderId?: string) {
  // Only the actions: they never change, so a progress tick (a new `uploads` map) does not re-render
  // the component that uploads. Asking the store for everything would re-render it on every tick.
  const { addUpload, updateProgress, setStatus, requestDuplicateDecision, requestNameConflictDecision } =
    useUploadStore(
      useShallow((s) => ({
        addUpload: s.addUpload,
        updateProgress: s.updateProgress,
        setStatus: s.setStatus,
        requestDuplicateDecision: s.requestDuplicateDecision,
        requestNameConflictDecision: s.requestNameConflictDecision,
      })),
    )
  const qc = useQueryClient()

  // Everything a completed upload makes stale, in one place.
  //
  // invalidateDocuments covers the document lists (bare ['documents']
  // is the only prefix that also reaches ['documents','infinite',…]),
  // the per-folder document_count / child_folder_count on the folder
  // cards, the breadcrumb's current-folder detail, and the workspace
  // summary at the top of the page.
  //
  // BUG-10: the notification surfaces were missing. The backend emits
  // a document.uploaded notification, so the topbar/dashboard unread
  // badge and the dashboard's Recent activity list are both stale the
  // moment an upload lands — that is exactly the reported "badge stuck
  // at 17 until a full reload, then 18".
  const refreshAfterUpload = useCallback(async () => {
    await invalidateDocuments(qc, { workspaceId, folderId })
    await invalidateNotifications(qc)
  }, [qc, workspaceId, folderId])

  // The part of every upload that touches only the bytes, shared by uploadFiles and uploadVersion:
  // initiate (server-side content validation), PUT to the presigned URL, complete (scan + persist
  // the blob). Returns the blob id; throws, with nothing created, when any step refuses. `sha256`
  // is computed by the caller (uploadFiles needs it earlier, for the duplicate prompt): initiate
  // gets it, and complete uses it to verify the stored bytes.
  const storeBlob = useCallback(async (
    file: File,
    target: { workspaceId: string; folderId?: string },
    rowId: string,
    sha256: string | null,
  ): Promise<string> => {
    // This runs BEFORE any document row exists (SD-06): initiate carries the server-side content
    // validation (size > 0, policy check), so a refused upload fails here with nothing created.
    const session = await initiateUpload({
      filename: file.name,
      mime_type: file.type || 'application/octet-stream',
      size_bytes: file.size,
      ...(sha256 ? { sha256_hash: sha256 } : {}),
      workspace_id: target.workspaceId,
      folder_id: target.folderId,
    })
    // PUT the bytes. Always — storage never hands back an existing blob at initiate (DEC-12), so
    // there is no skip-the-PUT dedup path.
    setStatus(rowId, 'uploading')
    await uploadToPresigned(session.presigned_put_url, file, (pct) => updateProgress(rowId, pct))
    // Complete the upload (scan + persist blob). The client hash lets the server verify that the
    // uploaded bytes match.
    const completion = await completeUpload(session.upload_id, sha256 ?? undefined)
    const blobID = (completion as { content_blob_id?: string } | null)?.content_blob_id
    if (!blobID) {
      throw new Error(i18n.t('errors.upload_not_stored', { ns: 'common' }))
    }
    return blobID
  }, [updateProgress, setStatus])

  // ADR 0102 — optional per-file filing decisions from
  // UploadReviewDialog. Same length & index as `files` when supplied;
  // a null entry means "no prediction available for this file, use
  // defaults". `useUpload` applies the decision to CreateDocument
  // (folder_id + tags) and POSTs sendFilingFeedback after a
  // successful upload so the training corpus grows on every batch.
  //
  // `onComplete` is the post-upload enrichment hook: fires once per
  // file as soon as createVersion succeeds, with the new document id.
  // Fire-and-forget — useUpload does not await it, so the next file
  // can start uploading while the caller (e.g. the enrichment dialog
  // queue on the workspace page) does its own bookkeeping.
  const uploadFiles = useCallback(async (
    files: File[],
    decisions?: (FilingDecision | null)[],
    onComplete?: (file: File, docId: string) => void,
  ) => {
    if (!workspaceId) {
      toast.error(i18n.t('upload.pick_workspace'))
      return
    }
    // Resolve target folder once for the batch. The CreateDocument
    // endpoint requires a non-nil folder_id even at workspace root.
    // Workspaces created post backend-fix auto-get a "Root" folder;
    // legacy workspaces don't, so fall back to creating one if the
    // workspace has none yet. Caching at the batch level means we
    // don't query for every file in the batch.
    let resolvedFolderId = folderId
    if (!resolvedFolderId) {
      try {
        const folders = await getFolders(workspaceId)
        const folderList = folders as unknown as { id: string; name: string; parent_folder_id?: string | null; parent_id?: string | null; created_at?: string }[]
        // Deterministic root pick shared with the workspace browser — the
        // old first-parentless-match could file a root upload into an
        // arbitrary sibling folder.
        const root = findRootFolder(folderList)
        if (root) {
          resolvedFolderId = root.id
        } else if (folderList.length === 0) {
          // Legacy workspace with no folders — auto-create the root
          // so the upload can proceed. Best-effort: if creation fails
          // (permission, race), we surface the original error from
          // createDocument below.
          try {
            const created = await createFolder(workspaceId, 'Root')
            resolvedFolderId = (created as unknown as { id: string }).id
          } catch {
            // fall through; createDocument will surface a clearer error
          }
        }
      } catch {
        // fall through; createDocument will surface a clearer error
      }
    }
    if (!resolvedFolderId) {
      toast.error(i18n.t('upload.no_folder'))
      return
    }
    for (let i = 0; i < files.length; i++) {
      const file = files[i]
      // The file as a toast names it. The whole name stays on its row in the upload panel.
      const label = isolate(shortFileName(file.name))

      // Reject files that violate backend upload limits before touching the server.
      const preflightError = preflightFile(file)
      if (preflightError) {
        const failId = randomId()
        addUpload({ id: failId, file, progress: 0, status: 'pending' })
        setStatus(failId, 'failed', preflightError)
        toast.error(i18n.t('upload.file_failed', { file: label, reason: preflightError }))
        continue
      }

      const id = randomId()
      addUpload({ id, file, progress: 0, status: 'pending' })

      // ADR 0102: pull the per-file decision (if any). The decision
      // can override target folder (finalFolderId) and stamp initial
      // tags (finalTags). Classification feeds the feedback row but
      // doesn't currently set a column on documents — Phase 2 wires a
      // `document_class` column once the intelligence service's
      // post-OCR refinement also writes there.
      const decision = decisions?.[i] ?? null
      const targetFolderId =
        decision?.folderAccepted && decision.finalFolderId
          ? decision.finalFolderId
          : resolvedFolderId
      const initialTags = decision?.finalTags ?? []

      // BUG-C2 rollback bookkeeping: track the document row we create
      // in step 1 so we can delete it if any later step throws. Without
      // this, a failed upload leaves an orphan row visible in the UI
      // with no content. The cleanup is best-effort — if delete fails
      // (network, race), we log but still surface the ORIGINAL upload
      // error to the user, not the cleanup error.
      let createdDocId: string | null = null

      try {
        // Step 0: content hash. Drives the pre-upload duplicate prompt and
        // lets complete verify the stored bytes. Null for very large files
        // or insecure contexts — those fall back to the no-hash path.
        const sha256 = await sha256HexOfFile(file)

        // Step 0b: look for a collision before anything is stored or created, and let the user
        // decide. A document with this NAME already in the target folder (QA 2026-11-04 #13) asks
        // for a new version / keep both / skip; failing that, an exact-CONTENT duplicate (same
        // SHA-256 in the workspace) asks to skip or upload anyway. At most one question per file.
        // Both lookups are best-effort: a failed one must not block uploads, so its error is
        // swallowed and the upload proceeds.
        let conflict: NameConflict | null = null
        try {
          conflict = await findNameConflict(workspaceId, targetFolderId, file.name)
        } catch (e) {
          console.warn('name check failed; proceeding with upload', e)
        }

        let documentTitle = file.name
        let versionOfDocumentId: string | null = null
        if (conflict) {
          const { existing, suggestedName } = conflict
          // Is the document that holds the name also byte-identical? Only worth saying when known.
          let sameContent = false
          if (sha256) {
            try {
              const dups = await findDuplicateDocuments(sha256, workspaceId)
              sameContent = dups.some((d) => d.document_id === existing.document_id)
            } catch (e) {
              console.warn('duplicate check failed; proceeding without it', e)
            }
          }
          setStatus(id, 'waiting')
          const choice = await requestNameConflictDecision(file.name, { existing, suggestedName, sameContent })
          if (choice === 'skip') {
            setStatus(id, 'skipped')
            toast.info(i18n.t('upload.file_skipped', { file: label }))
            continue
          }
          setStatus(id, 'pending')
          if (choice === 'keep_both') documentTitle = suggestedName
          else versionOfDocumentId = existing.document_id
        } else if (sha256) {
          try {
            const dups = await findDuplicateDocuments(sha256, workspaceId)
            if (dups.length > 0) {
              setStatus(id, 'waiting')
              const proceed = await requestDuplicateDecision(file.name, dups)
              if (!proceed) {
                setStatus(id, 'skipped')
                toast.info(i18n.t('upload.file_skipped', { file: label }))
                continue
              }
              setStatus(id, 'pending')
            }
          } catch (e) {
            console.warn('duplicate check failed; proceeding with upload', e)
          }
        }

        // Steps 1-3: initiate, PUT, complete. BUG-C3: pass the SAME resolved folder id that
        // createDocument (below) uses (targetFolderId), not the raw `folderId` prop — the
        // documents row and the storage upload session must agree on folder context.
        const blobID = await storeBlob(file, { workspaceId, folderId: targetFolderId }, id, sha256)

        // "Upload as new version": the bytes become the newest version of the document that holds
        // the name. No row is created, so there is nothing to roll back (the catch below only
        // deletes a row this loop made), and the enrichment/filing hooks, which are for new
        // documents, are skipped.
        if (versionOfDocumentId) {
          await createVersion({
            document_id: versionOfDocumentId,
            content_blob_id: blobID,
            change_summary: file.name,
          }, QUIET)
          setStatus(id, 'completed')
          toast.success(i18n.t('upload.version_done', { file: label }))
          await Promise.all([
            qc.invalidateQueries({ queryKey: ['versions', versionOfDocumentId] }),
            qc.invalidateQueries({ queryKey: ['document', versionOfDocumentId] }),
            refreshAfterUpload(),
          ])
          continue
        }

        // Step 4: create the document row — only now that the bytes are
        // safely stored (SD-06). Everything that can refuse an upload
        // (validation, scan) is behind us, so a refused upload leaves no
        // row to roll back into Trash.
        const doc = await createDocument(
          {
            workspace_id: workspaceId,
            folder_id: targetFolderId,
            title: documentTitle,
            tags: initialTags,
          },
          QUIET,
        )
        createdDocId = doc.id

        // Step 5: link the blob to the document.
        await createVersion({
          document_id: doc.id,
          content_blob_id: blobID,
          change_summary: 'initial',
        }, QUIET)

        setStatus(id, 'completed')
        toast.success(
          documentTitle === file.name
            ? i18n.t('upload.file_done', { file: label })
            : i18n.t('upload.kept_both_done', { file: label, name: isolate(shortFileName(documentTitle)) }),
        )
        await refreshAfterUpload()
        onComplete?.(file, doc.id)

        // ADR 0102 — record the filing decision for the training
        // corpus. Best-effort: a feedback failure must not break the
        // upload UX, so we swallow the error and only log it.
        if (decision) {
          try {
            await sendFilingFeedback({
              prediction_id:         decision.predictionId,
              class_accepted:        decision.classAccepted,
              folder_accepted:       decision.folderAccepted,
              tags_accepted:         decision.tagsAccepted,
              tags_rejected:         decision.tagsRejected,
              final_class:           decision.finalClass,
              final_folder_id:       decision.finalFolderId,
              final_tags:            decision.finalTags,
              predicted_class:       decision.predictedClass,
              predicted_class_score: decision.predictedClassScore,
              predicted_folder_id:   decision.predictedFolderId,
              predicted_folder_score: decision.predictedFolderScore,
              predicted_tags:        decision.predictedTags,
              filename:              file.name,
              mime_type:             file.type || 'application/octet-stream',
              workspace_id:          workspaceId,
            })
          } catch (e) {
            console.warn('filing feedback failed', e)
          }
        }
      } catch (e) {
        // Detail comes from axios's response interceptor (toast already
        // surfaced the field error). Persist the underlying message on
        // the upload row so the user can see it after the toast fades.
        // readErrorMessage humanizes backend status codes; the raw
        // response chain surfaced "INVALID_ARGUMENT: must be > 0"
        // verbatim (QA SD-08).
        const detail = readErrorMessage(e) ?? (e as Error).message ?? String(e)
        // BUG-C2: roll back the document row created in step 1 so the
        // workspace doesn't accumulate orphan rows ("No content"
        // badges) every time an upload fails partway. Best-effort:
        // we swallow cleanup errors and log to console so the toast
        // / status keeps surfacing the ORIGINAL upload failure — the
        // user cares about why their upload didn't go through, not
        // why our cleanup also didn't go through.
        if (createdDocId) {
          try {
            await deleteDocument(createdDocId)
          } catch (cleanupErr) {
            console.warn('upload rollback: deleteDocument failed', {
              documentId: createdDocId,
              originalError: detail,
              cleanupError: cleanupErr,
            })
          }
        }
        setStatus(id, 'failed', detail)
        toast.error(i18n.t('upload.file_failed', { file: label, reason: detail }))
      }
    }
  }, [workspaceId, folderId, qc, addUpload, setStatus, requestDuplicateDecision, requestNameConflictDecision, refreshAfterUpload, storeBlob])

  // A new version of a document that already exists (the explorer's "Upload new version").
  //
  // The document is the target, so the bytes go to ITS workspace and folder, whatever this hook was
  // built with: the document comes from the cache when the page already has it (a minute's grace),
  // else from the server. The same order as above (store the bytes, then link them), minus the
  // step that creates a row: no document is created here, so there is none to roll back, and a
  // failure never deletes the document the version was meant for. Never rejects: a refusal or a
  // failure is a toast and a failed row in the upload tray.
  const uploadVersion = useCallback(async (file: File, documentId: string): Promise<void> => {
    const refusal = preflightFile(file)
    if (refusal) {
      toast.error(refusal)
      return
    }

    let doc: Document
    try {
      doc = await qc.fetchQuery({
        queryKey: ['document', documentId],
        // This hook reports the failure itself, so the client's generic toast stays off.
        queryFn: () => getDocument(documentId, { suppressErrorToast: true }),
        staleTime: 60_000,
      })
    } catch (e) {
      toast.error(readErrorMessage(e) ?? (e as Error).message ?? String(e))
      return
    }

    const id = randomId()
    addUpload({ id, file, progress: 0, status: 'pending' })
    try {
      const sha256 = await sha256HexOfFile(file)
      const blobID = await storeBlob(file, { workspaceId: doc.workspace_id, folderId: doc.folder_id }, id, sha256)
      await createVersion({ document_id: documentId, content_blob_id: blobID, change_summary: file.name }, QUIET)
      setStatus(id, 'completed')
    } catch (e) {
      const detail = readErrorMessage(e) ?? (e as Error).message ?? String(e)
      setStatus(id, 'failed', detail)
      toast.error(detail)
      return
    }

    // The version list and the document's own card, then every list, folder count and workspace
    // total that shows the document (a new version changes its size and its modified time).
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['versions', documentId] }),
      qc.invalidateQueries({ queryKey: ['document', documentId] }),
      invalidateDocuments(qc, { workspaceId: doc.workspace_id, folderId: doc.folder_id }),
    ])
  }, [qc, addUpload, setStatus, storeBlob])

  return { uploadFiles, uploadVersion }
}
