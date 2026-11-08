import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { getDocuments, getDocument, updateDocument, deleteDocument, moveDocument, copyDocument } from '@/api/documents'
import { toast } from 'sonner'
import i18n from '@/i18n'
import { refusalMessage } from '@/lib/refusals'
import { useAppMutation } from './useAppMutation'
import { invalidateDocuments, invalidateTrash } from './queryInvalidation'

export function useDocuments(workspaceId: string, params: Record<string, string> = {}) {
  return useQuery({
    queryKey: ['documents', workspaceId, params],
    queryFn: () => getDocuments(workspaceId, params),
    enabled: !!workspaceId,
  })
}

// The list endpoint is cursor-paginated and caps a page at 20 rows. The
// browser used a plain useQuery and rendered only that first page, with no
// pager and no "load more" — so in any folder holding more than 20
// documents the rest were simply unreachable, and the filter box (which
// matches client-side against what is loaded) could not find them either.
// Following pagination.next_page_token is what makes the whole folder
// visible.
export function useDocumentsInfinite(
  workspaceId: string,
  params: Record<string, string> = {},
  enabled: boolean = true,
  /**
   * While a request for new `params` is in flight, keep showing the rows of the previous request
   * (as `placeholderData`) when this says the two belong together: `previous` is the params of the
   * last list that had rows, in the same workspace. Omitted, a new key shows nothing until it answers.
   */
  keepPreviousWhen?: (previous: Record<string, string>, next: Record<string, string>) => boolean,
  /** `suppressErrorToast`: the caller reports a list that failed to load itself (the client's own toast is off). */
  opts?: { suppressErrorToast?: boolean },
) {
  return useInfiniteQuery({
    queryKey: ['documents', 'infinite', workspaceId, params],
    initialPageParam: '',
    // NOTE the param name. page_token lives under the nested `pagination`
    // message, so the grpc-gateway only binds it as `pagination.page_token`
    // — a plain `?page_token=` is silently DROPPED and the server replays
    // page 1 forever (an infinite loop of identical rows, which is exactly
    // what a naive spelling produces here).
    queryFn: ({ pageParam }) => {
      const page = pageParam ? { ...params, 'pagination.page_token': pageParam as string } : params
      // The third argument only when asked for: every other caller's request is exactly as it was.
      return opts?.suppressErrorToast ? getDocuments(workspaceId, page, { suppressErrorToast: true }) : getDocuments(workspaceId, page)
    },
    // An empty/absent token means the server has no more rows. Also stop if
    // the token did not advance — otherwise a server that echoes the same
    // cursor turns this into an unbounded fetch loop.
    getNextPageParam: (last, _all, lastParam) => {
      const next = nextTokenOf(last)
      if (!next || next === lastParam) return undefined
      return next
    },
    enabled: !!workspaceId && enabled,
    placeholderData: keepPreviousWhen
      ? (previous, previousQuery) => {
          const key = previousQuery?.queryKey
          return previous && key && key[2] === workspaceId && keepPreviousWhen(key[3] as Record<string, string>, params) ? previous : undefined
        }
      : undefined,
  })
}

/** The REST shape is {documents, pagination:{next_page_token}}; older
 *  callers saw {items, page_token}. Read both so neither goes silently
 *  unpaginated. */
function nextTokenOf(page: unknown): string {
  const p = page as
    | { pagination?: { next_page_token?: string }; next_page_token?: string; page_token?: string }
    | undefined
  return p?.pagination?.next_page_token ?? p?.next_page_token ?? p?.page_token ?? ''
}

/** Flatten an infinite-query result into the row array the list renders. */
export function documentsFromPages(pages: unknown[] | undefined): unknown[] {
  if (!pages) return []
  return pages.flatMap(
    (p) => (p as { documents?: unknown[]; items?: unknown[] })?.documents ?? (p as { items?: unknown[] })?.items ?? [],
  )
}

export function useDocument(id: string) {
  return useQuery({ queryKey: ['document', id], queryFn: () => getDocument(id), enabled: !!id })
}

