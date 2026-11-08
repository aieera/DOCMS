import { describe, it, expect } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import i18n from 'i18next'

import { LifecycleBadge } from '@/components/documents/LifecycleBadge'
import { LIFECYCLE_STATES, LIFECYCLE_TONE, normalizeLifecycleState } from '@/lib/lifecycle'
import { toneVar } from '@/lib/tones'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'

// The tone a badge actually paints: the dot's background, or the icon's colour
// when the state swaps the dot for an icon.
function paintedTone(root: HTMLElement): string {
  const dot = root.querySelector<HTMLElement>('span[aria-hidden="true"]')
  if (dot) return dot.style.backgroundColor
  const svg = root.querySelector('svg') as unknown as HTMLElement | null
  return svg?.style.color ?? ''
}

describe('<LifecycleBadge>', () => {
  it('reads "Approved" with the chart-2 dot for the active proto enum', () => {
    const { container } = render(<LifecycleBadge state="LIFECYCLE_STATE_ACTIVE" />)
    const root = screen.getByTestId('lifecycle-badge')
    expect(root).toHaveTextContent('Approved')
    expect(root).toHaveAttribute('data-state', 'active')
    const dot = container.querySelector<HTMLElement>('span[aria-hidden="true"]')
    expect(dot?.style.backgroundColor).toBe('var(--chart-2)')
  })

  it('reads "Legal hold" with a lock icon and no dot for legal_hold', () => {
    const { container } = render(<LifecycleBadge state="legal_hold" />)
    const root = screen.getByTestId('lifecycle-badge')
    expect(root).toHaveTextContent('Legal hold')
    expect(root).toHaveAttribute('data-state', 'legal_hold')
    expect(container.querySelector('svg')).not.toBeNull()
    expect(container.querySelector('span[aria-hidden="true"]')).toBeNull()
  })

  it('shows no icon for the other states', () => {
    const { container } = render(<LifecycleBadge state="draft" />)
    expect(container.querySelector('svg')).toBeNull()
  })

  it('reads the legacy "published" as Approved', () => {
    render(<LifecycleBadge state="published" />)
    const root = screen.getByTestId('lifecycle-badge')
    expect(root).toHaveTextContent('Approved')
    expect(root).toHaveAttribute('data-state', 'active')
  })

  it.each([null, undefined, '', 'LIFECYCLE_STATE_UNSPECIFIED'])('renders nothing for %j', (state) => {
    const { container } = render(<LifecycleBadge state={state} />)
    expect(container).toBeEmptyDOMElement()
  })

  // lifecycleVariant() (legacy) disagrees with LIFECYCLE_TONE for these three;
  // the badge must follow the tone map, never the legacy variant.
  it.each(['published', 'retained', 'LIFECYCLE_STATE_LEGAL_HOLD'])(
    'paints %s in the tone LIFECYCLE_TONE gives its normalised state',
    (raw) => {
      render(<LifecycleBadge state={raw} />)
      const root = screen.getByTestId('lifecycle-badge')
      const normalized = normalizeLifecycleState(raw)
      expect(normalized).not.toBeNull()
      expect(normalized).not.toBe('unknown')
      expect(paintedTone(root)).toBe(toneVar(LIFECYCLE_TONE[normalized as keyof typeof LIFECYCLE_TONE]))
    },
  )

  it.each(LIFECYCLE_STATES)('paints %s in its LIFECYCLE_TONE', (state) => {
    render(<LifecycleBadge state={state} />)
    expect(paintedTone(screen.getByTestId('lifecycle-badge'))).toBe(toneVar(LIFECYCLE_TONE[state]))
  })

  it('shows a state this build does not know as sentence case, in the muted tone', () => {
    render(<LifecycleBadge state="LIFECYCLE_STATE_UNDER_EMBARGO" />)
    const root = screen.getByTestId('lifecycle-badge')
    expect(root).toHaveTextContent('Under embargo')
    expect(root).toHaveAttribute('data-state', 'unknown')
    expect(paintedTone(root)).toBe('var(--muted-foreground)')
  })

  it('size="sm" is the small badge', () => {
    render(<LifecycleBadge state="draft" size="sm" />)
    expect(screen.getByTestId('lifecycle-badge')).toHaveClass('h-5', 'px-1.5', 'text-[11px]')
  })

  it('takes className and a data-testid override', () => {
    render(<LifecycleBadge state="draft" className="ms-2" data-testid="row-state" />)
    expect(screen.getByTestId('row-state')).toHaveClass('ms-2')
    expect(screen.queryByTestId('lifecycle-badge')).toBeNull()
  })

  it('relabels in Arabic with «موافق عليه» for active', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      render(<LifecycleBadge state="active" />)
      expect(screen.getByTestId('lifecycle-badge')).toHaveTextContent(arCommon.lifecycle.active)
      expect(arCommon.lifecycle.active).toBe('موافق عليه')
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })

  it('relabels when the language changes under a mounted badge', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    render(<LifecycleBadge state="draft" />)
    expect(screen.getByTestId('lifecycle-badge')).toHaveTextContent('Draft')
    try {
      await act(async () => { await i18n.changeLanguage('ar') })
      expect(screen.getByTestId('lifecycle-badge')).toHaveTextContent(arCommon.lifecycle.draft)
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(
      inMode(
        <div>
          {LIFECYCLE_STATES.map((s) => (
            <LifecycleBadge key={s} state={s} />
          ))}
          <LifecycleBadge state="draft" size="sm" />
        </div>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
