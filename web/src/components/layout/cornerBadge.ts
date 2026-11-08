// The count badge on the header's 36px icon buttons (the tasks link and the notifications bell),
// ringed in the page background so it reads on any surface. It sits on the button's top
// inline-end corner, 4px out, so it no longer covers the glyph (QA 2026-11-04 #16). It takes
// pointer events: it is the button's child, so a click on the part that overhangs the button's box
// bubbles to the button (or the link). With `pointer-events-none` that overhang fell through to the
// header behind it, and a click on the red count missed.
export const CORNER_BADGE = 'absolute -end-1 -top-1 ring-2 ring-background'
