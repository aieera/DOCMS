/**
 * Drops the separators that would lead, trail or follow another separator.
 *
 * The two action menus build their item list with fixed separators and then let the
 * surface hide items (`hideActions`); hiding the item a separator guards (the trailing
 * Delete, the leading Open) would otherwise leave a stray rule at the edge of the menu.
 */
export function pruneSeparators<T extends { kind: string }>(items: readonly T[]): T[] {
  const out: T[] = []
  for (const item of items) {
    if (item.kind === 'separator' && (out.length === 0 || out[out.length - 1].kind === 'separator')) continue
    out.push(item)
  }
  while (out.length > 0 && out[out.length - 1].kind === 'separator') out.pop()
  return out
}
