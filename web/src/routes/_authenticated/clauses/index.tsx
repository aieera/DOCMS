// /clauses: the clause library (ADR 0104 §18 F11). Three panes in one card: the filters, the list and
// the selected clause. Filters and the selection live in the URL, so a view is a link; the search
// text and the dialogs are page state.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { Clause } from '@/api/clauses'
import { ClauseDetail } from '@/components/clauses/ClauseDetail'
import { ClauseDetailPlaceholder } from '@/components/clauses/ClauseDetailPlaceholder'
import { CreateClauseDialog, EditClauseDialog } from '@/components/clauses/ClauseDialogs'
import { ClauseFilterNav } from '@/components/clauses/ClauseFilterNav'
import { matchClauses } from '@/components/clauses/clauseFilters'
import type { ClauseListHandle } from '@/components/clauses/ClauseList'
import { ClauseListPane } from '@/components/clauses/ClauseListPane'
import { parseClausesSearch, type ClausesSearch } from '@/components/clauses/clauseSearch'
import { useClauseActions } from '@/components/clauses/useClauseActions'
import { useClauseLibrary } from '@/components/clauses/useClauseLibrary'
import { useSelectedClause } from '@/components/clauses/useSelectedClause'
import { PageLayout } from '@/components/layout/page-layout'
import { FLUSH_FRAME } from '@/components/layout/route-shell'
import { PageHeader } from '@/components/shared/PageHeader'
import { Button } from '@/components/ui/shadcn/button'
import { ConfirmDialog } from '@/components/ui/shadcn/confirm-dialog'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { isolate } from '@/lib/bidi'
import { can } from '@/lib/capabilities'
import { useAuthStore } from '@/store/authStore'

const SEARCH_ID = 'clauses-search'
const NARROW = '(max-width: 900px)'

export const Route = createFileRoute('/_authenticated/clauses/')({
  // The panes scroll on their own, so the page owns its frame (FLUSH_FRAME).
  staticData: { flush: true },
  // Explicit `undefined` for a dropped key: the router merges the raw search under what this
  // returns, so a key that is merely absent (`?status=in_review`) would still arrive. `category`
  // goes too while there are no categories: nothing on the page could show or clear it.
  validateSearch: (raw: Record<string, unknown>): ClausesSearch => {
    const { jurisdiction, tag, category, status, clause } = parseClausesSearch(raw)
    return { jurisdiction, tag, category: can('clauses.category') ? category : undefined, status, clause }
  },
  component: ClausesPage,
})

