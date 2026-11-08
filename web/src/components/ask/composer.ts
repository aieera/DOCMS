import type { KeyboardEvent, MouseEvent } from 'react'

/**
 * The scope select's value for "All workspaces". Not an id a workspace can have, and never sent to
 * the API: the page maps it to the global scope.
 */
export const ALL_WORKSPACES = '__all__'

/**
 * The one composer rule for asking a question (QA #6), on the dashboard's Ask card and on /ask:
 * Enter sends, Shift+Enter is a newline.
 *
 * Enter is also how a composing input method (CJK, Indic and transliteration keyboards) accepts
 * its candidate text, and that Enter must not send. Chromium and Firefox flag it with
 * `isComposing`. Safari ends the composition before `keydown`, so there `isComposing` is already
 * false and the event reports `keyCode` 229 instead.
 */
export function isSendEnter(e: KeyboardEvent<HTMLTextAreaElement>): boolean {
  if (e.key !== 'Enter' || e.shiftKey) return false
  return !(e.nativeEvent.isComposing || e.keyCode === 229)
}

/**
 * Moves focus on to the box after a press that asks from outside it (a suggestion, Try again), as
 * the button pressed is on its way out. Not on a touch screen: there focus raises the on-screen
 * keyboard, over the answer that just started.
 */
export function focusBoxAfterPress(box: HTMLTextAreaElement | null): void {
  if (!window.matchMedia('(pointer: coarse)').matches) box?.focus()
}

// What keeps its own press inside a composer frame: the box itself and every control.
const OWN_PRESS = 'textarea, input, select, button, a, label, [role="combobox"], [role="button"], [tabindex]'

/**
 * `onMouseDown` for a composer's frame: a press on the frame's padding, gaps or hint focuses the
 * question box, as a single bordered input would. Controls (and the box) keep their own press.
 */
export function focusBoxFromFrame(e: MouseEvent<HTMLElement>, box: HTMLTextAreaElement | null): void {
  if (!box || e.button !== 0) return
  // Only a control inside this frame counts: the frame may itself sit inside a focusable ancestor.
  const own = (e.target as Element).closest(OWN_PRESS)
  if (own && e.currentTarget.contains(own)) return
  // Without preventDefault the press would land focus on nothing (the body) after this call.
  e.preventDefault()
  box.focus()
}
