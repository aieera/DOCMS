// One name per route (QA 2026-11-04 #9). The browser tab title, the header breadcrumb and the
// sidebar (with the command palette's Go to list, which reads the sidebar's items) all take a
// route's name from this map, so a page cannot be "Records Retention" in the tab, "Records &
// retention" on its admin card and "Records-retention" in the crumb.
//
// Keys are route paths as the URL spells them, params included ('/workspaces/$workspaceId'):
// `routePattern` turns a router match's route id into one. Values name `common` catalogue keys,
// in sentence case. Where a page's own heading already has a sentence-case key, the map points
// at that key, so the title and the heading cannot drift apart; `route.*` holds the rest.
//
// - label   the page's name: its crumb and its tab title.
// - nav     the sidebar's name, where it differs from `label` (no route needs one today).
// - title   the tab title, where the crumb is shorter because a parent crumb gives the context
//           ("Settings" under the workspace's crumb, "Workspace settings" in the tab).
// - entity  the page is about one record: the tab and the crumb carry its name once known
//           ("Acme MSA.pdf · SeDoc"), and `label` until then. Never the record's id. A workflow
//           run has none: its API returns no definition name (BB-510), so it is "Workflow run".
// - crumb   false for a path that only redirects: it gets no crumb of its own in a trail.

export type RouteEntity = 'workspace' | 'document'

export interface RouteMeta {
  label: string
  nav?: string
  title?: string
  entity?: RouteEntity
  crumb?: false
}

/** The 404 page's name (it matches no route, only the root). */
export const NOT_FOUND_LABEL = 'route.not_found'

