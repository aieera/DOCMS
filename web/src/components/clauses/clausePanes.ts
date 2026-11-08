// How the list and the detail share a narrow card from 901px up. The rail and the nav leave them
// 611px at 901 and 731px at 1241, while the status control wants 289px in Arabic with three-digit
// counts, plus the pane's 32px of padding. So the list keeps that much and the detail, 440 wherever
// there is room, gives way. `min-w-0` on the detail lets its text wrap rather than hold it open.
export const LIST_PANE_MIN = 'min-[901px]:min-w-[324px]'
export const DETAIL_PANE_FIT = 'min-[901px]:min-w-0 min-[901px]:shrink'
