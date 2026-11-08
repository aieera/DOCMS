// RelationshipsGraph — Relationships tab on doc detail (ADR 0099 §18 F4).
//
// Renders the (doc, depth=2) subgraph via cytoscape.js + dagre layout.
// Click a node → navigate to that doc. Click an edge → open a metadata
// side panel. Admin/owner gets a "Link document" affordance for manual
// linking until the Phase 2 extractor lands. Every word is in the `documents`
// catalogue (`viewer.relationships.*`): end users never read "edge".
import { useEffect, useMemo, useRef, useState } from 'react'
import { formatDateTime, formatNumber, formatPercent } from '@/lib/formatters'
import cytoscape, { type Core, type ElementDefinition } from 'cytoscape'
import dagre from 'cytoscape-dagre'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAppMutation } from '@/hooks/useAppMutation'
import { useNavigate } from '@tanstack/react-router'
import { AlertTriangle, Network, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { getContractGraph, deleteContractEdge, type GraphEdge } from '@/api/contractGraph'
import { Spinner } from '@/components/ui/Spinner'
import { Button } from '@/components/ui/shadcn/button'
import { cn } from '@/lib/cn'
import { useAuthStore } from '@/store/authStore'

import { edgeTypeLabel } from './edgeTypes'
import { LinkDocumentDialog } from './LinkDocumentDialog'

// Register dagre layout once at module load.
cytoscape.use(dagre)

// The metadata keys the app writes, as words; any other key is the API's own and is shown as it is.
const META_LABEL: Record<string, string> = {
  note: 'viewer.relationships.meta.note',
  source: 'viewer.relationships.meta.source',
}
// The most nodes the API returns; past it the graph says it was cut.
const GRAPH_NODE_LIMIT = 500

interface Props {
  documentId: string
  workspaceId: string
  /** Classes merged over the graph box's (`h-[480px] w-full …`): the viewer sizes it to 420px. */
  graphClassName?: string
}

export function RelationshipsGraph({ documentId, workspaceId, graphClassName }: Props) {
  const { t } = useTranslation('documents')
  const navigate = useNavigate()
  const qc = useQueryClient()
  const containerRef = useRef<HTMLDivElement>(null)
  const cyRef = useRef<Core | null>(null)
  const [selectedEdge, setSelectedEdge] = useState<GraphEdge | null>(null)
  const [addOpen, setAddOpen] = useState(false)

  const role = useAuthStore((s) => s.user?.role)
  const isAdmin = role === 'owner' || role === 'admin'

  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['contract-graph', documentId],
    queryFn: () => getContractGraph(documentId, 2),
  })

  const invalidate = () => qc.invalidateQueries({ queryKey: ['contract-graph', documentId] })

  // Deleting an edge only works for edges where `src === documentId`
  // (the backend enforces this via the `src_document` predicate in
  // its DELETE statement). For inbound edges we hide the button — the
  // admin would need to navigate to the source doc to remove it.
  const deleteMut = useAppMutation({
    mutationFn: (edge: GraphEdge) => deleteContractEdge(edge.src, edge.id),
    onSuccess: () => {
      toast.success(t('viewer.relationships.removed'))
      setSelectedEdge(null)
      invalidate()
    },
    onError: () => toast.error(t('viewer.relationships.remove_failed')),
  })

  const elements: ElementDefinition[] = useMemo(() => {
    if (!data) return []
    const els: ElementDefinition[] = []
    for (const n of data.nodes) {
      els.push({
        group: 'nodes',
        data: { id: n.id, label: truncate(n.title, t('viewer.relationships.untitled')), isRoot: n.is_root ? 1 : 0 },
      })
    }
    for (const e of data.edges) {
      els.push({
        group: 'edges',
        // `type` is the API's value (the line colours select on it); `label` is the word drawn.
        data: { id: e.id, source: e.src, target: e.dst, type: e.type, label: t(edgeTypeLabel(e.type)), edge: e },
      })
    }
    return els
  }, [data, t])

  useEffect(() => {
    if (!containerRef.current || elements.length === 0) return
    const cy = cytoscape({
      container: containerRef.current,
      elements,
      layout: { name: 'dagre', rankDir: 'TB', nodeSep: 60, rankSep: 80 } as any,
      style: [
        {
          selector: 'node',
          style: {
            label: 'data(label)',
            'text-valign': 'center',
            'text-halign': 'center',
            'font-size': '11px',
            'text-wrap': 'wrap',
            'text-max-width': '120px',
            width: 130,
            height: 36,
            shape: 'roundrectangle',
            'background-color': '#1e293b',
            color: '#fff',
            'border-width': 1,
            'border-color': '#475569',
          },
        },
        {
          selector: 'node[isRoot = 1]',
          style: {
            'background-color': '#059669',
            'border-color': '#10b981',
            'border-width': 2,
          },
        },
        {
          selector: 'edge',
          style: {
            label: 'data(label)',
            'font-size': '10px',
            color: '#94a3b8',
            'curve-style': 'bezier',
            'target-arrow-shape': 'triangle',
            'line-color': '#64748b',
            'target-arrow-color': '#64748b',
            'text-rotation': 'autorotate' as any,
            'text-margin-y': -8,
          },
        },
        {
          selector: 'edge[type = "supersedes"]',
          style: { 'line-color': '#dc2626', 'target-arrow-color': '#dc2626' },
        },
        {
          selector: 'edge[type = "amends"]',
          style: { 'line-color': '#2563eb', 'target-arrow-color': '#2563eb' },
        },
      ],
    })
    cy.on('tap', 'node', (evt) => {
      const id = evt.target.data('id')
      if (id && id !== documentId) {
        navigate({
          to: '/workspaces/$workspaceId/documents/$documentId',
          params: { workspaceId, documentId: id },
        })
      }
    })
    cy.on('tap', 'edge', (evt) => {
      const edge = evt.target.data('edge') as GraphEdge | undefined
      if (edge) setSelectedEdge(edge)
    })
    cyRef.current = cy
    return () => {
      cy.destroy()
      cyRef.current = null
    }
  }, [elements, navigate, workspaceId, documentId])

  if (isLoading) return <div className="flex h-64 items-center justify-center"><Spinner /></div>
  if (error) {
    return (
      <div
        className="flex flex-col items-start gap-2 rounded-md border border-red-500/40 bg-red-50/60 p-4 text-sm dark:bg-red-950/20"
        data-testid="relationships-error"
      >
        <span>{t('viewer.relationships.load_failed')}</span>
        <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
          <RotateCcw aria-hidden="true" className="me-1 h-3 w-3" />
          {isFetching ? t('viewer.relationships.retrying') : t('common:actions.retry')}
        </Button>
      </div>
    )
  }
  if (!data || data.edges.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-md border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
        <Network aria-hidden="true" className="h-8 w-8" />
        <p>{t('viewer.relationships.empty_title')}</p>
        {/* What to link is said only to whoever has the button; a member reads what will appear. */}
        <p className="text-xs">{t(isAdmin ? 'viewer.relationships.empty_hint' : 'viewer.relationships.empty_hint_member')}</p>
        {isAdmin && (
          <Button variant="outline" size="sm" onClick={() => setAddOpen(true)}>
            <Plus aria-hidden="true" className="me-1 h-3.5 w-3.5" /> {t('viewer.relationships.link')}
          </Button>
        )}
        {addOpen && (
          <LinkDocumentDialog
            documentId={documentId}
            onClose={() => setAddOpen(false)}
            onCreated={() => { setAddOpen(false); invalidate() }}
          />
        )}
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {isAdmin && (
        <div className="flex items-center justify-end">
          <Button variant="outline" size="sm" onClick={() => setAddOpen(true)}>
            <Plus aria-hidden="true" className="me-1 h-3.5 w-3.5" /> {t('viewer.relationships.link')}
          </Button>
        </div>
      )}
      {data.truncated && (
        <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-2 text-xs text-warning-strong">
          <AlertTriangle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5" />
          <span>{t('viewer.relationships.truncated', { limit: formatNumber(GRAPH_NODE_LIMIT) })}</span>
        </div>
      )}
      <div
        ref={containerRef}
        className={cn('h-[480px] w-full rounded-md border border-border bg-card', graphClassName)}
        data-testid="contract-graph"
      />
      {selectedEdge && (
        <aside className="rounded-md border border-border bg-card p-3 text-sm">
          <div className="flex items-center justify-between">
            <strong>{t(edgeTypeLabel(selectedEdge.type))}</strong>
            <button
              type="button"
              className="text-xs text-muted-foreground hover:underline"
              onClick={() => setSelectedEdge(null)}
            >
              {t('common:actions.close')}
            </button>
          </div>
          <dl className="mt-2 space-y-1 text-xs">
            <Row label={t('viewer.relationships.confidence')} value={formatPercent(selectedEdge.confidence)} />
            <Row label={t('viewer.relationships.created')} value={formatDateTime(selectedEdge.created_at)} />
            {Object.entries(selectedEdge.metadata).map(([k, v]) => (
              <Row key={k} label={META_LABEL[k] ? t(META_LABEL[k]) : k} value={String(v)} />
            ))}
          </dl>
          {/* Delete is only allowed for outbound edges (src === current
              doc); the backend rejects DELETE with src_document mismatch
              and inbound edges should be removed from the source doc's
              page. */}
          {isAdmin && selectedEdge.src === documentId && (
            <div className="mt-3 flex justify-end">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  if (confirm(t('viewer.relationships.remove_confirm', { type: t(edgeTypeLabel(selectedEdge.type)) }))) {
                    deleteMut.mutate(selectedEdge)
                  }
                }}
                disabled={deleteMut.isPending}
              >
                <Trash2 aria-hidden="true" className="me-1 h-3.5 w-3.5 text-destructive" />
                {t('viewer.relationships.remove')}
              </Button>
            </div>
          )}
        </aside>
      )}

      {addOpen && (
        <LinkDocumentDialog
          documentId={documentId}
          onClose={() => setAddOpen(false)}
          onCreated={() => { setAddOpen(false); invalidate() }}
        />
      )}
    </div>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline gap-2">
      <dt className="text-muted-foreground">{label}:</dt>
      <dd className="font-mono">{value}</dd>
    </div>
  )
}

function truncate(s: string, untitled: string, n = 32) {
  if (!s) return untitled
  return s.length > n ? s.slice(0, n - 1) + '…' : s
}
