import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import {
  streamQA, getAskHistory, positiveCount,
  type QAConversation, type QAScope,
} from '@/api/doc-qa'
import { classifyAskError } from '@/lib/askErrors'
import { isolate } from '@/lib/bidi'
import { notify } from '@/lib/notify'
import { ALL_WORKSPACES, focusBoxAfterPress } from './composer'
import type { UIMessage } from './types'
import { usePinnedThread } from './usePinnedThread'

const BUSY_TOAST_ID = 'ask-busy'

/**
 * The Ask page's conversation: the composer's text, the scope of a new question, the open
 * conversation and its turns, and the three things that change them (`send`, `openConv`, `newChat`).
 * What reaches the page from outside (the handoff, `?q=`, `?workspace=`) stays in the route; it
 * goes through these same setters and `send`.
 */
export function useAskThread() {
  const { t } = useTranslation('common')
  const qc = useQueryClient()
  const [input, setInput] = useState('')
  const [workspaceId, setWorkspaceId] = useState<string>(ALL_WORKSPACES)
  const [activeConv, setActiveConv] = useState<QAConversation | null>(null)
  const [messages, setMessages] = useState<UIMessage[]>([])
  const [streaming, setStreaming] = useState(false)
  const [loadingConv, setLoadingConv] = useState(false)
  // The polite status line. Cleared when a new one is on its way, so the same words are spoken again.
  const [announcement, setAnnouncement] = useState('')
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const idc = useRef(0)
  const nextId = () => `m${++idc.current}`
  // The newest open wins: an older one's answer, or one New question overtook, is dropped.
  const openRun = useRef(0)
  // What a failed open goes back to. `messages` stay under the skeletons while one loads, so a
  // failure only has the conversation to restore; through a run of clicks it stays the one that
  // was on screen when the run began.
  const openBefore = useRef<QAConversation | null>(null)
  // The thread is the page's only scroll box (the route is flush); it follows the newest message,
  // and leaving the skeletons counts as a change, whether the open loaded or failed.
  const { ref: threadRef, onScroll: onThreadScroll, pin: pinThread } = usePinnedThread(loadingConv ? null : messages)

  const busyNotice = () => notify.info(t('ask.busy'), { id: BUSY_TOAST_ID })

  const newChat = () => {
    if (streaming) {
      busyNotice()
      return
    }
    openRun.current += 1
    setLoadingConv(false)
    setActiveConv(null)
    setMessages([])
    setInput('')
    setAnnouncement('')
    inputRef.current?.focus()
  }

  const openConv = async (conv: QAConversation) => {
    if (streaming) {
      busyNotice()
      return
    }
    const run = ++openRun.current
    if (!loadingConv) openBefore.current = activeConv
    setActiveConv(conv)
    setLoadingConv(true)
    setAnnouncement('')
    pinThread()
    try {
      const data = await getAskHistory({ conversationId: conv.id }, { suppressErrorToast: true })
      if (run !== openRun.current) return
      setMessages(
        (data.messages ?? []).map((m) => ({
          id: m.id, role: m.role, content: m.content, citations: m.citations,
        })),
      )
      setAnnouncement(t('ask.opened', { title: isolate(conv.title) }))
    } catch {
      if (run !== openRun.current) return
      // Not the failed row: the thread on screen is still good, and the row can be pressed again.
      setActiveConv(openBefore.current)
      notify.error(t('ask.load_failed'))
    }
    setLoadingConv(false)
  }

  /** Ends a turn that is still waiting. One that finished stays finished, whatever follows `done`. */
  const failTurn = (id: string, failure: Pick<UIMessage, 'error' | 'waitSeconds'>) =>
    setMessages((m) => m.map((x) => (x.id === id && x.pending ? { ...x, ...failure, pending: false } : x)))

  const send = async (override?: string) => {
    const q = (override ?? input).trim()
    if (!q || streaming) return
    // A question asked from elsewhere (Try again, a suggestion, the handoff) is not what is in the box.
    if (override === undefined) setInput('')
    pinThread()
    setAnnouncement('')

    const userId = nextId()
    const aId = nextId()
    setMessages((m) => [
      ...m,
      { id: userId, role: 'user', content: q },
      { id: aId, role: 'assistant', content: '', pending: true, question: q },
    ])
    setStreaming(true)

    // A conversation's scope is fixed at creation; existing chats reuse their
    // stored scope, new chats take it from the composer's selector.
    const isGlobal = activeConv
      ? (activeConv.scope ?? 'global') === 'global'
      : workspaceId === ALL_WORKSPACES
    const scope: QAScope = isGlobal ? 'global' : 'workspace'
    const wsId = isGlobal ? undefined : activeConv?.workspace_id ?? workspaceId
    const wasNew = !activeConv
    let convId = activeConv?.id
    let streamed = ''
    let sessionEnded = false

    try {
      await streamQA({
        question: q,
        scope,
        workspaceId: wsId ?? undefined,
        conversationId: convId,
        onEvent: (evt) => {
          if (evt.type === 'conversation') {
            convId = evt.conversation_id
          } else if (evt.type === 'status') {
            setMessages((m) => m.map((x) => (x.id === aId ? { ...x, stage: evt.stage } : x)))
          } else if (evt.type === 'citations') {
            setMessages((m) => m.map((x) => (x.id === aId ? { ...x, citations: evt.citations } : x)))
          } else if (evt.type === 'chunk') {
            streamed += evt.text
            setMessages((m) => m.map((x) => (x.id === aId ? { ...x, content: x.content + evt.text } : x)))
          } else if (evt.type === 'done') {
            // `done` is authoritative: its text and citations agree (the service renumbers the
            // cited sources 1..k), and it alone carries the not-searched count. With no text
            // from it or the chunks there is nothing to read, which is a failed answer.
            const answered = !!(evt.full_text || streamed)
            setMessages((m) => m.map((x) => (x.id === aId
              ? {
                ...x,
                content: evt.full_text || x.content,
                citations: evt.citations ?? x.citations,
                pending: false,
                notSearched: positiveCount(evt.not_indexed_count),
                error: answered ? undefined : 'generation',
              }
              : x)))
            if (answered) setAnnouncement(t('ask.answer_ready'))
          } else if (evt.type === 'error') {
            failTurn(aId, { error: 'generation' })
          }
        },
      })
      // A stream can end with neither `done` nor `error`, and nothing more is coming then.
      failTurn(aId, { error: 'stalled' })
    } catch (e) {
      const { kind, waitSeconds } = classifyAskError(e)
      sessionEnded = kind === 'session'
      failTurn(aId, { error: kind, waitSeconds })
    } finally {
      setStreaming(false)
      // Adopt the server conversation id for a new chat so follow-ups thread,
      // and refresh the sidebar so the new/updated conversation appears.
      if (wasNew && convId) {
        setActiveConv({
          id: convId, title: q.slice(0, 60), scope,
          workspace_id: wsId ?? null, created_at: '', updated_at: '',
        })
      }
      // Not after a 401: this read would go through the client, which confirms the dead session and
      // leaves for /login, taking the row and the question (held only by this turn) with it.
      if (!sessionEnded) qc.invalidateQueries({ queryKey: ['ask-history'] })
    }
  }

  /** Asks a failed turn's question again, as a new turn: the failed one stays, as it does on the server. */
  const retry = (question: string) => {
    if (streaming) {
      busyNotice()
      return
    }
    void send(question)
    // The button leaves once the question is answered, and focus must not leave with it.
    focusBoxAfterPress(inputRef.current)
  }

  return {
    input, setInput, workspaceId, setWorkspaceId,
    activeConv, messages, streaming, loadingConv, announcement,
    inputRef, threadRef, onThreadScroll,
    send, retry, openConv, newChat,
  }
}
