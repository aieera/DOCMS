import { useNavigate } from '@tanstack/react-router'
import { Settings as SettingsIcon } from 'lucide-react'

import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/ui/shadcn/dialog'
import { WorkspaceSettingsSections } from '@/routes/_authenticated/workspaces/$workspaceId/settings'

/**
 * Workspace settings as a modal — the browser header's single "Settings"
 * entry point. Renders the same sectioned body as the /settings route
 * (details, members, AI, storage, ownership, danger zone), so the AI
 * controls live here rather than as a separate button.
 *
 * `focusSection="members"` opens it pointed at the Members card (the
 * Workspaces page's "Share…"): once the workspace has loaded the card is
 * scrolled into view and focus moves into it. Until then the dialog's own
 * first-tabbable auto-focus is skipped, so focus is not claimed by a control
 * (the Close button) the user did not ask for; it is parked on the dialog
 * itself. DialogContent records the opener before calling this handler, so
 * focus still returns to the opener on close.
 */
export function WorkspaceSettingsDialog({
  open, onOpenChange, workspaceId, focusSection,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  workspaceId: string
  focusSection?: 'members'
}) {
  const navigate = useNavigate()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-2xl gap-0 overflow-hidden p-0"
        onOpenAutoFocus={focusSection ? (e) => {
          e.preventDefault()
          // The event is dispatched on the dialog element (tabIndex -1).
          if (e.target instanceof HTMLElement) e.target.focus({ preventScroll: true })
        } : undefined}
      >
        <DialogHeader className="border-b border-border px-6 py-4 text-start">
          <DialogTitle className="flex items-center gap-2">
            <SettingsIcon className="h-5 w-5 text-muted-foreground" /> Workspace settings
          </DialogTitle>
          <DialogDescription>
            Details, members, AI, storage, ownership and danger zone.
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[calc(85vh-5.5rem)] overflow-y-auto px-6 py-5">
          {open && (
            <WorkspaceSettingsSections
              workspaceId={workspaceId}
              focusSection={focusSection}
              onDeleted={() => { onOpenChange(false); navigate({ to: '/workspaces' }) }}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
