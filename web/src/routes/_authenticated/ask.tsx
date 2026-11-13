import { createFileRoute, useNavigate, useRouterState } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'

import { getWorkspaces } from '@/api/workspaces'
import { getAskHistory, type QAConversation } from '@/api/doc-qa'
import { AIDataNotice } from '@/components/ai/AIDataNotice'
import { AskComposer } from '@/components/ask/AskComposer'
import { ALL_WORKSPACES, focusBoxAfterPress } from '@/components/ask/composer'
import { AskHeader } from '@/components/ask/AskHeader'
import { AskHistorySheet } from '@/components/ask/AskHistorySheet'
import { ConversationList } from '@/components/ask/ConversationList'
import { MessageThread } from '@/components/ask/MessageThread'
import { useAskThread } from '@/components/ask/useAskThread'
import { MAX_QUESTION_LEN } from '@/lib/askLimits'

/** A workspace id is a UUID; this is the cut for a hand-edited `?workspace=`. */
const MAX_WORKSPACE_ID_LEN = 128

declare module '@tanstack/history' {
  interface HistoryState {
    /**
     * A question handed to /ask by in-app navigation (the dashboard's Ask
     * card), which the page asks once on arrival. History state, not the URL:
     * a link from outside the app cannot set it, so a crafted link can never
     * make the page ask a question as the reader.
     */
    askQuestion?: string
  }
}