export const ROUTE_META: Readonly<Record<string, RouteMeta>> = {
  // ── The app ────────────────────────────────────────────────────────────────
  '/': { label: 'sidebar.dashboard' },
  '/workspaces': { label: 'sidebar.workspaces' },
  '/workspaces/$workspaceId': { label: 'route.workspace', entity: 'workspace' },
  '/workspaces/$workspaceId/settings': { label: 'sidebar.settings', title: 'route.workspace_settings' },
  '/workspaces/$workspaceId/documents/$documentId': { label: 'route.document', entity: 'document' },
  '/shared-with-me': { label: 'sidebar.shared_with_me' },
  '/ask': { label: 'sidebar.ask' },
  '/clauses': { label: 'clauses.title' },
  '/reports': { label: 'sidebar.reports' },
  '/integrations': { label: 'sidebar.integrations' },
  '/integrations/erp': { label: 'route.erp_documents' },
  '/tasks': { label: 'sidebar.tasks' },
  '/notifications': { label: 'sidebar.notifications' },
  '/trash': { label: 'sidebar.trash' },
  '/search': { label: 'sidebar.search' },
  '/saved-searches': { label: 'sidebar.saved_searches' },
  '/templates': { label: 'tpl.title' },
  '/workflows': { label: 'route.workflows' },
  '/workflows/$templateId/edit': { label: 'route.edit_workflow' },
  '/workflows/instances/$instanceId': { label: 'route.workflow_run' },
  '/settings': { label: 'sidebar.my_settings' },
  '/settings/notifications': { label: 'settings.notif.title', title: 'route.notification_settings', crumb: false },
  '/settings/security': { label: 'settings.sec.title', crumb: false },
  '/settings/security/mfa': { label: 'settings.mfa.title', crumb: false },
  '/settings/security/mfa/recovery': { label: 'route.recovery_codes', crumb: false },
  '/sign/$requestId/$signerId': { label: 'route.sign_document' },
  '/sign/in-person/$requestId': { label: 'route.sign_document' },
  '/sign/done': { label: 'route.signing_complete' },
  '/signatures/send/$documentId': { label: 'route.send_for_signature' },

  // ── Signed-out and link pages ──────────────────────────────────────────────
  '/login': { label: 'route.sign_in' },
  '/register': { label: 'route.register' },
  '/forgot-password': { label: 'route.reset_password' },
  '/reset-password': { label: 'route.reset_password' },
  '/accept-invite': { label: 'route.accept_invitation' },
  '/shared/$token': { label: 'route.shared_document' },
  '/protected/$containerId': { label: 'route.protected_document' },
  '/zt/$token': { label: 'route.secure_view' },

  // ── Admin: the hub's cards and the pages behind them ──────────────────────
  '/admin': { label: 'sidebar.admin' },
  '/admin/identity': { label: 'route.admin_identity' },
  '/admin/users': { label: 'identity.users.title' },
  '/admin/groups': { label: 'identity.groups.title' },
  '/admin/permissions': { label: 'route.admin_permissions' },
  '/admin/sso': { label: 'route.admin_sso' },
  '/admin/scim': { label: 'identity.scim.title' },
  '/admin/mfa-policy': { label: 'route.admin_mfa_policy' },
  '/admin/password-policy': { label: 'route.admin_password_policy' },
  '/admin/api-keys': { label: 'api_keys.title' },
  '/admin/share-links': { label: 'share_links.title' },
  '/admin/protection': { label: 'admin.card.admin_protection.label' },
  '/admin/records-retention': { label: 'admin.card.admin_records_retention.label' },
  '/admin/records': { label: 'adm.rec.title' },
  '/admin/retention': { label: 'adm.ret.title' },
  '/admin/legal': { label: 'admin.card.admin_legal.label' },
  '/admin/legal-holds': { label: 'adm.hold.title' },
  '/admin/ediscovery': { label: 'adm.edisc.title' },
  '/admin/privacy': { label: 'adm.dsr.title' },
  '/admin/audit': { label: 'admin.card.admin_audit.label' },
  '/admin/audit-log': { label: 'adm.aud.title' },
  '/admin/siem': { label: 'adm.siem.title' },
  '/admin/data-governance': { label: 'admin.card.admin_data_governance.label' },
  '/admin/compliance': { label: 'adm.comp.title' },
  '/admin/residency': { label: 'adm.res.title' },
  '/admin/subscription': { label: 'admin.card.admin_subscription.label' },
  '/admin/billing': { label: 'adm.bill.title' },
  '/admin/tenant-settings': { label: 'admin.card.admin_tenant_settings.label' },
  '/admin/settings': { label: 'adm.flag.title' },
  '/admin/metadata-schema': { label: 'adm.meta.title' },
  '/admin/workflows': { label: 'admin.card.admin_workflows.label' },
  '/admin/bulk': { label: 'adm.bulk.title' },
  '/admin/permission-lag': { label: 'adm.plag.title' },
  '/admin/capture': { label: 'route.admin_capture' },
  '/admin/connectors': { label: 'adm.conn.title' },
  '/admin/webhooks': { label: 'adm.whk.title' },
  '/admin/tags': { label: 'adm.tag.title' },
  '/admin/integrations': { label: 'adm.intg.title' },
  '/admin/integrations/email': { label: 'adm.mail.title' },
  '/admin/integrations/events': { label: 'adm.evs.title' },
  '/admin/integrations/ipaas': { label: 'adm.ipaas.title' },
  '/admin/integrations/mcp': { label: 'adm.mcp.title' },
  '/admin/integrations-hub': { label: 'adm.intg.title', crumb: false },
  '/admin/ai': { label: 'route.admin_ai' },
  '/admin/tagging': { label: 'adm.tagging.title' },
  '/admin/ocr': { label: 'adm.ocr.title' },
  '/admin/ingestion': { label: 'adm.ing.title' },
  '/admin/pii-scanning': { label: 'adm.pii.title' },
  '/admin/pii': { label: 'adm.pii.title', crumb: false },
  '/admin/routing': { label: 'adm.rr.title', crumb: false },
  '/admin/intelligence': { label: 'sidebar.admin', crumb: false },
  '/admin/intelligence/anomalies': { label: 'adm.anom.title' },
  '/admin/intelligence/anomaly-reports': { label: 'adm.anom.title', crumb: false },
  '/admin/intelligence/auto-tag': { label: 'adm.at.title' },
  '/admin/intelligence/compliance': { label: 'adm.comp2.title' },
  '/admin/intelligence/compliance-config': { label: 'adm.compc.title' },
  '/admin/intelligence/filing-analytics': { label: 'adm.fa.title' },
  '/admin/intelligence/models': { label: 'adm.mdl.title' },
  '/admin/intelligence/ner-config': { label: 'adm.ner.title' },
  '/admin/intelligence/ocr-config': { label: 'adm.ocrc.title' },
  '/admin/intelligence/ocr-review': { label: 'adm.ocrr.title' },
  '/admin/intelligence/routing-rules': { label: 'adm.rr.title' },
  '/admin/intelligence/tag-review': { label: 'adm.tr.title' },
  '/admin/intelligence/usage': { label: 'adm.use.title' },
  '/admin/tenant': { label: 'adm.lic.title', crumb: false },
  '/admin/tenant/ai': { label: 'adm.aip.title' },
  '/admin/tenant/classification': { label: 'protection.cls.title' },
  '/admin/tenant/encryption': { label: 'adm.enc.title' },
  '/admin/tenant/identity': { label: 'identity.ldap.title', crumb: false },
  '/admin/tenant/identity/ldap': { label: 'identity.ldap.title' },
  '/admin/tenant/irm': { label: 'protection.irm.title' },
  '/admin/tenant/license': { label: 'adm.lic.title' },
  '/admin/tenant/sync': { label: 'route.admin_sync' },
  '/admin/tenant/upload-policy': { label: 'adm.up.title' },
  '/admin/tenant/watermark': { label: 'protection.wm.title' },
  '/admin/platform': { label: 'route.admin_platform' },
  '/admin/platform/db-info': { label: 'route.admin_db_info' },
  '/admin/platform/load-tests': { label: 'route.admin_load_tests' },
  '/admin/platform/support-search': { label: 'route.admin_support_search' },
}

