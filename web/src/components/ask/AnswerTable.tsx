import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

/**
 * A table in an answer. It keeps its words whole, so a wide one is wider than the thread and scrolls
 * here rather than the page sideways: focusable, so a keyboard can scroll it, and a group (not a
 * region) because an answer can hold several, and landmarks need names of their own.
 */
export function AnswerTable({ children }: { children: ReactNode }) {
  const { t } = useTranslation('common')
  return (
    <div
      role="group"
      aria-label={t('ask.table_label')}
      tabIndex={0}
      className="overflow-x-auto rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
    </div>
  )
}