function AskPage() {
  const { t } = useTranslation('common')
  const navigate = useNavigate()
  const { q: urlQuestion, workspace: urlWorkspace } = Route.useSearch()
  const handoff = useRouterState({ select: (s) => s.location.state.askQuestion })
  // Every push gets its own history-entry key, so the key identifies one
  // handoff: the same text handed over twice is asked twice.
  const handoffKey = useRouterState({ select: (s) => s.location.state.__TSR_key ?? s.location.state.key })
  const {
    input, setInput, workspaceId, setWorkspaceId,
    activeConv, messages, streaming, loadingConv, announcement,
    inputRef, threadRef, onThreadScroll,
    send, retry, openConv, newChat,
  } = useAskThread()
  const workspaces = useQuery({ queryKey: ['workspaces'], queryFn: getWorkspaces })
  const history = useQuery({
    queryKey: ['ask-history'],
    queryFn: () => getAskHistory(undefined, { suppressErrorToast: true }),
  })
  // The side column is only hidden by CSS on a narrow screen, so it leaves while the sheet holds
  // the list: never two lists, with their ids, at once.
  const [sheetMounted, setSheetMounted] = useState(false)

  const wsName = (id: string | null | undefined) =>
    workspaces.data?.find((w) => w.id === id)?.name ?? t('ask.workspace_fallback')

  // An in-app handoff (history state) is asked once, then the entry is
  // replaced with the state cleared, so a reload, Back or Forward never asks
  // again. The ref, keyed on the handoff's history entry, is what makes it
  // once: React StrictMode runs mount effects twice in development, and `send`
  // is re-created on every render, so it cannot be a dependency. A handoff
  // that arrives while an answer is still streaming waits for it to finish
  // (`streaming` is a dependency so the effect runs again then).
  const askedHandoff = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (handoff === undefined || !handoffKey || askedHandoff.current === handoffKey || streaming) return
    askedHandoff.current = handoffKey
    void navigate({ to: '/ask', replace: true, state: {} })
    const question = handoff.trim().slice(0, MAX_QUESTION_LEN)
    if (!question) return
    // The effect reacts to the router's history (an external system) once
    // per handoff, which is what set-state-in-effect allows for.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void send(question)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handoff, handoffKey, streaming])

  // `?q=` only prefills the composer: a URL can come from anywhere, so it
  // never sends anything by itself. The composer follows q during render
  // (React's pattern for state that tracks a changing input) and the effect
  // below drops q from the URL once it has been used.
  const [prefilledFrom, setPrefilledFrom] = useState<string | undefined>(undefined)
  if (urlQuestion !== prefilledFrom) {
    setPrefilledFrom(urlQuestion)
    const text = urlQuestion?.trim()
    if (text) setInput(text)
  }

  // `?workspace=` (the workspace header's "Ask this workspace") only preselects the scope of a
  // new chat, the same way: during render, once per distinct value, and for an id the workspace
  // list holds (an unknown id is dropped without a word; so is any id while a conversation is open). It waits for the list, so an id is never
  // judged unknown just because the list has not arrived; a list that failed to load counts as
  // settled (nothing in it can match). Sending stays the user's.
  const workspacesSettled = workspaces.data !== undefined || workspaces.isError
  const [scopedFrom, setScopedFrom] = useState<string | undefined>(undefined)
  if (urlWorkspace !== scopedFrom && (urlWorkspace === undefined || workspacesSettled)) {
    setScopedFrom(urlWorkspace)
    // An open conversation keeps its own scope (the selector is locked to it): the URL's
    // workspace is then used up without touching the selection a new chat would start from.
    if (!activeConv && urlWorkspace !== undefined && workspaces.data?.some((w) => w.id === urlWorkspace)) {
      setWorkspaceId(urlWorkspace)
    }
  }
  // Both leave the URL once used, so a reload or a shared link does not repeat them. The
  // workspace stays in it until the list has settled: dropping it first would lose it.
  const awaitingWorkspaces = urlWorkspace !== undefined && !workspacesSettled
  useEffect(() => {
    if ((urlQuestion !== undefined || urlWorkspace !== undefined) && !awaitingWorkspaces) {
      void navigate({ to: '/ask', search: {}, replace: true })
    }
  }, [urlQuestion, urlWorkspace, awaitingWorkspaces, navigate])

  // A conversation's scope is fixed at creation: the selector then shows it, locked.
  const scopeValue = activeConv
    ? (activeConv.scope === 'workspace' ? (activeConv.workspace_id ?? ALL_WORKSPACES) : ALL_WORKSPACES)
    : workspaceId
  const scopeName = scopeValue === ALL_WORKSPACES ? null : wsName(scopeValue)
  const scopeLabel = scopeName ?? t('ask.all_workspaces')
  // Locked from the first question on screen, even one refused before a conversation existed. The
  // one exception is a stream that came back with nothing at all: no conversation, no text, no
  // refusal, so the server never tied the question to a scope (the handoff tests wait on this).
  const asked = messages.some((m) => m.role === 'assistant' && (m.error !== 'stalled' || !!m.content))

  const conversationList = (onOpen: (c: QAConversation) => void, onNew: () => void) => (
    <ConversationList
      conversations={history.data?.conversations ?? []}
      isLoading={history.isLoading}
      // A failed refetch keeps the rows it already has.
      isError={history.isError && !history.data}
      onRetry={() => void history.refetch()}
      activeId={activeConv?.id ?? null}
      workspaceName={wsName}
      onNew={onNew}
      onOpen={onOpen}
    />
  )

  // The route is `flush` (QA #7): this frame is the page, edge to edge. The list and the thread
  // scroll in their panes and the composer stays pinned under the thread. Below the shell breakpoint
  // the frame's min-height is `main`'s height, so the chat fills `main` the same way; `main` scrolls
  // only when the thread's reading height no longer fits beside the header and composer, and the
  // composer's `sticky` then keeps it in view, except on a short screen, where it scrolls away. The
  // column is `relative` so the status lines (sr-only, so absolute) scroll with `main`: placed by
  // the shell they would run past the viewport once `main` overflows, and scroll the whole document.
  return (
    <div className="flex min-h-[calc(100dvh-3.5rem)] shell:h-full shell:min-h-0" data-testid="ask-page">
      <div className="hidden w-[280px] shrink-0 flex-col border-e bg-background min-[1101px]:flex">
        {!sheetMounted && conversationList((c) => void openConv(c), newChat)}
      </div>

      <section className="relative flex min-w-0 flex-1 flex-col" data-testid="ask-chat">
        <AskHeader
          title={activeConv?.title || t('ask.new_chat')}
          scopeValue={scopeValue}
          onScopeChange={(v) => { if (!activeConv) setWorkspaceId(v) }}
          scopeLocked={!!activeConv || asked}
          scopeLabel={scopeLabel}
          workspaces={workspaces.data ?? []}
          historyTrigger={(
            <AskHistorySheet onMountedChange={setSheetMounted} fallbackFocus={inputRef}>
              {(close) => conversationList(
                (c) => { close(); void openConv(c) },
                () => { close(inputRef.current); newChat() },
              )}
            </AskHistorySheet>
          )}
        />
        <MessageThread
          messages={messages}
          loading={loadingConv}
          // The suggestions leave the page with this press: focus goes on to the composer.
          onPick={(q) => { void send(q); focusBoxAfterPress(inputRef.current) }}
          pickDisabled={streaming}
          scopeName={scopeName}
          onRetry={retry}
          threadRef={threadRef}
          onScroll={onThreadScroll}
        />
        <AskComposer
          value={input}
          onChange={setInput}
          onSend={() => void send()}
          busy={streaming || loadingConv}
          scopeLabel={scopeLabel}
          inputRef={inputRef}
          footer={<AIDataNotice feature="ask" />}
        />
        <p role="status" className="sr-only" data-testid="ask-announcer">{announcement}</p>
      </section>
    </div>
  )
}

export const Route = createFileRoute('/_authenticated/ask')({
  // The page owns its scroll (QA #7): only the thread scrolls, the composer stays in view.
  staticData: { flush: true },
  // `q` prefills the composer (it is never sent without the user pressing
  // Send). It is cut to the backend's limit here so a hand-edited URL cannot
  // put more in the composer than typing could. `workspace` preselects the scope
  // of a new chat (an id the page checks against the workspace list; it too sends
  // nothing, and is cut to a generous id length for the same reason). A dropped key is an explicit `undefined`: the router merges the raw
  // search under what this returns, so a key left out would survive as it was typed.
  validateSearch: (s: Record<string, unknown>): { q?: string; workspace?: string } => ({
    q: typeof s.q === 'string' ? s.q.slice(0, MAX_QUESTION_LEN) : undefined,
    workspace:
      typeof s.workspace === 'string' && s.workspace !== '' ? s.workspace.slice(0, MAX_WORKSPACE_ID_LEN) : undefined,
  }),
  component: AskPage,
})