/**
 * A router route id as the path its URL spells: pathless layouts (`_authenticated`) and the
 * index route's trailing slash go, and a `segment_` (a route un-nested from its parent's layout)
 * reads as `segment`. The root route is '/'.
 */
export function routePattern(routeId: string): string {
  const segments = routeId
    .split('/')
    .filter((s) => s !== '' && !s.startsWith('_'))
    .map((s) => s.replace(/_$/, ''))
  return '/' + segments.join('/')
}

/**
 * The `common` key naming a route path ('/admin/identity'): its label, the name the tab and the
 * crumb show. A page heading or a link that names another page reads it here, so the two cannot
 * drift apart. Throws for a path the map does not have: that is a typo, not a missing name.
 */
export function routeLabelKey(path: string): string {
  const meta = ROUTE_META[path]
  if (!meta) throw new Error(`routeMeta: no entry for ${path}`)
  return meta.label
}

/** The map entry of a route id, if it has one. */
export function routeMetaFor(routeId: string): RouteMeta | undefined {
  return ROUTE_META[routePattern(routeId)]
}

export interface CrumbSpec {
  /** The route path, params unfilled: the map key. */
  pattern: string
  /** The link: the path with the params filled in. */
  href: string
  meta: RouteMeta
}

/**
 * The breadcrumb trail under Home for a route path: one crumb per prefix of the path that is a
 * page, the route itself last. A prefix that is no route (`/workspaces/$id/documents`) or only
 * redirects (`/admin/intelligence`) has no crumb. On the dashboard the trail is the dashboard
 * itself: Home › Dashboard, as the canvas draws it.
 */
export function crumbTrail(pattern: string, params: Readonly<Record<string, string>>): CrumbSpec[] {
  const segments = pattern.split('/').filter(Boolean)
  if (segments.length === 0) return ROUTE_META['/'] ? [{ pattern: '/', href: '/', meta: ROUTE_META['/'] }] : []
  const trail: CrumbSpec[] = []
  for (let i = 1; i <= segments.length; i++) {
    const prefix = segments.slice(0, i)
    const key = '/' + prefix.join('/')
    const meta = ROUTE_META[key]
    if (!meta || (meta.crumb === false && i < segments.length)) continue
    const href = '/' + prefix.map((s) => (s.startsWith('$') ? params[s.slice(1)] ?? s : s)).join('/')
    trail.push({ pattern: key, href, meta })
  }
  return trail
}
