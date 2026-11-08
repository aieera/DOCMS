// The three kinds of link between documents (ADR 0099), as catalogue keys: the API's lowercase value
// is never shown. Written out, not built from the value, so the unused-key check can read them.
import type { EdgeType } from '@/api/contractGraph'

export const EDGE_TYPE_LABEL: Record<EdgeType, string> = {
  references: 'viewer.relationships.type.references',
  amends: 'viewer.relationships.type.amends',
  supersedes: 'viewer.relationships.type.supersedes',
}

/** In the order the link dialog offers them. */
export const EDGE_TYPES = Object.keys(EDGE_TYPE_LABEL) as EdgeType[]

/**
 * The catalogue key naming a link's kind. A kind the client does not know yet (the backend added
 * one) is "Linked", a neutral word, rather than passing for one of the three.
 */
export function edgeTypeLabel(type: string): string {
  return (EDGE_TYPE_LABEL as Record<string, string | undefined>)[type] ?? 'viewer.relationships.unknown_type'
}
