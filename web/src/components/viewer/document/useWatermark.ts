// The watermark status of a version, and which copy of it the viewer shows.
import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'

import { getWatermarkStatus } from '@/api/watermark'
import type { WatermarkInfo } from './typeCaps'
import type { ViewerCopy } from './viewerSearch'

/**
 * The status of the watermarked copy. It polls every 4 seconds while the server renders the pages,
 * so the viewer flips to them without a refresh. `ready` needs pages.
 *
 * It also needs a watermark. The pages are rendered whether or not one is on, and with it off (the
 * tenant's setting, or a classification override) they carry no stamp: that is no watermarked copy,
 * so the status is `none` and nothing offers one.
 *
 * The status comes from the last answer the server gave: a refetch that fails (a focus refetch
 * after a network blip) keeps that answer. Only a status that was never fetched counts as `none`,
 * which shows the original rather than an empty box. Reading the error first would swap a
 * watermarked copy for the unwatermarked original on a transient failure.
 */
export function useWatermark(documentId: string, versionId?: string): WatermarkInfo {
  const q = useQuery({
    queryKey: ['wm-status', documentId, versionId],
    queryFn: () => getWatermarkStatus(documentId, versionId ?? ''),
    enabled: !!versionId,
    refetchInterval: (query) => {
      const answer = query.state.data
      return answer?.status === 'processing' && answer.watermark_enabled !== false ? 4000 : false
    },
  })

  const data = q.data
  const status: WatermarkInfo['status'] = !versionId
    ? 'none'
    : data !== undefined
      ? data.watermark_enabled === false || (data.status === 'ready' && (data.page_count ?? 0) <= 0)
        ? 'none'
        : data.status
      : q.isError
        ? 'none'
        : 'loading'
  const pageCount = status === 'ready' ? (data?.page_count ?? 0) : 0

  return useMemo(() => ({ status, pageCount }), [status, pageCount])
}

/**
 * The copy to show. The default is the watermarked one only once its status is ready with pages
 * (today's positive gate: an unknown or missing status shows the original). A requested
 * watermarked copy is kept while it renders, and dropped when it failed or does not exist. Null
 * while the status is loading, so the canvas says "Preparing preview…" instead of flashing one
 * copy and then the other.
 */
export function resolveCopy(requested: ViewerCopy | undefined, wm: WatermarkInfo): ViewerCopy | null {
  if (wm.status === 'loading') return null
  const ready = wm.status === 'ready' && wm.pageCount > 0
  if (requested === 'watermarked') return ready || wm.status === 'processing' ? 'watermarked' : 'original'
  if (requested === 'original') return 'original'
  return ready ? 'watermarked' : 'original'
}
