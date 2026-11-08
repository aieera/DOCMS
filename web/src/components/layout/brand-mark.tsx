import { Files } from 'lucide-react'

import { cn } from '@/lib/cn'

/**
 * The SeDoc brand tile: a primary square holding the Files glyph. Shared by the sidebar's brand
 * row and the sign-in pages so the two can never drift apart. Decorative: the "SeDoc" wordmark
 * (or an aria-label on the surrounding link) names it.
 *
 * `size` is 32 (the sidebar and the sign-in top bar, the default) or 36 (the sign-in panel's
 * brand row). `tone="inverse"` swaps the fill to foreground on background, so the tile reads on
 * the panel, which always carries the dark token set.
 */
export interface BrandMarkProps {
  size?: 32 | 36
  tone?: 'primary' | 'inverse'
}

export function BrandMark({ size = 32, tone = 'primary' }: BrandMarkProps = {}) {
  const large = size === 36
  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 items-center justify-center',
        large ? 'h-9 w-9 rounded-[9px]' : 'h-8 w-8 rounded-md',
        tone === 'inverse' ? 'bg-foreground text-background' : 'bg-primary text-primary-foreground',
      )}
    >
      <Files className={large ? 'h-[18px] w-[18px]' : 'h-4 w-4'} />
    </span>
  )
}
