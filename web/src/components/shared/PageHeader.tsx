import { useContext, type ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { PageLayoutContext } from '@/components/layout/page-layout'

interface PageHeaderProps {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  className?: string
  // When true, drops the bottom margin so a sticky page toolbar
  // can dock directly underneath without a gap.
  noMargin?: boolean
  // 'section' renders an h2 at section scale — for components that
  // used to be standalone pages but now live inside a tabbed page
  // that already carries the h1 (admin consolidation): two full-size
  // page titles stacked on one screen read as a bug.
  variant?: 'page' | 'section'
  // The next three belong to the page variant; 'section' ignores them.
  // An icon (or similar) for the 44px tile in front of the title. Setting it
  // switches the header to the rich variant used by object pages.
  leading?: ReactNode
  // Badges and the like, on the title's line, after it.
  titleAddon?: ReactNode
  // Sits before the actions at the inline end (e.g. an AvatarStack).
  aside?: ReactNode
}

// Standard page heading row used at the top of every authenticated
// route. Title + optional description on the left, optional action
// buttons on the right. Wraps on small viewports so the actions
// don't squeeze the title.
export function PageHeader({
  title,
  description,
  actions,
  className,
  noMargin,
  variant = 'page',
  leading,
  titleAddon,
  aside,
}: PageHeaderProps) {
  // A PageLayout spaces its blocks with its own gap, so a header in its
  // header slot must not add a margin on top.
  const inLayout = useContext(PageLayoutContext)
  const isSection = variant === 'section'
  const rich = !isSection && Boolean(leading)
  const Heading = isSection ? 'h2' : 'h1'

  const heading = (
    <Heading
      // dir="auto" per run of text, not per page. With the UI in
      // Arabic the page direction is RTL, so an English sentence
      // rendered inside it has its trailing punctuation moved to the
      // front — ".Manage tenant-wide policy" instead of "Manage
      // tenant-wide policy." Letting the browser pick the direction
      // from the first strong character fixes that for English copy,
      // untranslated strings and Latin document titles alike, and
      // changes nothing for Arabic content.
      dir="auto"
      className={cn(
        'text-foreground',
        isSection && 'text-lg font-semibold tracking-tight',
        // .page-title carries its own Arabic reset (no letter-spacing, which
        // breaks the joins of connected script); the rich title must do the same.
        rich && 'text-xl leading-7 font-semibold tracking-[-0.025em] rtl:tracking-normal',
        !isSection && !rich && 'page-title',
      )}
    >
      {title}
    </Heading>
  )

  const titleBlock = (
    <div className="min-w-0">
      {titleAddon && !isSection ? (
        <div className="flex flex-wrap items-center gap-2">
          {heading}
          {titleAddon}
        </div>
      ) : (
        heading
      )}
      {description && (
        // <div> not <p>: the description slot accepts arbitrary
        // ReactNode and several call sites pass <Skeleton/> (a
        // <div>) or composed flex rows. <p> caused validateDOMNesting
        // warnings and broke React rendering on those routes.
        <div
          dir="auto"
          className={cn(
            'text-sm text-muted-foreground',
            isSection ? 'mt-1' : 'mt-0.5 max-w-[680px]',
          )}
        >
          {description}
        </div>
      )}
    </div>
  )

  if (isSection) {
    return (
      <div
        className={cn(
          'flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between',
          noMargin || inLayout ? '' : 'mb-4',
          className,
        )}
      >
        {titleBlock}
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
    )
  }

  return (
    <div
      className={cn(
        'flex flex-wrap justify-between gap-4',
        rich ? 'items-center' : 'items-end',
        noMargin || inLayout ? '' : 'mb-6',
        className,
      )}
    >
      {rich ? (
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] bg-muted [&_svg]:h-5 [&_svg]:w-5">
            {leading}
          </div>
          {titleBlock}
        </div>
      ) : (
        titleBlock
      )}
      {(aside || actions) && (
        <div className="flex flex-wrap items-center gap-2">
          {aside}
          {actions}
        </div>
      )}
    </div>
  )
}
