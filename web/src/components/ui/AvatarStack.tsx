import { AvatarFallback, AvatarImage, AvatarRoot } from '@/components/ui/shadcn/avatar'
import { cn } from '@/lib/cn'
import { formatNumber } from '@/lib/formatters'
import { initialsOf } from '@/lib/initials'

type StackSize = 24 | 28 | 30

interface AvatarStackProps {
  people: { id: string; name: string; imageUrl?: string }[]
  /** The group's accessible name, e.g. "5 members". The avatars themselves are hidden from assistive tech. */
  label: string
  /** Avatars shown before the "+N" chip. */
  max?: number
  size?: StackSize
  /** Makes the whole stack one button named `label`. */
  onClick?: () => void
  className?: string
  'data-testid'?: string
}

// Overflow chip dimensions per size: at least a circle, wider for "+12".
const CHIP_SIZE_CLASSES: Record<StackSize, string> = {
  24: 'h-6 min-w-[24px]',
  28: 'h-7 min-w-[28px]',
  30: 'h-[30px] min-w-[30px]',
}

// Each member overlaps the previous one (`-ms-2`, so the overlap mirrors in RTL)
// and is cut out of it by a 2px page-coloured ring.
const OVERLAP = '-ms-2 first:ms-0 ring-2 ring-background'

// QA #17.7: "A A M" could not be told apart. A person's avatar is tinted by their id, so the same
// person is the same colour wherever a stack draws them. The tint is a light mix of a theme token
// into the page background, under the foreground text: it reads in both themes.
const TINTS = ['chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5', 'info', 'success', 'destructive'] as const

/** A stable tint for `id` (a 32-bit string hash into `TINTS`). */
function avatarTint(id: string): string {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (Math.imul(h, 31) + id.charCodeAt(i)) | 0
  const token = TINTS[Math.abs(h) % TINTS.length]
  return `color-mix(in oklab, var(--${token}) 24%, var(--background))`
}

/**
 * Overlapping avatars for "who is on this": members, assignees, viewers. One
 * image (or one button, with `onClick`) named by `label`; the people inside are
 * decoration, and a "+N" chip counts the rest.
 */
export function AvatarStack({
  people,
  label,
  max = 3,
  size = 28,
  onClick,
  className,
  'data-testid': testId = 'avatar-stack',
}: AvatarStackProps) {
  const shown = people.slice(0, Math.max(0, max))
  const overflow = people.length - shown.length

  const members = (
    <>
      {shown.map((person) => (
        // Decoration for assistive tech (the stack is named by `label`); the name is a hover tooltip.
        <AvatarRoot key={person.id} size={size} aria-hidden="true" title={person.name} className={OVERLAP}>
          {person.imageUrl && <AvatarImage src={person.imageUrl} alt="" />}
          <AvatarFallback className="font-semibold text-foreground" style={{ backgroundColor: avatarTint(person.id) }}>
            {initialsOf(person.name)}
          </AvatarFallback>
        </AvatarRoot>
      ))}
      {overflow > 0 && (
        <span
          aria-hidden="true"
          title={people.slice(shown.length).map((p) => p.name).join(', ')}
          className={cn(
            'inline-flex shrink-0 items-center justify-center rounded-full bg-secondary px-1 text-xs font-medium tabular-nums text-muted-foreground',
            CHIP_SIZE_CLASSES[size],
            OVERLAP,
          )}
        >
          {/* <bdi>: a bare "+" is a neutral character that an RTL page turns to "N+". */}
          <bdi>+{formatNumber(overflow)}</bdi>
        </span>
      )}
    </>
  )

  if (onClick) {
    return (
      <button
        type="button"
        aria-label={label}
        onClick={onClick}
        data-testid={testId}
        className={cn(
          'inline-flex items-center rounded-full',
          'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo',
          className,
        )}
      >
        {members}
      </button>
    )
  }

  return (
    <div role="img" aria-label={label} data-testid={testId} className={cn('inline-flex items-center', className)}>
      {members}
    </div>
  )
}
