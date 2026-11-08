import { describe, it, expect, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import i18n from 'i18next'
import userEvent from '@testing-library/user-event'
import { Bell, FileText, Stamp } from 'lucide-react'

import { toneVar } from '@/lib/tones'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { KpiCard } from '../KpiCard'
import arCommon from '../../../../public/locales/ar/common.json'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ children, to, search, ...rest }:
    { children: React.ReactNode; to?: string; search?: Record<string, string> } & Record<string, unknown>) =>
    <a href={search ? `${to}?${new URLSearchParams(search).toString()}` : to} {...rest}>{children}</a>,
}))

// Fourteen months: the first two (100 each) fall outside the 12-bar window,
// so if they were drawn the scale would be 100, not 10.
const series = [100, 100, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 5].map((value, i) => ({
  label: `M${i}`, iso: `2025-01-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`, value,
}))

describe('KpiCard', () => {
  it('renders a link named "{label}: {value}, {hint}" for the href variant', () => {
    render(<KpiCard icon={FileText} label="Documents" value={4} hint="across 1 workspace" href="/workspaces" />)
    const link = screen.getByRole('link', { name: 'Documents: 4, across 1 workspace' })
    expect(link).toHaveAttribute('href', '/workspaces')
  })

  it('carries search params on the link', () => {
    render(
      <KpiCard icon={Stamp} label="Awaiting approval" value={1} hint="waiting since today"
        href="/tasks" search={{ tab: 'approvals' }} />,
    )
    expect(screen.getByRole('link', { name: 'Awaiting approval: 1, waiting since today' }))
      .toHaveAttribute('href', '/tasks?tab=approvals')
  })

  it('renders a button with the same accessible name for the onClick variant, and no link', async () => {
    const onClick = vi.fn()
    render(<KpiCard icon={Bell} label="Unread" value={3} hint="notifications" onClick={onClick} />)
    const button = screen.getByRole('button', { name: 'Unread: 3, notifications' })
    expect(button).toHaveAttribute('type', 'button')
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    await userEvent.click(button)
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('renders kpi-failed, and a name that says unavailable, when isError is set', () => {
    const { container } = render(
      <KpiCard icon={Bell} label="Unread" value={undefined} isError hint="unable to load" onClick={vi.fn()} />,
    )
    expect(container.querySelector('[data-testid="kpi-failed"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="kpi-skeleton"]')).toBeNull()
    expect(screen.getByRole('button', { name: 'Unread: unavailable' })).toBeInTheDocument()
  })

  it('names a failed card "unavailable" in Arabic too', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      render(<KpiCard icon={Bell} label="غير المقروءة" value={undefined} isError hint="x" onClick={vi.fn()} />)
      const name = arCommon.dashboard.kpi.unavailable_aria.replace('{{label}}', 'غير المقروءة')
      expect(screen.getByRole('button', { name })).toBeInTheDocument()
      expect(name).not.toMatch(/unavailable/)
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })

  it('is a bordered 14px-radius card with the small shadow, a hover border and the focus halo — never neumorphic', () => {
    render(<KpiCard icon={FileText} label="Documents" value={4} href="/workspaces" />)
    const card = screen.getByRole('link')
    expect(card).toHaveClass('rounded-xl', 'border', 'border-border', 'bg-card', 'shadow-sm', 'p-5')
    expect(card.className).toMatch(/hover:border-/)
    expect(card).toHaveClass('focus-visible:shadow-focus-halo')
    expect(card.className).not.toMatch(/shadow-neu/)
  })

  // The 12/16 caption must survive cn(): an unregistered `text-caption` was
  // merged away by the tone colour, so the hint rendered at the body size and
  // the card grew by 8px when data arrived.
  it('renders the hint in the caption style next to its tone colour', () => {
    const { rerender } = render(
      <KpiCard icon={FileText} label="Documents" value={4} hint="across 1 workspace" href="/workspaces" />,
    )
    expect(screen.getByTestId('kpi-hint')).toHaveClass('text-caption', 'text-muted-foreground', 'min-h-4')
    rerender(
      <KpiCard icon={FileText} label="Open tasks" value={2} hint="1 overdue" hintTone="alert" href="/tasks" />,
    )
    expect(screen.getByTestId('kpi-hint')).toHaveClass('text-caption', 'text-destructive')
    // The dark red meets AA on the card, so the alert cue is red in dark too.
    expect(screen.getByTestId('kpi-hint').className).not.toMatch(/dark:text-/)
  })

  it('renders the numeral in the metric style', async () => {
    render(<KpiCard icon={FileText} label="Documents" value={7} href="/workspaces" />)
    expect(await screen.findByText('7', {}, { timeout: 2000 })).toHaveClass('text-metric')
  })

  it('draws the last 12 points of the series as bars scaled to the largest', () => {
    const { container } = render(
      <KpiCard icon={FileText} label="Documents" value={4} sparkline={series} href="/workspaces" />,
    )
    const slot = container.querySelector('[data-testid="kpi-sparkline"]')
    expect(slot).toHaveClass('flex', 'h-6', 'items-end', 'gap-0.5')
    expect(slot).toHaveAttribute('aria-hidden', 'true')
    const bars = container.querySelectorAll<HTMLElement>('[data-testid="kpi-sparkline-bar"]')
    expect(bars).toHaveLength(12)
    expect([...bars].map((b) => b.style.height))
      .toEqual(['0%', '10%', '20%', '30%', '40%', '50%', '60%', '70%', '80%', '90%', '100%', '50%'])
  })
})

// QA #10: two cards across a 390px phone leave ~120px inside each; the 96px sparkline would squeeze
// the figure to nothing. It is decoration (aria-hidden), so a phone drops it, and the card's inset is 16.
describe('KpiCard on a phone', () => {
  it('drops the sparkline and tightens the inset at 640px and below', () => {
    const { container } = render(
      <KpiCard icon={FileText} label="Documents" value={4} sparkline={series} href="/workspaces" />,
    )
    expect(container.querySelector('[data-testid="kpi-sparkline"]')).toHaveClass('max-[640px]:hidden')
    expect(screen.getByRole('link')).toHaveClass('p-5', 'max-[640px]:p-4')
  })
})

// QA #17.6: two cards across a phone cut "Awaiting approval" and its hint; both read whole in a tooltip.
describe('KpiCard tooltips', () => {
  it('puts the label and the hint in a tooltip, in both densities', () => {
    const { unmount } = render(<KpiCard icon={Stamp} label="Awaiting approval" value={2} hint="Oldest waiting 3 days" href="/tasks" />)
    expect(screen.getByText('Awaiting approval')).toHaveAttribute('title', 'Awaiting approval')
    expect(screen.getByText('Oldest waiting 3 days')).toHaveAttribute('title', 'Oldest waiting 3 days')
    unmount()
    render(<KpiCard density="compact" label="Awaiting approval" value={2} hint="Oldest waiting 3 days" />)
    expect(screen.getByText('Awaiting approval')).toHaveAttribute('title', 'Awaiting approval')
    expect(screen.getByText('Oldest waiting 3 days')).toHaveAttribute('title', 'Oldest waiting 3 days')
  })
})

describe('KpiCard static target', () => {
  it('renders a named group — no link, no button — when there is no href or onClick', () => {
    render(<KpiCard label="Open" value={12} hint="across 3 queues" />)
    // The hint joins the name exactly as it does for a link or a button.
    expect(screen.getByRole('group', { name: 'Open: 12, across 3 queues' })).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('keeps the accessible name format "Open: 12" when there is no hint', () => {
    render(<KpiCard label="Open" value={12} />)
    expect(screen.getByRole('group', { name: 'Open: 12' })).toBeInTheDocument()
  })

  it('is not an interactive surface: no hover border, no focus ring, not focusable', () => {
    render(<KpiCard label="Open" value={12} />)
    const card = screen.getByRole('group')
    expect(card.tagName).toBe('DIV')
    expect(card).toHaveClass('rounded-xl', 'border', 'border-border', 'bg-card', 'shadow-sm')
    expect(card.className).not.toMatch(/hover:/)
    expect(card.className).not.toMatch(/focus-visible:/)
    expect(card).not.toHaveAttribute('tabindex')
  })

  it('groups digits through formatNumber in the name', () => {
    render(<KpiCard label="Open" value={1234} />)
    expect(screen.getByRole('group', { name: 'Open: 1,234' })).toBeInTheDocument()
  })

  it.each(AXE_MODES)('has no axe violations as a static group in %s', async (mode) => {
    const { container } = render(inMode(<KpiCard label="Open" value={12} hint="across 3 queues" />, mode))
    await expectNoAxeViolations(container)
  })
})

describe('KpiCard default density without an icon', () => {
  it('draws no icon and uses the Reports metrics (px-5 py-[18px] gap-2.5)', () => {
    const { container } = render(<KpiCard label="Documents" value={4} href="/workspaces" />)
    const card = screen.getByRole('link')
    expect(card).toHaveClass('px-5', 'py-[18px]', 'gap-2.5')
    expect(card).not.toHaveClass('p-5')
    expect(container.querySelector('svg')).toBeNull()
    expect(screen.getByText('Documents')).toHaveClass('text-sm', 'font-medium', 'text-muted-foreground')
  })

  it('keeps today\'s p-5 gap-2 card and the icon when an icon is given', () => {
    const { container } = render(<KpiCard icon={FileText} label="Documents" value={4} href="/workspaces" />)
    const card = screen.getByRole('link')
    expect(card).toHaveClass('p-5', 'gap-2')
    expect(card).not.toHaveClass('py-[18px]')
    expect(container.querySelector('svg')).not.toBeNull()
  })

  it('shows no icon in the label row of the loading or failed card either', () => {
    const { container, rerender } = render(<KpiCard label="Documents" value={undefined} href="/workspaces" />)
    expect(container.querySelector('svg')).toBeNull()
    rerender(<KpiCard label="Documents" value={undefined} isError href="/workspaces" />)
    // The only svg is the failed mark, inside kpi-failed.
    expect(container.querySelectorAll('svg')).toHaveLength(1)
    expect(container.querySelector('[data-testid="kpi-failed"] svg')).not.toBeNull()
  })

  it('renders the numeral in the metric style, tightened to -0.025em (Reports 28/32 600)', async () => {
    render(<KpiCard label="Documents" value={7} href="/workspaces" />)
    expect(await screen.findByText('7', {}, { timeout: 2000 }))
      .toHaveClass('text-metric', 'tracking-tight', 'text-foreground')
  })

  it('tightens the failed dash the same way', () => {
    render(<KpiCard label="Documents" value={undefined} isError href="/workspaces" />)
    expect(screen.getByText('—')).toHaveClass('text-metric', 'tracking-tight')
  })

  it('leaves the numeral and the failed dash of the icon card at plain text-metric', async () => {
    const { rerender } = render(<KpiCard icon={FileText} label="Documents" value={7} href="/workspaces" />)
    const numeral = await screen.findByText('7', {}, { timeout: 2000 })
    expect(numeral).toHaveClass('text-metric')
    expect(numeral).not.toHaveClass('tracking-tight')
    rerender(<KpiCard icon={FileText} label="Documents" value={undefined} isError href="/workspaces" />)
    expect(screen.getByText('—')).not.toHaveClass('tracking-tight')
  })
})

describe('KpiCard compact density', () => {
  it('is a row card: padding 14/16, gap 12, centred', () => {
    render(<KpiCard density="compact" label="Open" value={12} />)
    const card = screen.getByRole('group', { name: 'Open: 12' })
    expect(card).toHaveClass('flex', 'flex-row', 'items-center', 'gap-3', 'px-4', 'py-3.5')
    expect(card).toHaveClass('rounded-xl', 'border', 'border-border', 'bg-card', 'shadow-sm')
    expect(card).not.toHaveClass('flex-col')
  })

  it('draws a 36px muted tile holding an 8px dot in the tone colour, and no icon', () => {
    const { container } = render(
      <KpiCard icon={FileText} density="compact" tone="chart-1" label="Open" value={12} />,
    )
    const dot = screen.getByTestId('kpi-dot')
    expect(dot.style.backgroundColor).toBe('var(--chart-1)')
    expect(dot).toHaveClass('h-2', 'w-2', 'rounded-full')
    expect(dot).toHaveAttribute('aria-hidden', 'true')
    const tile = dot.parentElement as HTMLElement
    expect(tile).toHaveClass('h-9', 'w-9', 'rounded-md', 'bg-muted')
    // The icon is given but not drawn in compact.
    expect(container.querySelector('svg')).toBeNull()
  })

  it('draws the dot in the muted foreground when no tone is given', () => {
    render(<KpiCard density="compact" label="Open" value={12} />)
    expect(screen.getByTestId('kpi-dot').style.backgroundColor).toBe('var(--muted-foreground)')
  })

  it('names the group with the value alone — the decorative dot adds nothing to it', () => {
    render(<KpiCard density="compact" tone="destructive" label="Open" value={12} />)
    expect(screen.getByRole('group', { name: 'Open: 12' })).toBeInTheDocument()
  })

  it('sets the value at 22/26 semibold tabular over a 12px muted label', async () => {
    render(<KpiCard density="compact" label="Open" value={12} />)
    const value = await screen.findByText('12', {}, { timeout: 2000 })
    expect(value).toHaveClass('text-[22px]', 'leading-[26px]', 'font-semibold', 'tabular-nums')
    expect(value).not.toHaveClass('text-metric')
    expect(screen.getByText('Open')).toHaveClass('text-xs', 'text-muted-foreground')
    // value first, label under it
    expect(value.compareDocumentPosition(screen.getByText('Open')) & Node.DOCUMENT_POSITION_FOLLOWING)
      .toBeTruthy()
  })

  it('renders the hint under the value and label', () => {
    render(<KpiCard density="compact" label="Open" value={12} hint="first 100 open tasks" />)
    const hint = screen.getByTestId('kpi-hint')
    expect(hint).toHaveTextContent('first 100 open tasks')
    expect(hint).toHaveClass('text-xs', 'text-muted-foreground')
    expect(screen.getByText('Open').compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING)
      .toBeTruthy()
    expect(screen.getByRole('group', { name: 'Open: 12, first 100 open tasks' })).toBeInTheDocument()
  })

  it('renders no hint line when none is given', () => {
    render(<KpiCard density="compact" label="Open" value={12} />)
    expect(screen.queryByTestId('kpi-hint')).not.toBeInTheDocument()
  })

  it('shows the skeleton, and no hint text, while value is undefined', () => {
    render(<KpiCard density="compact" label="Open" value={undefined} hint="first 100 open tasks" />)
    expect(screen.getByTestId('kpi-skeleton')).toBeInTheDocument()
    expect(screen.queryByTestId('kpi-failed')).not.toBeInTheDocument()
    expect(screen.queryByText('first 100 open tasks')).not.toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Open' })).toBeInTheDocument()
  })

  it('shows kpi-failed, an "unavailable" name and the alert-toned hint when isError is set', () => {
    render(
      <KpiCard density="compact" label="Open" value={undefined} isError hint="unable to load" />,
    )
    expect(screen.getByTestId('kpi-failed')).toBeInTheDocument()
    expect(screen.queryByTestId('kpi-skeleton')).not.toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Open: unavailable' })).toBeInTheDocument()
    expect(screen.getByTestId('kpi-hint')).toHaveClass('text-destructive')
  })

  it('draws the dot muted on a failed card whatever the tone — a positive colour must not sit on a failed number', () => {
    render(<KpiCard density="compact" tone="chart-2" label="Open" value={undefined} isError hint="unable to load" />)
    expect(screen.getByTestId('kpi-dot').style.backgroundColor).toBe(toneVar('muted'))
  })

  it('keeps the tone on the dot while loading', () => {
    render(<KpiCard density="compact" tone="chart-2" label="Open" value={undefined} />)
    expect(screen.getByTestId('kpi-dot').style.backgroundColor).toBe(toneVar('chart-2'))
  })

  it('tones the hint destructive for hintTone="alert" without an error', () => {
    const { rerender } = render(
      <KpiCard density="compact" label="Open" value={12} hint="3 overdue" hintTone="alert" />,
    )
    expect(screen.getByTestId('kpi-hint')).toHaveClass('text-xs', 'text-destructive')
    expect(screen.getByTestId('kpi-hint')).not.toHaveClass('text-muted-foreground')
    expect(screen.queryByTestId('kpi-failed')).not.toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Open: 12, 3 overdue' })).toBeInTheDocument()
    rerender(<KpiCard density="compact" label="Open" value={12} hint="3 overdue" />)
    expect(screen.getByTestId('kpi-hint')).toHaveClass('text-muted-foreground')
    expect(screen.getByTestId('kpi-hint')).not.toHaveClass('text-destructive')
  })

  it('stays a link with the hover border and focus halo when it has an href', () => {
    render(<KpiCard density="compact" label="Open" value={12} href="/tasks" />)
    const card = screen.getByRole('link', { name: 'Open: 12' })
    expect(card).toHaveClass('flex-row', 'px-4', 'py-3.5', 'focus-visible:shadow-focus-halo')
    expect(card.className).toMatch(/hover:border-/)
  })

  it('stays a button when it has an onClick', async () => {
    const onClick = vi.fn()
    render(<KpiCard density="compact" label="Open" value={12} onClick={onClick} />)
    await userEvent.click(screen.getByRole('button', { name: 'Open: 12' }))
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(inMode(
      <KpiCard density="compact" tone="chart-1" label="Open" value={12} hint="first 100 open tasks" />,
      mode,
    ))
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('has no axe violations while loading in %s', async (mode) => {
    const { container } = render(inMode(<KpiCard density="compact" label="Open" value={undefined} />, mode))
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('has no axe violations when failed in %s', async (mode) => {
    const { container } = render(inMode(
      <KpiCard density="compact" label="Open" value={undefined} isError hint="unable to load" />,
      mode,
    ))
    await expectNoAxeViolations(container)
  })
})

describe('KpiCard target types', () => {
  // Compile-time only: the function is never called. tsc fails the build if an
  // expected error below stops being one, i.e. if the target union loosens.
  it('rejects href with onClick, and search without href, at compile time', () => {
    const compileOnly = () => (
      <>
        {/* @ts-expect-error a card navigates or acts, never both */}
        <KpiCard label="x" value={1} href="/a" onClick={() => {}} />
        {/* @ts-expect-error search params belong to an href */}
        <KpiCard label="x" value={1} search={{ tab: 'a' }} />
        {/* @ts-expect-error search params belong to an href, not to an onClick */}
        <KpiCard label="x" value={1} search={{ tab: 'a' }} onClick={() => {}} />
      </>
    )
    expect(compileOnly).toBeTypeOf('function')
  })
})
