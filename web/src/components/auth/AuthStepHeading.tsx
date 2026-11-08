import type { ReactNode, Ref } from 'react'

// The heading of a sign-in step: an optional 48px icon tile, the page's one <h1>, and a lead.
//
// The h1 takes focus from code (tabIndex -1) when a step opens that has no field to focus, and
// `id` lets the step's <form aria-labelledby> name itself from it, so entering the form announces
// the step. The product panel's headline is an h2 (QA #5: one h1 per page), so this is the only h1
// on a sign-in page. `.auth-title` (globals.css) sets the type: 26/32 600, no tracking in Arabic.
// `lead` is a node, not a string, so a step can put a <bdi dir="ltr"> tenant or email inside it.
// `headingRef` is for a step whose focus on entry is the h1 itself.
export interface AuthStepHeadingProps {
  id: string
  title: string
  lead?: ReactNode
  icon?: ReactNode
  headingRef?: Ref<HTMLHeadingElement>
}

export function AuthStepHeading({ id, title, lead, icon, headingRef }: AuthStepHeadingProps) {
  return (
    <div>
      {icon ? (
        <div
          aria-hidden="true"
          className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-muted text-foreground"
        >
          {icon}
        </div>
      ) : null}
      {/* Focused from code to say where the reader is, never by Tab: no ring (seat A M-4), as the
          settings headings. */}
      <h1 id={id} ref={headingRef} tabIndex={-1} className="auth-title focus-visible:outline-none">
        {title}
      </h1>
      {lead ? <p className="mt-1.5 text-sm text-muted-foreground">{lead}</p> : null}
    </div>
  )
}
