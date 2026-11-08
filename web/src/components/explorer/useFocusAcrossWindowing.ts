import { useEffect, useLayoutEffect, useRef, type FocusEvent } from 'react'

import { useExplorer } from '@/components/explorer/ExplorerProvider'

/**
 * A list that switches between "every item in the DOM" and "only the window's items" (Details and
 * Tiles do, at 200 items) swaps its row or tile elements for new ones. The focused one is thrown
 * away with the rest, and focus falls to the body: a keyboard user loses their place just as the
 * list got long enough to need the keyboard. This hands focus back to the active item.
 *
 * Spread the returned props on the element that contains the list (the same element for good); pass
 * `windowed` as the list's own judgement of whether it is windowed this render. When `windowed`
 * changes (either way) and focus was inside that element and has ended on the body, the active
 * item is focused again through `focusItem` (without scrolling: the view stays where the user left
 * it, so an active item the window does not paint is not brought back). Focus that is anywhere
 * else, on the body since before, or that the user moved out of the list, is left alone.
 *
 * Whether focus was inside is kept as it happens (focus and blur), not read at the commit, when the
 * old element is already gone. A blur to a real element outside the list is the user leaving. A blur
 * with nowhere to go (`relatedTarget` is null) is either a click on the page background or the one
 * Chrome fires as it removes the focused element, and only a frame later can the two be told apart:
 * the element that blurred is still in the document (the user left: the claim is dropped), or it is
 * gone (it was removed: the claim stands, for the layout effect that hands focus back).
 */
export function useFocusAcrossWindowing(windowed: boolean): { onFocus(): void; onBlur(e: FocusEvent<HTMLElement>): void } {
  const { selection, focusItem } = useExplorer()
  const { activeKey } = selection
  const inside = useRef(false)
  const wasWindowed = useRef(windowed)
  // The frame that is waiting to judge a blur that had nowhere to go.
  const judging = useRef<number | null>(null)
  const stopJudging = () => {
    if (judging.current !== null) cancelAnimationFrame(judging.current)
    judging.current = null
  }
  useEffect(() => stopJudging, [])

  useLayoutEffect(() => {
    if (wasWindowed.current === windowed) return
    wasWindowed.current = windowed
    const at = document.activeElement
    if (!inside.current || (at !== null && at !== document.body)) return
    inside.current = false
    // Not scrolling: a row that is in view is focused again, one the user has scrolled away from stays where it is.
    if (activeKey !== null) focusItem(activeKey, { scroll: false })
  }, [windowed, activeKey, focusItem])

  return {
    onFocus: () => {
      stopJudging()
      inside.current = true
    },
    onBlur: (e) => {
      const to = e.relatedTarget
      if (to instanceof Node) {
        // Focus that went to a real element outside the list (a portal's menu counts as outside).
        if (!e.currentTarget.contains(to)) inside.current = false
        return
      }
      // (A blur follows a focus, which has stopped any earlier judging.)
      const blurred = e.target
      judging.current = requestAnimationFrame(() => {
        judging.current = null
        if (blurred instanceof Node && blurred.isConnected) inside.current = false
      })
    },
  }
}
