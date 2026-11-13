import { useEffect, useId, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ArrowUp, History, Plus, Sparkles, Square } from 'lucide-react'

import {
  getQAHistory,
  streamQA,
  type Citation,
  type QAConversation,
  type QAMessage,
  type QAStreamEvent,
} from '@/api/doc-qa'
import { AIDataNotice } from '@/components/ai/AIDataNotice'
import { Button } from '@/components/ui/shadcn/button'
import { Bubble } from './DocQABubble'
import { updateLastAssistant, type UIMessage } from './docQAMessages'
import { SuggestedQuestions } from './SuggestedQuestions'
import { formatDateTime } from '@/lib/formatters'

interface Props {
  documentId: string
  /** Optional: lift citation clicks up to a PDF viewer that knows
   * how to scroll + highlight. */
  onJumpToCitation?: (c: Citation) => void
}

export function DocQAChat({ documentId, onJumpToCitation }: Props) {
  const { t } = useTranslation('documents')
  const qc = useQueryClient()
  const [input, setInput] = useState('')
  const [conversationId, setConversationId] = useState<string | undefined>()
  const [messages, setMessages] = useState<UIMessage[]>([])
  const [streaming, setStreaming] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  const mounted = useRef(true)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const titleId = useId()

  const { data: history } = useQuery({
    queryKey: ['qa-history', documentId],
    queryFn: () => getQAHistory(documentId),
    enabled: showHistory,
  })

  // Switching away from the tab unmounts the chat: stop the stream rather than let it keep spending
  // tokens, and let nothing that is still in flight set state on a component that is gone.
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      abortRef.current?.abort()
    }
  }, [])

  // Auto-scroll to latest message when content changes. The list is there before the first message
  // now (it is the live log), so an empty list has nothing to follow.
  useEffect(() => {
    if (messages.length === 0) return
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: 'smooth',
    })
  }, [messages])

  const submit = async (questionRaw?: string) => {
    const question = (questionRaw ?? input).trim()
    if (!question || streaming) return
    setInput('')
    setMessages((m) => [
      ...m,
      { role: 'user', content: question },
      { role: 'assistant', content: '', pending: true },
    ])
    setStreaming(true)

    const ctrl = new AbortController()
    abortRef.current = ctrl
    try {
      await streamQA({
        documentId,
        question,
        conversationId,
        signal: ctrl.signal,
        onEvent: (evt: QAStreamEvent) => {
          if (!mounted.current) return
          if (evt.type === 'conversation') {
            setConversationId(evt.conversation_id)
            return
          }
          if (evt.type === 'citations') {
            setMessages((m) => updateLastAssistant(m, (a) => ({
              ...a,
              citations: evt.citations,
            })))
            return
          }
          if (evt.type === 'chunk') {
            setMessages((m) => updateLastAssistant(m, (a) => ({
              ...a,
              content: a.content + evt.text,
              pending: true,
            })))
            return
          }
          if (evt.type === 'done') {
            setMessages((m) => updateLastAssistant(m, (a) => ({
              ...a,
              content: evt.full_text || a.content,
              citations: evt.citations,
              pending: false,
              notSearched: Number(evt.not_indexed_count) > 0,
              usage: {
                model: evt.model,
                input_tokens: evt.input_tokens ?? 0,
                output_tokens: evt.output_tokens ?? 0,
                cost_usd: evt.cost_usd ?? 0,
                elapsed_ms: evt.elapsed_ms ?? 0,
              },
            })))
          } else if (evt.type === 'error') {
            // Keep whatever streamed before the failure, but say so —
            // a silently truncated answer reads as a complete (wrong)
            // one.
            setMessages((m) => updateLastAssistant(m, (a) => ({
              ...a,
              content: a.content
                ? `${a.content}\n\n> ⚠️ ${t('viewer.qa.cut_off', { message: evt.message })}`
                : t('viewer.qa.error', { message: evt.message }),
              pending: false,
            })))
          }
        },
      })
    } catch (e) {
      // The abort of an unmount is not a failure to show.
      if (!mounted.current) return
      const msg = e instanceof Error ? e.message : t('viewer.qa.failed')
      setMessages((m) => updateLastAssistant(m, (a) => ({
        ...a, content: a.content || t('viewer.qa.error', { message: msg }), pending: false,
      })))
    } finally {
      if (mounted.current) setStreaming(false)
      abortRef.current = null
      qc.invalidateQueries({ queryKey: ['qa-history', documentId] })
    }
  }

  const cancel = () => {
    abortRef.current?.abort()
    abortRef.current = null
  }

  const newConversation = () => {
    cancel()
    setConversationId(undefined)
    setMessages([])
    setShowHistory(false)
  }

  const loadConversation = async (conv: QAConversation) => {
    cancel()
    setConversationId(conv.id)
    setShowHistory(false)
    const data = await getQAHistory(documentId, conv.id)
    if (!data.messages) {
      setMessages([])
      return
    }
    setMessages(
      data.messages.map((m: QAMessage) => ({
        role: m.role,
        content: m.content,
        citations: m.citations,
      })),
    )
  }

  return (
    <div className="flex flex-col gap-3" data-testid="doc-qa">
      {/* The section titles itself, like the tags and the description: the inspector adds no heading. */}
      <div className="flex items-center justify-between gap-2">
        <h2 id={titleId} className="flex items-center gap-2 text-sm leading-5 font-semibold">
          <Sparkles aria-hidden className="h-4 w-4 text-primary" />
          {t('viewer.qa.title')}
        </h2>
        <div className="flex items-center gap-1">
          <Button size="sm" variant="ghost" aria-expanded={showHistory} onClick={() => setShowHistory((v) => !v)}>
            <History aria-hidden />
            {t('viewer.qa.history')}
          </Button>
          <Button size="sm" variant="ghost" onClick={newConversation}>
            <Plus aria-hidden />
            {t('viewer.qa.new')}
          </Button>
        </div>
      </div>

      {showHistory && (
        <div className="rounded-lg border border-border px-3 py-2 text-xs">
          <div className="mb-1 text-muted-foreground">{t('viewer.qa.previous')}</div>
          {(history?.conversations ?? []).length === 0 ? (
            <div className="text-muted-foreground">{t('viewer.qa.no_history')}</div>
          ) : (
            <ul className="space-y-1">
              {history!.conversations.map((c) => (
                <li key={c.id}>
                  <button
                    onClick={() => loadConversation(c)}
                    className="block w-full truncate rounded-md px-2 py-1 text-start hover:bg-muted"
                  >
                    <span dir="auto" className="text-foreground">{c.title}</span>
                    <span className="ms-2 text-muted-foreground">{formatDateTime(c.updated_at)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* The answers sit above the question box, in a log a screen reader announces as it grows
          (C-M-11). It is there from the start, so the first answer is announced too; it holds the
          hint until the first question, and is busy while an answer streams in. */}
      <div
        ref={scrollRef}
        role="log"
        aria-labelledby={titleId}
        aria-busy={streaming || undefined}
        className="max-h-[360px] space-y-3 overflow-y-auto"
      >
        {messages.length === 0 && !streaming ? (
          <p className="text-sm text-muted-foreground">{t('viewer.qa.empty')}</p>
        ) : (
          messages.map((m, i) => <Bubble key={i} message={m} onJumpToCitation={onJumpToCitation} />)
        )}
      </div>

      {messages.length === 0 && (
        // The chips carry their own 16px of padding, which the section already provides.
        <div className="-mx-4 -my-2">
          <SuggestedQuestions onPick={(q) => submit(q)} />
        </div>
      )}

      <div className="flex flex-col gap-2">
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              submit()
            }
          }}
          aria-label={t('viewer.qa.input_label')}
          placeholder={t('viewer.qa.placeholder')}
          // An empty field has no text to take a direction from: the placeholder follows the page.
          dir={input ? 'auto' : undefined}
          rows={3}
          className="w-full resize-none rounded-md border border-input bg-outline-bg px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo focus-visible:outline-none"
        />
        <div className="flex items-start justify-between gap-2">
          <AIDataNotice feature="qa" className="pt-1" />
          {streaming ? (
            <Button size="sm" variant="outline" className="ms-auto shrink-0" onClick={cancel}>
              <Square aria-hidden />
              {t('viewer.qa.stop')}
            </Button>
          ) : (
            <Button size="sm" className="ms-auto shrink-0" disabled={!input.trim()} onClick={() => submit()}>
              <ArrowUp aria-hidden />
              {t('viewer.qa.ask')}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
