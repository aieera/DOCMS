// The inspector's tabs: which panel each tab shows, in the order they are listed. One line per tab,
// so each tab's panel is found in one place and the order stays that of `VIEWER_TABS` (a test holds
// the two together).
import type { ComponentType } from 'react'

import type { ViewerTab } from '../viewerSearch'
import { ActivityTab } from './ActivityTab'
import { AnalysisTab } from './AnalysisTab'
import { ComplianceTab } from './ComplianceTab'
import { EntitiesTab, RelationshipsTab, SignaturesTab, WorkflowKeptTab } from './KeptTabs'
import { OverviewTab } from './OverviewTab'

export const INSPECTOR_TABS: ReadonlyArray<{ value: ViewerTab; Panel: ComponentType }> = [
  { value: 'overview', Panel: OverviewTab },
  { value: 'analysis', Panel: AnalysisTab },
  { value: 'compliance', Panel: ComplianceTab },
  { value: 'activity', Panel: ActivityTab },
  { value: 'entities', Panel: EntitiesTab },
  { value: 'relationships', Panel: RelationshipsTab },
  { value: 'workflow', Panel: WorkflowKeptTab },
  { value: 'signatures', Panel: SignaturesTab },
]
