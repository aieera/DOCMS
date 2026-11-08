// The inspector's Analysis tab (spec 8): the language and translations, the question box, and the
// clauses matched in the document. Everything is read from `useViewer()`.
import { useTranslation } from 'react-i18next'

import type { Citation } from '@/api/doc-qa'
import { MatchedClausesPanel } from '@/components/documents/MatchedClausesPanel'
import { DocQAChat } from '@/components/intelligence/DocQAChat'
import { TranslationPanel } from '@/components/intelligence/TranslationPanel'
import { InspectorSection } from '@/components/ui/InspectorPane'

import { useViewer } from '../ViewerContext'

export function AnalysisTab() {
  const { t } = useTranslation('documents')
  const { doc, documentId, versionId, state, requestMode } = useViewer()

  // A citation turns to its page in Preview (a citation with no page goes to the first). Leaving
  // redaction is a mode change like any other, so it goes through the guard that asks before
  // drawn regions are dropped (PF-10); from Preview or Text the patch is the same either way.
  const jumpTo = (citation: Citation) => {
    const page = citation.page ?? 1
    if (state.mode === 'redact') {
      state.set({ page })
      requestMode('preview')
    } else {
      state.set({ page, mode: 'preview' })
    }
  }

  return (
    <>
      <InspectorSection className="gap-3" data-testid="analysis-language">
        <h2 className="text-sm leading-5 font-semibold">{t('viewer.analysis.language_title')}</h2>
        {versionId ? (
          <TranslationPanel documentId={documentId} versionId={versionId} mimeType={doc.mime_type} title={doc.title} />
        ) : (
          <p className="text-xs text-muted-foreground">{t('viewer.analysis.no_file')}</p>
        )}
      </InspectorSection>

      {/* DocQAChat titles itself (Sparkles and "Ask about this document"), like the tags. Its bottom
          border is the clauses' top border below, so nothing is left under it when none matched. */}
      <InspectorSection className="gap-3 border-b-0" data-testid="analysis-ask">
        <DocQAChat documentId={documentId} onJumpToCitation={jumpTo} />
      </InspectorSection>

      {/* The panel hides itself when nothing matched, and takes its space and its border with it. */}
      <div className="border-t p-4 empty:hidden" data-testid="analysis-clauses">
        <MatchedClausesPanel documentId={documentId} />
      </div>
    </>
  )
}
