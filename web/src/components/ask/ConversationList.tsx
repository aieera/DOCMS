import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus } from 'lucide-react'

import type { QAConversation } from '@/api/doc-qa'
import { ErrorState } from '@/components/ui/ErrorState'
import { SearchInput } from '@/components/ui/SearchInput'
import { Skeleton } from '@/components/ui/Skeleton'
import { SubNav, type SubNavItem } from '@/components/ui/SubNav'
import { Button } from '@/components/ui/shadcn/button'
import { askWhen } from '@/lib/askWhen'
import { groupConversations } from '@/lib/groupConversations'

/** The history endpoint returns at most this many conversations (qa_persist.list_conversations). */
const SERVER_CAP = 30
const SKELETON_ROWS = 5

interface ConversationListProps {
  conversations: QAConversation[]
  isLoading: boolean
  /** Pass it only when there is nothing to show: it replaces the list with the error and Retry. */
  isError: boolean
  onRetry: () => void
  activeId: string | null
  workspaceName: (id: string | null | undefined) => string
  onNew: () => void
  onOpen: (conversation: QAConversation) => void
}

/**
 * The Ask page's past questions: New question, a title filter, then the reader's conversations in
 * a Today group and an Earlier group, newest first (the server's order). It fills its parent, so
 * the page's side column and the tablet sheet both hold it. The filter covers the conversations the
 * server returned (the newest 30), not the whole history.
 */
export function ConversationList({
  conversations,
  isLoading,
  isError,
  onRetry,
  activeId,
  workspaceName,
  onNew,
  onOpen,
}: ConversationListProps) {
  const { t } = useTranslation('common')
  const [query, setQuery] = useState('')

  const needle = query.trim().toLowerCase()
  const shown = needle ? conversations.filter((c) => c.title.toLowerCase().includes(needle)) : conversations
  const { today, earlier } = groupConversations(shown, new Date())

  const itemsOf = (list: QAConversation[]): SubNavItem[] =>
    list.map((c) => {
      const when = askWhen(c.updated_at)
      return {
        id: c.id,
        label: c.title,
        // The title is what the person typed: it reads in its own script, not the page's.
        dir: 'auto',
        // A workspace conversation names its workspace; a global one only says when.
        description: c.scope === 'workspace'
          ? <>{when} · <bdi>{workspaceName(c.workspace_id)}</bdi></>
          : when,
        testId: `ask-conv-${c.id}`,
      }
    })

  const open = (list: QAConversation[]) => (id: string) => {
    const conversation = list.find((c) => c.id === id)
    if (conversation) onOpen(conversation)
  }

  const group = (id: 'today' | 'earlier', heading: string, list: QAConversation[]) =>
    list.length > 0 && (
      <SubNav
        mode="filter"
        aria-label={heading}
        heading={heading}
        data-testid={`ask-history-${id}`}
        // SubNav wraps into a row below 800px for page-level filters; a list of questions is a column at every width.
        className="flex-col flex-nowrap"
        value={activeId}
        // A press on the open conversation reloads it: an answer the page lost may be on the server.
        allowReselect
        onValueChange={open(list)}
        items={itemsOf(list)}
      />
    )

  let body
  if (isLoading) {
    body = (
      <div aria-hidden="true" className="flex flex-col gap-0.5">
        {Array.from({ length: SKELETON_ROWS }, (_, i) => (
          <div key={i} data-testid="ask-conv-skeleton" className="flex flex-col gap-1.5 px-2.5 py-2">
            <Skeleton className="h-4 w-4/5" />
            <Skeleton className="h-3 w-1/3" />
          </div>
        ))}
      </div>
    )
  } else if (isError) {
    body = <ErrorState size="sm" message={t('ask.history_error')} onRetry={onRetry} />
  } else if (conversations.length === 0) {
    body = <p className="px-2.5 py-2 text-xs text-muted-foreground">{t('ask.no_conversations')}</p>
  } else if (shown.length === 0) {
    body = <p className="px-2.5 py-2 text-xs text-muted-foreground">{t('ask.no_match')}</p>
  } else {
    body = (
      <>
        {group('today', t('ask.group_today'), today)}
        {group('earlier', t('ask.group_earlier'), earlier)}
      </>
    )
  }

  const capped = !isLoading && !isError && conversations.length === SERVER_CAP

  return (
    <nav aria-label={t('ask.history_label')} className="flex h-full min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-col gap-2.5 p-3 pt-4">
        <Button variant="outline" className="w-full" onClick={onNew} data-testid="ask-new-chat">
          <Plus aria-hidden="true" /> {t('ask.new_chat')}
        </Button>
        <SearchInput
          label={t('ask.search_history')}
          placeholder={t('ask.search_history')}
          value={query}
          onChange={setQuery}
          className="max-w-none flex-none"
          data-testid="ask-history-search"
        />
      </div>
      <div
        data-testid="ask-history"
        aria-busy={isLoading || undefined}
        className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-3 pb-4 pt-1"
      >
        {body}
      </div>
      {capped && (
        <p className="shrink-0 px-5 pb-3 pt-2 text-xs text-muted-foreground">
          {t('ask.history_limit')}
        </p>
      )}
    </nav>
  )
}
