// Dot tones: the colour vocabulary shared by every status dot and by the
// lifecycle ring on the dashboard (spec SP1 section 5 and 6.14). A tone names a
// design token; `toneVar` turns it into a CSS `var()` reference that follows
// the light/dark theme at paint time.
export type DotTone =
  | 'muted'
  | 'chart-1'
  | 'chart-2'
  | 'chart-3'
  | 'chart-4'
  | 'chart-5'
  | 'destructive'
  | 'foreground'

/** `muted` is drawn in `--muted-foreground`; every other tone is the token of the same name. */
export function toneVar(tone: DotTone): string {
  return tone === 'muted' ? 'var(--muted-foreground)' : `var(--${tone})`
}