// Wave 5 pattern 1 — useUpdateDocument migrated to useAppMutation.
// The previous version had NO onError, so 423-Locked / 403 / 5xx all
// vanished silently. onSuccess (both invalidations) preserved.
//
// `opts.onError` is for a caller that reports a failure in its own words (and language): the
// request then goes out with `suppressErrorToast`, so the client interceptor stays quiet, and the
// caller's handler replaces the default toast. Without it nothing changes: the call is
// `updateDocument(id, body)` and the default toast reports the failure.
export function useUpdateDocument(opts?: { onError?: (e: unknown) => void }) {
  const qc = useQueryClient()
  const onError = opts?.onError
  return useAppMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      onError ? updateDocument(id, body, { suppressErrorToast: true }) : updateDocument(id, body),
    onSuccess: (_, { id }) => {
      qc.invalidateQueries({ queryKey: ['document', id] })
      qc.invalidateQueries({ queryKey: ['documents'] })
    },
    onError: onError ? (e: unknown) => onError(e) : undefined,
    defaultErrorMessage: i18n.t('explorer.menu.doc_update_failed', { ns: 'common' }),
  })
}

// The failure of a delete or a move is the mutation's: the request opts out of the client's own
// toast (`suppressErrorToast`), so one failure raises one toast. That toast is the default one
// (the server's reason, else the fallback) unless the caller passes `opts.onError`, which REPLACES
// it. A hook-level option rather than a `mutate` callback: react-query runs both, and a per-call
// handler would add a second toast to the default.
const QUIET = { suppressErrorToast: true }

// `opts.workspaceId` and `opts.folderId` say where the document lived, when the caller knows: the
// workspace's folder cards and summary count it, so they are refreshed with the lists.
export function useDeleteDocument(opts?: { onError?: (e: unknown) => void; workspaceId?: string; folderId?: string }) {
  const qc = useQueryClient()
  const workspaceId = opts?.workspaceId
  const folderId = opts?.folderId
  return useAppMutation({
    // An arrow, not `deleteDocument` itself: react-query hands mutationFn a second argument (its
    // context), which deleteDocument would read as its request options.
    mutationFn: (id: string) => deleteDocument(id, QUIET),
    // BUG-10: a soft delete moves the row INTO the trash, so the two
    // trash listings (['my-trash'] / ['admin-trash']) are as stale as
    // the document lists — bare ['documents'] reached neither, and
    // /trash kept showing a pre-delete list until a reload.
    onSuccess: () => {
      void invalidateDocuments(qc, { workspaceId, folderId })
      void invalidateTrash(qc)
    },
    // A held, declared or WORM-locked refusal in the user's language (B-M4, lib/refusals), else
    // the server's reason, else the fallback; a caller's `onError` replaces it.
    onError: opts?.onError ?? ((e: unknown) => toast.error(refusalMessage(e, i18n.t('explorer.menu.doc_delete_failed', { ns: 'common' })))),
  })
}

export function useMoveDocument(opts?: { onError?: (e: unknown) => void }) {
  const qc = useQueryClient()
  return useAppMutation({
    mutationFn: ({ id, folderId }: { id: string; folderId: string }) => moveDocument(id, folderId, QUIET),
    // Source and target folder cards both change document_count.
    onSuccess: () => {
      void invalidateDocuments(qc)
      void qc.invalidateQueries({ queryKey: ['folders'] })
    },
    onError: opts?.onError,
    defaultErrorMessage: 'Could not move document',
  })
}

export function useCopyDocument(opts?: { onError?: (e: unknown) => void }) {
  const qc = useQueryClient()
  return useAppMutation({
    mutationFn: ({ id, folderId }: { id: string; folderId: string }) => copyDocument(id, folderId, QUIET),
    onSuccess: () => {
      void invalidateDocuments(qc)
      void qc.invalidateQueries({ queryKey: ['folders'] })
    },
    onError: opts?.onError,
    defaultErrorMessage: 'Could not copy document',
  })
}
