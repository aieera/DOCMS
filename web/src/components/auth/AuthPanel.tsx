import type { ReactNode } from 'react'
import { Search, Shield, Sparkles, type LucideIcon } from 'lucide-react'
import { Trans, useTranslation } from 'react-i18next'

import { BrandMark } from '@/components/layout/brand-mark'
import { useTheme } from '@/components/layout/theme-provider'
import { FileTypeTile } from '@/components/ui/FileIcon'
import { cn } from '@/lib/cn'

// The product panel beside the sign-in form (SP6 4.2). It carries the `dark` class, so the dark
// token set applies inside it whatever the page theme is (`bg-background` is #0a0a0a,
// `text-muted-foreground` #a1a1a1, `bg-card` #171717); in the dark page theme it also draws a
// seam at its inline end, where it meets the form column's own near-black.
//
// The panel is an <aside> after the form in the DOM, so Tab and readers reach the form first; the
// shell draws it at the inline start from 961px and hides it below that (`className`). Its headline
// is an h2: the step heading in the form column is the page's one h1 (QA #5).
//
// "Need access?" is not repeated here: the form footer carries it at every width, and at 961px and
// up the two would stand side by side (PF-39). `my-auto` on the middle block keeps the brand at the
// top and the pitch centred in the rest of the column, as the canvas composes it.
const POINTS: ReadonlyArray<{ icon: LucideIcon; title: string; body: string }> = [
  { icon: Search, title: 'panel.search_title', body: 'panel.search_body' },
  { icon: Sparkles, title: 'panel.ask_title', body: 'panel.ask_body' },
  { icon: Shield, title: 'panel.govern_title', body: 'panel.govern_body' },
]

// The matched word in a search hit, as the product's own results mark it.
const MATCH = 'rounded-[3px] bg-white/[.12] px-0.5 text-foreground'

export function AuthPanel({ className }: { className?: string }) {
  const { t, ready } = useTranslation('auth')
  const { resolved } = useTheme()
  if (!ready) return null

  return (
    <aside
      aria-label={t('panel.label')}
      className={cn(
        'dark flex flex-col justify-between gap-10 bg-background px-12 py-10 text-sm text-foreground',
        resolved === 'dark' && 'border-e border-border',
        className,
      )}
    >
      <div className="flex items-center gap-2.5">
        <BrandMark size={36} tone="inverse" />
        <span className="text-base font-semibold">SeDoc</span>
      </div>

      <div className="my-auto flex max-w-[520px] flex-col gap-8">
        <div>
          <h2 className="auth-display">{t('panel.headline')}</h2>
          <p className="mt-3.5 text-base leading-[26px] text-muted-foreground">{t('panel.lead')}</p>
        </div>

        <ul className="flex flex-col gap-[18px]">
          {POINTS.map(({ icon: Icon, title, body }) => (
            <li key={title} className="flex items-start gap-3.5">
              <span
                aria-hidden="true"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] bg-white/[.08]"
              >
                <Icon className="h-4 w-4" />
              </span>
              <div>
                <p className="font-medium">{t(title)}</p>
                <p className="mt-0.5 text-muted-foreground">{t(body)}</p>
              </div>
            </li>
          ))}
        </ul>

        {/* Decoration: a search and two hits. Out of the accessibility tree, and gone on a
            short viewport, where it would push the pitch off the screen. */}
        <div
          aria-hidden="true"
          className="flex max-w-[460px] flex-col gap-2.5 rounded-[14px] border border-white/[.12] bg-card p-3.5 [@media(max-height:759px)]:hidden"
        >
          <div className="flex h-9 items-center gap-2 rounded-lg border border-white/10 bg-background px-3 text-muted-foreground">
            <Search className="h-3.5 w-3.5 shrink-0" />
            <span className="text-foreground">{t('panel.sample_query')}</span>
          </div>
          <Hit kind="pdf" name={t('panel.sample_doc1')}>
            <Trans i18nKey="panel.sample_snip1" ns="auth" components={[<mark key="m" className={MATCH} />]} />
          </Hit>
          <Hit kind="sheet" name={t('panel.sample_doc2')} divided>
            <Trans i18nKey="panel.sample_snip2" ns="auth" components={[<mark key="m" className={MATCH} />]} />
          </Hit>
        </div>
      </div>
    </aside>
  )
}

function Hit({
  kind,
  name,
  divided,
  children,
}: {
  kind: 'pdf' | 'sheet'
  name: string
  divided?: boolean
  children: ReactNode
}) {
  return (
    <div className={cn('flex gap-2.5 px-1 py-2', divided && 'border-t border-white/[.08]')}>
      <FileTypeTile kind={kind} size={28} />
      <div className="min-w-0">
        <p className="text-[13px] font-medium">{name}</p>
        <p className="text-xs leading-[18px] text-muted-foreground">{children}</p>
      </div>
    </div>
  )
}
