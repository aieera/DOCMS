import { Link } from '@tanstack/react-router'
import { FolderClosed } from 'lucide-react'

import type { TrashLocation as Location } from '@/hooks/useTrash'

// TrashLocation — the "where will Restore put this back?" cell, shared
// by both trash tables (BUG-13: neither listed an original location, so
// a restore was a blind action).
//
// Deliberately degrades instead of guessing: an unresolvable folder
// (deleted in the same cascade, or past the lookup cap) shows the
// workspace alone, and an unresolvable workspace shows an em dash.
// Nothing here invents a location.
//
// `bare` is the plain-text form for a sentence ("From Legal › Contracts"):
// a <bdi> and nothing else, no icon, no truncation box. The names are user
// text, so the <bdi> keeps them from reordering the words around them.
//
// With `workspaceId`, the bare form links the workspace name to that workspace
// (the Trash meta line: the link is the way to the place Restore puts things back).
// An unresolved workspace stays a plain em dash: a link named "—" says nothing.
// The underline is always drawn: the link sits in running text, where colour alone
// does not set it apart (WCAG 1.4.1).
export function TrashLocation({
  location,
  bare,
  workspaceId,
}: {
  location: Location
  bare?: boolean
  workspaceId?: string
}) {
  const { workspaceName, folderName } = location
  if (bare) {
    return (
      <bdi>
        {workspaceId && workspaceName ? (
          <Link
            to="/workspaces/$workspaceId"
            params={{ workspaceId }}
            className="pointer-events-auto rounded-sm text-foreground underline decoration-muted-foreground/50 underline-offset-2 hover:decoration-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo"
          >
            {workspaceName}
          </Link>
        ) : (
          (workspaceName ?? '—')
        )}
        {folderName && (
          <>
            {' '}
            {/* U+203A is a mirrored character: the browser already draws it
                reversed in an RTL sentence. Keep this span inline (no
                inline-block), or rtl:rotate-180 takes effect and turns it
                back; the class matches the icon form's and stays inert. */}
            <span aria-hidden className="rtl:rotate-180">›</span>
            {' '}
            {folderName}
          </>
        )}
      </bdi>
    )
  }
  if (!workspaceName && !folderName) return <span>—</span>
  return (
    /* block-level flex, not inline-flex: an inline-flex sizes to its
       content and ignores the td's max-width in auto table layout, so a
       long workspace name ran under the Size column (QA SD-12). A block
       flex fills the capped cell and lets the inner `truncate` work. */
    <span className="flex min-w-0 max-w-full items-center gap-1.5 overflow-hidden" title={[workspaceName, folderName].filter(Boolean).join(' / ')}>
      <FolderClosed className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="truncate">
        {workspaceName ?? 'Unknown workspace'}
        {folderName && (
          <>
            <span aria-hidden className="px-1 text-muted-foreground/50 rtl:rotate-180">›</span>
            {folderName}
          </>
        )}
      </span>
    </span>
  )
}
