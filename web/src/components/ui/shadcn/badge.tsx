import { type HTMLAttributes } from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/cn'

// Canonical shadcn Badge: 22px high, 6px radius (`rounded-sm` in this repo),
// 12px medium label; `size="sm"` is the 20px / 11px form. Variants:
// default / secondary / destructive / outline / count, PLUS the
// lifecycle-state variants the bespoke ./Badge already exposed
// (draft / in_review / active / superseded / archived / disposed) so the
// import-swap stays mechanical for every existing call site. New code uses
// `LifecycleBadge` (document states) or `StatusBadge` (any other status), not
// the lifecycle variants; those keep their colours so no caller changes.

const badgeVariants = cva(
  'inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded-sm px-2 text-xs font-medium transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-0 focus-visible:shadow-focus-halo',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-primary/80',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
        destructive: 'bg-destructive text-destructive-foreground hover:bg-destructive/80',
        outline: 'text-foreground border border-input',
        // Count pill for nav / header counters (tasks, notifications). Overlaid
        // on an icon button, the caller adds `ring-2 ring-background`.
        count:
          'h-[18px] min-w-[18px] justify-center rounded-full bg-primary px-1 text-[10px] leading-[14px] font-semibold text-primary-foreground',
        /**
         * Lifecycle / state variants (draft through disposed, plus the info /
         * success / warning tints), kept for legacy callers.
         * @deprecated use LifecycleBadge (document states) or StatusBadge.
         */
        // Colour-on-tinted-bg to read legibly in light + dark without
        // per-variant dark: classes.
        // active/success: axe measured bg-success/15 + text-success at
        // 4.21:1 in light (needs 4.5) — the /15 tint lightens the card
        // bg enough to erode the token's own AA margin. /8 keeps the
        // tint visible while staying >=4.5 in both themes.
        draft: 'bg-muted text-muted-foreground',
        in_review: 'bg-warning/15 text-warning-strong',
        active: 'bg-success/8 text-success',
        // superseded/info: --info is byte-identical to --primary in both
        // themes, so text-info on bg-info/15 has the same defect as
        // text-destructive below (~4.30:1 light / ~3.65:1 dark, both
        // under 4.5) — never caught by the gate because no scanned
        // mock uses a superseded/info lifecycle_state. Same fix.
        superseded: 'bg-info/15 text-foreground',
        archived: 'bg-muted text-muted-foreground',
        // disposed: text-destructive on ANY destructive-tinted bg fails
        // AA in dark (the token is only ~3.65:1 as plain text there,
        // below the 4.5 the theme-contrast test never exercised for this
        // pair) — text-foreground carries the label, the tint still
        // carries the "destructive" cue.
        disposed: 'bg-destructive/15 text-foreground',
        info: 'bg-info/15 text-foreground',
        success: 'bg-success/8 text-success',
        warning: 'bg-warning/15 text-warning-strong',
      },
      // md is the base look; sm is the 20px / 11px form.
      size: {
        md: '',
        sm: 'h-5 px-1.5 text-[11px]',
      },
    },
    defaultVariants: { variant: 'default', size: 'md' },
  },
)

type BadgeVariantStrict = NonNullable<VariantProps<typeof badgeVariants>['variant']>

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  size?: 'sm' | 'md'
  // Accepts the strict variant union OR any string — dynamic call
  // sites (`<Badge variant={doc.lifecycle_state}>`) pass arbitrary
  // strings; unknown values fall back to default via the CVA cast.
  variant?: BadgeVariantStrict | (string & {})
}

// A span (every variant is inline-flex, so it lays out as before): count
// badges sit inside buttons, where only phrasing content is valid.
function Badge({ className, variant, size, ...props }: BadgeProps) {
  return (
    <span
      className={cn(badgeVariants({ variant: variant as BadgeVariantStrict, size }), className)}
      {...props}
    />
  )
}

export { Badge, badgeVariants }
