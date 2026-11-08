// Per-route <title> resolution.
//
// The page name, for the deepest router match:
//   1. A 404 (a match the router marks not found): "Page not found".
//   2. A route's own `head()` meta title, deepest first: the TanStack Router mechanism, for a
//      page whose title the map cannot give. Nothing declares one today.
//   3. The route's entry in lib/routeMeta.ts: the record's name on a record page ("Acme MSA.pdf"),
//      else the entry's title or label, from the catalogue in the UI's language.
//
// Why this is applied imperatively (DocumentTitle in components/layout) rather than by rendering
// TanStack's <HeadContent />: React 18 does not hoist a <title> element out of the component
// tree into <head>; that landed in React 19.
import { NOT_FOUND_LABEL, routeMetaFor, type RouteEntity } from './routeMeta'

export const APP_NAME = 'SeDoc'

/** Minimal shape of a router match, kept structural so the resolver is unit-testable without a
 *  real router. */
export interface TitleMatch {
  routeId: string
  params?: Readonly<Record<string, string>>
  meta?: ReadonlyArray<{ title?: string } | undefined | null>
  status?: string
  _notFound?: boolean
}

/** What the title needs from the matches: the deepest route, its params, a head() title and
 *  whether the router is showing its not-found page. Plain data, so a selector over the router
 *  state can share it structurally and re-render only when it changes. */
export interface TitleRoute {
  routeId?: string
  params: Readonly<Record<string, string>>
  metaTitle?: string
  notFound: boolean
}

/** The names of the records the URL points at, read from the query cache. */
export type EntityNames = Partial<Record<RouteEntity, string>>

type Translate = (key: string) => string

export function titleRouteOf(matches: ReadonlyArray<TitleMatch>): TitleRoute {
  const leaf = matches[matches.length - 1]
  let metaTitle: string | undefined
  for (let i = matches.length - 1; i >= 0 && !metaTitle; i--) {
    metaTitle = matches[i].meta?.find((m) => m?.title)?.title
  }
  return {
    routeId: leaf?.routeId,
    params: leaf?.params ?? {},
    ...(metaTitle ? { metaTitle } : {}),
    notFound: matches.some((m) => m._notFound === true || m.status === 'notFound'),
  }
}

export function formatDocumentTitle(page?: string | null): string {
  const trimmed = page?.trim()
  return trimmed && trimmed !== APP_NAME ? `${trimmed} · ${APP_NAME}` : APP_NAME
}

export function pageNameFor(route: TitleRoute, t: Translate, names: EntityNames): string | undefined {
  if (route.notFound) return t(NOT_FOUND_LABEL)
  if (route.metaTitle) return route.metaTitle
  const meta = route.routeId ? routeMetaFor(route.routeId) : undefined
  if (!meta) return undefined
  const name = meta.entity ? names[meta.entity]?.trim() : undefined
  return name || t(meta.title ?? meta.label)
}

export function documentTitleFor(route: TitleRoute, t: Translate, names: EntityNames): string {
  return formatDocumentTitle(pageNameFor(route, t, names))
}