function ClausesPage() {
  const { t } = useTranslation('common')
  const { jurisdiction, tag, category, status, clause: clauseId } = Route.useSearch()
  const navigate = useNavigate({ from: '/clauses/' })
  const narrow = useMediaQuery(NARROW)
  const role = useAuthStore((s) => s.user?.role)
  const canManage = role === 'admin' || role === 'owner'

  const [q, setQ] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [editing, setEditing] = useState<Clause | null>(null)
  const [deleting, setDeleting] = useState<Clause | null>(null)

  const listRef = useRef<ClauseListHandle>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const focusRowId = useRef<string | null>(null) // the new row, until the list has it
  // The clause whose heading takes focus when it shows. Below 901px a link starts on it: the detail
  // stacks under the list, and without this the reader lands on a list with no sign of the clause.
  const focusHeadingId = useRef<string | null>(narrow ? (clauseId ?? null) : null)
  const creating = useRef<string | null>(null) // the new clause, until the list has it and the URL can name it
  const justCreated = useRef(false) // the Create dialog is closing on a success
  const justDeleted = useRef(false) // the delete dialog is closing on a success

  // A change can finish after the reader has left, and a navigation from here would pull them back.
  const left = useRef(false)
  useEffect(() => {
    left.current = false
    return () => {
      left.current = true
    }
  }, [])

  const setSearch = useCallback(
    async (patch: Partial<ClausesSearch>) => {
      if (left.current) return
      await navigate({ to: '.', search: (prev) => ({ ...prev, ...patch }), replace: true })
    },
    [navigate],
  )
  const dropClause = useCallback(() => setSearch({ clause: undefined }), [setSearch])

  const lib = useClauseLibrary(q, { jurisdiction, tag })
  const selection = useSelectedClause(clauseId, lib, dropClause)
  const selected = selection.clause
  const actions = useClauseActions({
    clearSelection: dropClause,
    onDeleted: () => {
      justDeleted.current = true
      setDeleting(null)
    },
  })

  // With `serverQuery` the rows already are the answer to q. Everything else filters here.
  const items = useMemo(
    () => matchClauses(lib.clauses, { q: lib.serverQuery ? undefined : q, jurisdiction, tag, category, status }),
    [lib.clauses, lib.serverQuery, q, jurisdiction, tag, category, status],
  )

  const focusSearch = () => document.getElementById(SEARCH_ID)?.focus()

  // Below 901px. The header's top, not the heading's: the status badge and Close sit above the name.
  const revealDetail = () => {
    headingRef.current?.focus({ preventScroll: true })
    headingRef.current?.closest('header')?.scrollIntoView({ block: 'start' })
  }

  const select = (id: string) => {
    creating.current = null
    focusRowId.current = null
    focusHeadingId.current = null
    void setSearch({ clause: id })
    if (!narrow) return
    if (selected?.id === id) revealDetail()
    else focusHeadingId.current = id
  }

  // A new clause's focus: its row once the refetched list shows it. If the filters hide the row, the
  // wait ends when the library holds it (focus must not jump when a filter lifts later) and the
  // heading stands in. So it does if the refetch fails: the detail then reads the clause on its own.
  useEffect(() => {
    const id = focusRowId.current
    if (id === null) return
    if (listRef.current?.focusRow(id)) focusHeadingId.current = null
    else if (!lib.loaded.some((c) => c.id === id)) return
    focusRowId.current = null
  }, [items, lib.loaded])

  useEffect(() => {
    if (!selected || focusHeadingId.current !== selected.id) return
    focusHeadingId.current = null
    focusRowId.current = null
    revealDetail()
  }, [selected])

  const clearFilters = () => {
    setQ('')
    void setSearch({ jurisdiction: undefined, tag: undefined, category: undefined, status: undefined })
    focusSearch()
  }

  const backToList = () => {
    if (!selected || !listRef.current?.focusRow(selected.id)) listRef.current?.focus()
  }

  const closeDetail = () => {
    backToList()
    void dropClause()
  }

  return (
    <div className={FLUSH_FRAME}>
      {/* As the explorer: from 901px the card takes the frame's height and keeps 640px; below, the card is as tall as its panes and the frame scrolls. */}
      <PageLayout
        fill
        className="min-[901px]:min-h-[640px] max-[900px]:flex-none"
        header={
          <PageHeader
            title={t('clauses.title')}
            description={t('clauses.description')}
            actions={
              <Button onClick={() => setCreateOpen(true)}>
                <Plus aria-hidden="true" />
                {t('clauses.new')}
              </Button>
            }
          />
        }
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[14px] border bg-card shadow-sm min-[901px]:flex-row">
          <div className="hidden min-h-0 shrink-0 border-e min-[1241px]:flex">
            <ClauseFilterNav
              clauses={lib.loaded}
              isLoading={lib.isLoading}
              jurisdiction={jurisdiction}
              tag={tag}
              category={category}
              onChange={(next) => void setSearch({ jurisdiction: next.jurisdiction, tag: next.tag, category: next.category })}
            />
          </div>

          <ClauseListPane
            lib={lib}
            items={items}
            q={q}
            onQueryChange={setQ}
            searchId={SEARCH_ID}
            filters={{ jurisdiction, tag, category, status }}
            onFilterChange={(patch) => void setSearch(patch)}
            onClearFilters={clearFilters}
            selectedId={clauseId}
            onSelect={select}
            onCreate={() => setCreateOpen(true)}
            listRef={listRef}
          />

          {selected ? (
            <ClauseDetail
              key={selected.id}
              clause={selected}
              canManage={canManage}
              busy={actions.busy}
              headingRef={headingRef}
              onEdit={() => setEditing(selected)}
              onApprove={() => actions.approve.mutate(selected.id)}
              onRevoke={() => actions.revoke.mutate(selected.id)}
              onDelete={() => setDeleting(selected)}
              onClose={closeDetail}
              onEscape={backToList}
            />
          ) : (
            <ClauseDetailPlaceholder
              state={selection.isPending ? 'loading' : selection.failed ? 'failed' : selection.gone ? 'gone' : 'none'}
              onRetry={selection.retry}
            />
          )}
        </div>
      </PageLayout>

      <CreateClauseDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={(id) => {
          justCreated.current = true
          focusRowId.current = id
          focusHeadingId.current = id
          creating.current = id
          // The list first: selecting before it holds the row would read the clause for nothing.
          // Unless the reader has picked another row meanwhile: that row stands.
          void actions.refresh().then(() => {
            if (creating.current !== id) return
            creating.current = null
            void setSearch({ clause: id })
          })
        }}
        onCloseAutoFocus={(event) => {
          if (!justCreated.current) return
          justCreated.current = false
          // Focus already on the new clause stays there. While the clause is on its way the opener
          // holds focus, and keeps it if the clause never shows, so it never falls to the body.
          if (focusRowId.current === null && focusHeadingId.current === null) event.preventDefault()
        }}
      />

      {editing && (
        <EditClauseDialog
          clause={editing}
          onClose={() => setEditing(null)}
          onSaved={(updated) => {
            actions.applyEdit(editing, updated)
            setEditing(null)
          }}
          onGone={() => {
            setEditing(null)
            void actions.refresh()
          }}
        />
      )}

      <ConfirmDialog
        open={deleting !== null}
        // Cancel and Confirm are disabled while the delete is on its way; Escape has to be told.
        onOpenChange={(open) => { if (!open && !actions.remove.isPending) setDeleting(null) }}
        title={deleting ? t('clauses.delete_title', { name: isolate(deleting.name) }) : t('clauses.delete_confirm')}
        description={t('clauses.delete_desc')}
        confirmLabel={t('clauses.delete_confirm')}
        destructive
        loading={actions.remove.isPending}
        onConfirm={() => { if (deleting) actions.remove.mutate(deleting.id) }}
        onCloseAutoFocus={(event) => {
          // A confirmed delete takes the opener away with the detail. Cancel leaves it to get focus back.
          if (!justDeleted.current) return
          justDeleted.current = false
          event.preventDefault()
          if (items.length > 0) listRef.current?.focus()
          else focusSearch()
        }}
      />
    </div>
  )
}
