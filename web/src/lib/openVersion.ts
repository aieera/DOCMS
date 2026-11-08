// Opening a version's file in a new tab: the one way every "Open in new tab" of the viewer does it
// (the More menu's Open original, the page canvas and the stored-text view when they cannot show the
// file). Downloads have their own one way, `saveVersionFile` (lib/download.ts).
import type { QueryClient } from '@tanstack/react-query'

import { readErrorMessage } from '@/api/client'
import { getDownloadURL } from '@/api/documents'
import i18n from '@/i18n'
import { notify } from '@/lib/notify'

// New tabs get neither a handle back to this page nor its address.
const NEW_TAB = 'noopener,noreferrer'

// A signed URL this close to its expiry is fetched again before a tab is sent to it.
const EXPIRY_MARGIN_MS = 30_000

type SignedUrl = { url: string; expires_at?: string }

/** Whether a signed URL still has time left; an expiry that does not parse counts as expired. */
function isFresh(expiresAt: string | undefined): boolean {
  const at = expiresAt ? Date.parse(expiresAt) : NaN
  return Number.isFinite(at) && at - Date.now() > EXPIRY_MARGIN_MS
}

/** Only a web address is handed to a tab: never a `javascript:` or `data:` one. */
function webAddress(url: string): string | null {
  try {
    const target = new URL(url, window.location.href)
    return target.protocol === 'http:' || target.protocol === 'https:' ? target.href : null
  } catch {
    return null
  }
}

function failed(message?: string | null) {
  notify.error(message ?? i18n.t('viewer.more.open_failed', { ns: 'documents' }))
}

/**
 * Opens a version's file in a new tab. Call it inside the click: a popup blocker lets a tab through
 * only then, not after a fetch.
 *
 * The signed URL is the one the viewer already holds (`['download-url', documentId, versionId]`,
 * `useSignedUrl`). While it is fresh the tab opens on it at once. Once it has expired, or is about
 * to (the cache refreshes it only on focus, and a page can sit focused past its TTL), the tab is
 * opened blank, inside the click, and sent to a freshly minted URL; the fresh URL lands in the
 * shared cache. A blocked popup, a URL that cannot be minted and an address that is not a web
 * address are each reported once (the client's own toast is kept out, PF-14).
 */
export function openVersionInNewTab(qc: QueryClient, documentId: string, versionId: string): void {
  const queryKey = ['download-url', documentId, versionId]
  const cached = qc.getQueryData<SignedUrl>(queryKey)
  if (cached && isFresh(cached.expires_at)) {
    const href = webAddress(cached.url)
    if (href) window.open(href, '_blank', NEW_TAB)
    else failed()
    return
  }
  // Opened with a handle (no `noopener`, which would return none), and cut loose from this page
  // before it navigates.
  const tab = window.open('', '_blank')
  if (!tab) {
    // A popup blocker said no: say so rather than do nothing.
    failed()
    return
  }
  qc.fetchQuery({
    queryKey,
    queryFn: () => getDownloadURL(documentId, versionId, { suppressErrorToast: true }),
    staleTime: 0,
  })
    .then(({ url }) => {
      // Until it navigates, the blank tab is this page's origin: only a web address goes in.
      const href = webAddress(url)
      if (!href) {
        tab.close()
        failed()
        return
      }
      tab.opener = null
      tab.location.replace(href)
    })
    .catch((e: unknown) => {
      tab.close()
      failed(readErrorMessage(e))
    })
}
