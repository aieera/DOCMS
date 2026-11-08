// The harness the ReportBuilder test files render: the hook driving the component. Fixtures are in
// reportBuilderFixtures.ts.
import { ReportBuilder } from '../ReportBuilder'
import { useReportBuilder } from '../useReportBuilder'

export function Harness({ enabled }: { enabled?: boolean }) {
  return <ReportBuilder builder={useReportBuilder({ enabled })} />
}
