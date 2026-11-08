// The viewer's details column (spec 8): "Document information", 380 wide beside the page and under
// it at 900px and below, with the eight tabs from the registry in two rows of four. Only the active
// panel mounts (the pane's tabs unmount the rest), so a panel's queries fire when it is first opened;
// each panel sits in its own error boundary, so one that throws leaves the tabs usable.
//
// The panels are keyed by the document: the route keeps this subtree mounted when the viewer moves
// from one document to another in place (Back between two documents, a related document), and a
// panel's own state (an unsent comment, a Q&A conversation, an open task drawer) belongs to the
// document it was started on (C-M-2).
import { Fragment, useCallback } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorBoundary } from '@/components/shared/ErrorBoundary'
import { InspectorPane } from '@/components/ui/InspectorPane'

import { INSPECTOR_TABS } from './tabs/registry'
import { useViewer } from './ViewerContext'
import { BP } from './ViewerLayout'
import { VIEWER_TAB_LABEL, type ViewerTab } from './viewerSearch'

export function ViewerInspector() {
  const { t } = useTranslation('documents')
  const { state, rootWidth, documentId, attachInspector } = useViewer()
  // The pane takes no ref: a hidden marker just before it hands the pane over, so `showTab` can
  // scroll it into view where it is stacked under the page.
  const anchor = useCallback(
    (marker: HTMLSpanElement | null) => attachInspector(marker?.nextElementSibling instanceof HTMLElement ? marker.nextElementSibling : null),
    [attachInspector],
  )

  const tabs = INSPECTOR_TABS.map(({ value, Panel }) => {
    const label = t(VIEWER_TAB_LABEL[value])
    return {
      value,
      label,
      content: (
        <ErrorBoundary variant="panel" label={label}>
          <Panel />
        </ErrorBoundary>
      ),
    }
  })

  return (
    <Fragment key={documentId}>
      <span hidden ref={anchor} />
      <InspectorPane
        aria-label={t('viewer.panel.region')}
        width={380}
        columns={4}
        stacked={rootWidth <= BP.stack}
        tabs={tabs}
        value={state.tab}
        onValueChange={(value) => state.set({ tab: value as ViewerTab })}
      />
    </Fragment>
  )
}
