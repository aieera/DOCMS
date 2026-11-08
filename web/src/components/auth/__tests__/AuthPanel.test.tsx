import { afterEach, describe, expect, it } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import i18n from 'i18next'

import { AuthPanel } from '../AuthPanel'
import { ThemeProvider } from '@/components/layout/theme-provider'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { findLiteralText, installPseudoLocale } from '@/test/pseudoLocale'
import enAuth from '../../../../public/locales/en/auth.json'
import arAuth from '../../../../public/locales/ar/auth.json'

afterEach(async () => {
  localStorage.clear()
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

const panel = () => screen.getByRole('complementary', { name: 'About SeDoc' })
const renderPanel = (mode: 'light' | 'dark' = 'light') =>
  render(
    <ThemeProvider defaultMode={mode}>
      <AuthPanel />
    </ThemeProvider>,
  )

describe('<AuthPanel>', () => {
  it('is the aside named "About SeDoc", on the dark token set in both themes', () => {
    renderPanel()
    expect(panel().tagName).toBe('ASIDE')
    expect(panel()).toHaveClass('dark', 'flex', 'flex-col', 'justify-between', 'gap-10', 'bg-background', 'px-12', 'py-10', 'text-foreground')
  })

  it('takes the layout classes of its caller', () => {
    render(
      <ThemeProvider>
        <AuthPanel className="hidden min-[961px]:flex min-[961px]:order-first" />
      </ThemeProvider>,
    )
    expect(panel()).toHaveClass('hidden', 'min-[961px]:flex', 'min-[961px]:order-first')
    // `hidden` replaced the base `flex`: below 961px it must not display.
    expect(panel()).not.toHaveClass('flex')
  })

  it('has the headline as an h2 (the step heading is the page\'s one h1), with the lead', () => {
    renderPanel()
    const h2 = within(panel()).getByRole('heading', { level: 2, name: 'Your documents, organized and answerable.' })
    expect(h2).toHaveClass('auth-display')
    expect(within(panel()).queryByRole('heading', { level: 1 })).toBeNull()
    expect(within(panel()).getByText(/One secure place for your team's files/)).toHaveClass('text-muted-foreground')
  })

  it('brands the panel with the inverse 36px mark and the SeDoc wordmark', () => {
    const { container } = renderPanel()
    const tile = container.querySelector('[aria-hidden="true"].bg-foreground')
    expect(tile).toHaveClass('h-9', 'w-9', 'rounded-[9px]', 'text-background')
    expect(within(panel()).getByText('SeDoc')).toHaveClass('text-base', 'font-semibold')
  })

  it('lists the three things the product does', () => {
    renderPanel()
    const items = within(panel()).getAllByRole('listitem')
    expect(items).toHaveLength(3)
    for (const title of ['Search inside every file', 'Ask in plain language', 'Approvals, retention and audit']) {
      expect(within(panel()).getByText(title)).toHaveClass('font-medium')
    }
    expect(within(panel()).getByText('Search the words inside your documents, not just their names.')).toBeInTheDocument()
    expect(within(panel()).getByText('Get answers from the documents you can see, with links to the source.')).toBeInTheDocument()
    expect(within(panel()).getByText('Every workspace is permission-scoped, and every change is recorded.')).toBeInTheDocument()
  })

  it('shows a sample search that is decoration: hidden from readers, and gone on a short viewport', () => {
    renderPanel()
    const query = screen.getByText('renewal notice period')
    const sample = query.closest('[aria-hidden="true"]') as HTMLElement
    expect(sample).not.toBeNull()
    expect(sample).toHaveClass('[@media(max-height:759px)]:hidden')
    // Both hits, with their file names, are inside it and so out of the accessibility tree.
    expect(within(sample).getByText('Master services agreement.pdf')).toBeInTheDocument()
    expect(within(sample).getByText('Contract register.xlsx')).toBeInTheDocument()
    expect(within(sample).getAllByTestId('file-type-tile')).toHaveLength(2)
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('highlights the matched word in each hit with a <mark>', () => {
    renderPanel()
    const marks = Array.from(panel().querySelectorAll('mark'))
    expect(marks.map((m) => m.textContent)).toEqual(['notice', 'notice'])
    for (const m of marks) expect(m).toHaveClass('rounded-[3px]', 'bg-white/[.12]', 'px-0.5', 'text-foreground')
  })

  it('does not repeat "Need access?" (the form footer owns it, PF-39)', () => {
    renderPanel()
    expect(within(panel()).queryByText(/Need access/)).toBeNull()
  })

  it('draws the seam only in the dark theme', () => {
    const { unmount } = renderPanel('dark')
    expect(panel()).toHaveClass('border-e')
    unmount()
    localStorage.clear()
    renderPanel('light')
    expect(panel()).not.toHaveClass('border-e')
  })

  it('reads in Arabic, with the same shape', async () => {
    i18n.addResourceBundle('ar', 'auth', arAuth, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    renderPanel()
    const aside = screen.getByRole('complementary', { name: arAuth.panel.label })
    expect(within(aside).getByRole('heading', { level: 2, name: arAuth.panel.headline })).toBeInTheDocument()
    expect(aside.querySelectorAll('mark')).toHaveLength(2)
    expect(within(aside).getAllByRole('listitem')).toHaveLength(3)
  })

  it('has a Latin and an Arabic string behind every panel and footer key', () => {
    expect(Object.keys(arAuth.panel).sort()).toEqual(Object.keys(enAuth.panel).sort())
    expect(Object.keys(arAuth.footer).sort()).toEqual(Object.keys(enAuth.footer).sort())
  })

  it('has no English literal under the pseudo-locale', async () => {
    await installPseudoLocale()
    const { container } = renderPanel()
    expect(findLiteralText(container)).toEqual([])
    // The accessible name comes from t() too.
    expect(screen.getByRole('complementary').getAttribute('aria-label')).toContain('⟦')
  })

  it.each(AXE_MODES)('has no axe violations (%s)', async (mode) => {
    const { container } = render(inMode(
      <ThemeProvider defaultMode={mode === 'dark' ? 'dark' : 'light'}>
        <AuthPanel />
      </ThemeProvider>,
      mode,
    ))
    await expectNoAxeViolations(container)
  })
})
