// The four inspector tabs that keep today's panels (spec 8): Entities, Relationships, Workflow and
// Signatures. Each reads the document from `useViewer()` and hands it to the panel, which brings its
// own queries and states; the tab only sets the pane's rhythm around it.
import { RelationshipsGraph } from '@/components/documents/RelationshipsGraph'
import { SignaturesPanel } from '@/components/documents/SignaturesPanel'
import { EntitiesPanel } from '@/components/intelligence/EntitiesPanel'
import { InspectorSection } from '@/components/ui/InspectorPane'
import { WorkflowTab } from '@/components/workflows/WorkflowTab'

import { useViewer } from '../ViewerContext'

export function EntitiesTab() {
  const { documentId, versionId } = useViewer()
  return (
    <InspectorSection data-testid="entities-tab">
      <EntitiesPanel documentId={documentId} versionId={versionId} />
    </InspectorSection>
  )
}

export function RelationshipsTab() {
  const { documentId, workspaceId } = useViewer()
  return (
    <InspectorSection data-testid="relationships-tab">
      {/* The viewer's graph box is 420px (the panel's own default is 480). A node still opens that document. */}
      <RelationshipsGraph documentId={documentId} workspaceId={workspaceId} graphClassName="h-[420px]" />
    </InspectorSection>
  )
}

export function WorkflowKeptTab() {
  const { documentId, isManager } = useViewer()
  // The managers (owner, admin, compliance officer) may cancel a running workflow: today's rule.
  return (
    <InspectorSection data-testid="workflow-tab">
      <WorkflowTab documentId={documentId} canCancel={isManager} />
    </InspectorSection>
  )
}

export function SignaturesTab() {
  const { documentId, versionId, doc } = useViewer()
  return (
    <InspectorSection data-testid="signatures-tab">
      <SignaturesPanel documentId={documentId} versionId={versionId} mimeType={doc.mime_type} />
    </InspectorSection>
  )
}
