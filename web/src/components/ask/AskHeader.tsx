import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { Workspace } from '@/types/api'
import { AskScopeSelect } from './AskScopeSelect'
import { ALL_WORKSPACES } from './composer'

interface AskHeaderProps {
  /** The open conversation's title, or the new question's. */
  title: string
  scopeValue: string
  onScopeChange: (value: string) => void
  /** A conversation keeps the scope it started with. */
  scopeLocked: boolean
  /** What the select shows, when the page knows better than the list (a locked scope can name a workspace not in it). */
  scopeLabel?: string
  workspaces: Workspace[]
  /** Opens the past questions where the page has no room for the list. */
  historyTrigger: ReactNode
}

/** The chat column's header: the title and where the question searches. Wraps; on a phone the title takes a row. */
export function AskHeader({
  title, scopeValue, onScopeChange, scopeLocked, scopeLabel, workspaces, historyTrigger,
}: AskHeaderProps) {
  const { t } = useTranslation('common')
  const fixedId = useId()
  const label = scopeLabel ?? (scopeValue === ALL_WORKSPACES
    ? t('ask.all_workspaces')
    : workspaces.find((w) => w.id === scopeValue)?.name ?? t('ask.workspace_fallback'))

  return (
    <div className="flex min-h-14 shrink-0 flex-wrap items-center gap-3 border-b border-border px-4 py-2.5 shell:px-6">
      <h1
        dir="auto"
        title={title}
        className="min-w-0 flex-[1_1_240px] truncate text-base font-semibold leading-5 tracking-[-0.01em] max-[519px]:basis-full"
      >
        {title}
      </h1>
      {historyTrigger}
      <label className="flex min-w-0 items-center gap-3 max-[519px]:flex-1">
        <span className="whitespace-nowrap text-sm text-muted-foreground max-[519px]:sr-only">{t('ask.scope_label')}</span>
        <AskScopeSelect
          value={scopeValue}
          label={label}
          allValue={ALL_WORKSPACES}
          workspaces={workspaces}
          onChange={onScopeChange}
          disabled={scopeLocked}
          className="h-[34px] w-[220px] max-[519px]:w-full"
          describedBy={scopeLocked ? fixedId : undefined}
        />
      </label>
      {scopeLocked && <span id={fixedId} className="sr-only">{t('ask.scope_fixed')}</span>}
    </div>
  )
}
