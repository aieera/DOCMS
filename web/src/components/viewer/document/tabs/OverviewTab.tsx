// The inspector's Overview tab (spec 8): the description, the details, the tags with the pending
// suggestion, the tasks and the tenant's custom fields. Everything is read from `useViewer()`.
//
// A document is frozen for the edits below when it is under legal hold or the user cannot edit it
// (PF-1). The hold matters twice over: the service refuses description and tag edits there, and the
// tag-suggestion review has no hold check of its own (DEF-11), so offering Accept would append a tag
// past the hold. The UI is the guard. The version history is told about the hold separately, as it
// guards its own Restore and Upload new version. The custom fields are the one edit that is NOT
// frozen by the hold: the server allows `update_metadata` under hold (model/lifecycle.go), so they
// follow `!canEdit` alone.
import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { DescriptionField } from '@/components/documents/DescriptionField'
import { LifecycleBadge } from '@/components/documents/LifecycleBadge'
import { TagEditor } from '@/components/documents/TagEditor'
import { VersionHistory } from '@/components/documents/VersionHistory'
import { num } from '@/components/explorer/explorerItem'
import { fileKindLabel } from '@/components/explorer/pane/paneFormat'
import { CorrectClassificationButton } from '@/components/intelligence/CorrectClassificationButton'
import { TagSuggestionsPanel } from '@/components/intelligence/TagSuggestionsPanel'
import { useWormUntil } from '@/components/records/useIntegrity'
import { DocumentTasksPanel } from '@/components/tasks/DocumentTasksPanel'
import { InspectorSection } from '@/components/ui/InspectorPane'
import { PropertyList, type PropertyItem } from '@/components/ui/PropertyList'
import { Avatar } from '@/components/ui/shadcn/avatar'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/shadcn/sheet'
import { formatDateTime, formatFileSize } from '@/lib/formatters'

import { CustomFieldsSection } from '../CustomFieldsSection'
import { uploaderLabel, uploaderTooltip } from '../uploader'
import { useViewer } from '../ViewerContext'

export function OverviewTab() {
  const { t } = useTranslation('documents')
  const { t: tc } = useTranslation('common')
  const { doc, documentId, workspaceId, workspaceName, canEdit, onHold } = useViewer()
  const [versionsOpen, setVersionsOpen] = useState(false)
  const frozen = onHold || !canEdit
  const wormUntil = useWormUntil(documentId)
  const tags = doc.tags ?? []
  const uploader = uploaderLabel(doc)

  const details: PropertyItem[] = [
    { id: 'lifecycle', label: tc('explorer.prop.lifecycle'), value: <LifecycleBadge state={doc.lifecycle_state} /> },
    {
      id: 'type',
      label: tc('explorer.prop.type'),
      value: (
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>{fileKindLabel(doc, tc)}</span>
          {doc.mime_type && (
            <code dir="ltr" className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] leading-4">
              {doc.mime_type}
            </code>
          )}
        </span>
      ),
    },
    { id: 'size', label: tc('explorer.prop.size'), value: formatFileSize(doc.total_size_bytes) },
    {
      id: 'workspace',
      label: t('viewer.details.workspace'),
      value: workspaceName ? (
        <Link to="/workspaces/$workspaceId" params={{ workspaceId }} className="font-medium text-primary hover:underline">
          <bdi>{workspaceName}</bdi>
        </Link>
      ) : (
        '—'
      ),
    },
    {
      id: 'uploaded_by',
      label: tc('explorer.prop.uploaded_by'),
      value: (
        <span className="flex items-center gap-2">
          <Avatar name={uploader} size={22} />
          {/* A deleted or unknown uploader says why, so the label does not read as a bug. */}
          <bdi className="min-w-0" title={uploaderTooltip(doc) || undefined}>
            {uploader}
          </bdi>
        </span>
      ),
    },
    { id: 'uploaded', label: tc('explorer.prop.uploaded'), value: formatDateTime(doc.created_at) },
    {
      id: 'class',
      label: t('viewer.details.class'),
      value: (
        <span className="flex items-center justify-between gap-2">
          <span>{doc.document_class || t('viewer.details.unclassified')}</span>
          {/* Its 36px button would stretch the row, so it is pulled in to the row's height. A frozen
              document (held, or read-only for this user) offers no correction. */}
          {!frozen && (
            <span className="-my-1.5 shrink-0">
              <CorrectClassificationButton documentId={documentId} currentCategory={doc.document_class || ''} />
            </span>
          )}
        </span>
      ),
    },
    {
      id: 'versions',
      label: tc('explorer.prop.version'),
      value: (
        <button
          type="button"
          onClick={() => setVersionsOpen(true)}
          data-testid="open-version-history"
          className="inline-flex items-center gap-1.5 rounded-sm font-medium text-primary hover:underline focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
        >
          {t('viewer.versions.count', { count: num(doc.version_count) })}
          <span aria-hidden>·</span>
          {t('viewer.versions.history')}
        </button>
      ),
    },
  ]

  return (
    <>
      {/* DescriptionField is its own title (a label), so there is no h2 above it (PF-30). The
          inspector starts its panels afresh on another document (C-M-2); a draft is saved to the
          document it was typed for when the field loses focus, which leaving it by a click does. */}
      <InspectorSection data-testid="overview-description">
        <DescriptionField
          doc={doc}
          id="viewer-desc"
          rows={3}
          placeholder={t('viewer.overview.description_placeholder')}
          readOnly={frozen}
        />
      </InspectorSection>

      <InspectorSection className="gap-3" data-testid="overview-details">
        <h2 className="text-sm leading-5 font-semibold">{t('viewer.details.title')}</h2>
        <PropertyList labelWidth={104} items={details} data-testid="details-list" />
      </InspectorSection>

      {/* TagEditor titles itself ("Tags"), like the description. */}
      <InspectorSection className="gap-3" data-testid="overview-tags">
        <TagEditor documentId={documentId} tags={tags} size="md" readOnly={frozen} />
        {/* The hint invites adding tags, so a frozen document (which cannot) does not get it. */}
        {tags.length === 0 && !frozen && <p className="text-xs text-muted-foreground">{t('viewer.tags.empty')}</p>}
        <TagSuggestionsPanel documentId={documentId} variant="callout" readOnly={frozen} />
      </InspectorSection>

      <InspectorSection data-testid="overview-tasks">
        <DocumentTasksPanel documentId={documentId} documentTitle={doc.title} />
      </InspectorSection>

      {/* Not `frozen`: custom fields stay editable under hold (the server allows update_metadata there). */}
      <CustomFieldsSection doc={doc} readOnly={!canEdit} />

      <Sheet open={versionsOpen} onOpenChange={setVersionsOpen}>
        <SheetContent side="end" width={440} aria-describedby={undefined}>
          <SheetHeader>
            <SheetTitle>{t('viewer.versions.title')}</SheetTitle>
          </SheetHeader>
          <div className="mt-4 max-h-[calc(100vh-120px)] overflow-y-auto">
            <VersionHistory documentId={documentId} legalHold={onHold} wormUntil={wormUntil} />
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}
