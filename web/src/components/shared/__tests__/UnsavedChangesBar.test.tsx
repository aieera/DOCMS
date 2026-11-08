import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { renderToStaticMarkup } from 'react-dom/server'

import { UnsavedChangesBar } from '@/components/shared/UnsavedChangesBar'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { findLiteralText, installPseudoLocale, pseudoize } from '@/test/pseudoLocale'
import arCommon from '../../../../public/locales/ar/common.json'

type Props = Parameters<typeof UnsavedChangesBar>[0]

function props(over: Partial<Props> = {}): Props {
  return { state: 'dirty', onSave: vi.fn(), onDiscard: vi.fn(), onDismiss: vi.fn(), ...over }
}

afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

describe('<UnsavedChangesBar> structure', () => {
  it('renders nothing while hidden', () => {
    const { container } = render(<UnsavedChangesBar {...props({ state: 'hidden' })} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('is a region named "Unsaved changes" with Discard and Save changes', () => {
    render(<UnsavedChangesBar {...props()} />)
    expect(screen.getByRole('region', { name: 'Unsaved changes' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Discard' })).toBeInTheDocument()
    const save = screen.getByRole('button', { name: 'Save changes' })
    expect(save).toBe(screen.getByTestId('unsaved-save'))
    expect(save).toHaveAttribute('type', 'button')
  })

  it('calls onSave and onDiscard once each', async () => {
    const user = userEvent.setup()
    const p = props()
    render(<UnsavedChangesBar {...p} />)
    await user.click(screen.getByTestId('unsaved-save'))
    await user.click(screen.getByRole('button', { name: 'Discard' }))
    expect(p.onSave).toHaveBeenCalledTimes(1)
    expect(p.onDiscard).toHaveBeenCalledTimes(1)
  })

  it('sticks to the foot of its column as a 14px card, 12px higher up under 801px', () => {
    render(<UnsavedChangesBar {...props({ className: 'mt-4' })} />)
    const root = screen.getByRole('region')
    expect(root).toHaveClass(
      'sticky', 'bottom-4', 'z-[5]', 'max-[800px]:bottom-3', 'rounded-[14px]', 'border', 'bg-card',
      'shadow-lg', 'flex', 'flex-wrap', 'items-center', 'gap-3', 'py-3', 'pe-3', 'ps-5', 'mt-4',
      'focus-visible:ring-2', 'focus-visible:ring-ring',
    )
    expect(root.className).not.toMatch(/\b(transition|animate|slide)/)
  })

  it('shows a custom message in place of the default', () => {
    render(<UnsavedChangesBar {...props({ message: '3 changes not saved' })} />)
    expect(screen.getByText('3 changes not saved')).toBeInTheDocument()
    expect(screen.queryByText('You have unsaved changes')).toBeNull()
  })

  it('puts the error on its own row as an alert, only when there is one', () => {
    const { rerender } = render(<UnsavedChangesBar {...props()} />)
    expect(screen.queryByRole('alert')).toBeNull()
    rerender(<UnsavedChangesBar {...props({ error: "Couldn't save Profile. Try again." })} />)
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent("Couldn't save Profile. Try again.")
    expect(alert).toHaveClass('basis-full', 'text-xs', 'leading-4', 'text-destructive')
    rerender(<UnsavedChangesBar {...props({ error: null })} />)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('hides the error while a save runs, and inserts it afresh for the same failure', () => {
    const error = "Couldn't save Profile. Try again."
    const { rerender } = render(<UnsavedChangesBar {...props({ error })} />)
    const first = screen.getByRole('alert')
    rerender(<UnsavedChangesBar {...props({ state: 'saving', error })} />)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByText(error)).toBeNull()
    rerender(<UnsavedChangesBar {...props({ error })} />)
    const second = screen.getByRole('alert')
    expect(second).toHaveTextContent(error)
    expect(second).not.toBe(first)
  })

  it('disables both buttons and shows a spinner on Save while saving', () => {
    render(<UnsavedChangesBar {...props({ state: 'saving' })} />)
    expect(screen.getByRole('region', { name: 'Unsaved changes' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Discard' })).toBeDisabled()
    const save = screen.getByTestId('unsaved-save')
    expect(save).toBeDisabled()
    expect(save.querySelector('.animate-spin')).not.toBeNull()
  })

  it('swaps to a status with a Dismiss button once saved', async () => {
    const user = userEvent.setup()
    const p = props({ state: 'saved' })
    render(<UnsavedChangesBar {...p} />)
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.getByRole('status')).toHaveTextContent('Your settings are saved.')
    expect(screen.queryByRole('region')).toBeNull()
    expect(screen.queryByTestId('unsaved-save')).toBeNull()
    const dismiss = screen.getByRole('button', { name: 'Dismiss' })
    expect(dismiss).toHaveClass('h-8', 'w-8')
    await user.click(dismiss)
    expect(p.onDismiss).toHaveBeenCalledTimes(1)
  })
})

describe('<UnsavedChangesBar> live region', () => {
  const live = (root: ParentNode) => root.querySelectorAll('[aria-live="polite"]')

  it('is one polite region holding the visible message, once, across rerenders', () => {
    const { container, rerender } = render(<UnsavedChangesBar {...props()} />)
    expect(live(container)).toHaveLength(1)
    expect(live(container)[0]).toHaveTextContent(/^You have unsaved changes$/)
    rerender(<UnsavedChangesBar {...props()} />)
    rerender(<UnsavedChangesBar {...props({ state: 'saving' })} />)
    expect(live(container)).toHaveLength(1)
    expect(live(container)[0]).toHaveTextContent(/^You have unsaved changes$/)
    expect(screen.getAllByText('You have unsaved changes')).toHaveLength(1)
  })

  it('arrives empty, so the text is an insertion the screen reader announces', () => {
    // The server renderer warns that useLayoutEffect (the focus handoff) does nothing there.
    const warn = vi.spyOn(console, 'error').mockImplementation(() => {})
    const html = renderToStaticMarkup(<UnsavedChangesBar {...props()} />)
    warn.mockRestore()
    expect(html).toMatch(/<span aria-live="polite"[^>]*><\/span>/)
    expect(html).not.toContain('You have unsaved changes')
  })

  it('writes the saved status after mount too, into a fresh element each time it appears', () => {
    const warn = vi.spyOn(console, 'error').mockImplementation(() => {})
    const html = renderToStaticMarkup(<UnsavedChangesBar {...props({ state: 'saved' })} />)
    warn.mockRestore()
    expect(html).toMatch(/<span role="status"[^>]*><\/span>/)
    expect(html).not.toContain('Your settings are saved.')

    const { rerender } = render(<UnsavedChangesBar {...props({ state: 'saved' })} />)
    const first = screen.getByRole('status')
    expect(first).toHaveTextContent('Your settings are saved.')
    rerender(<UnsavedChangesBar {...props()} />)
    rerender(<UnsavedChangesBar {...props({ state: 'saved' })} />)
    expect(screen.getByRole('status')).not.toBe(first)
    expect(screen.getByRole('status')).toHaveTextContent('Your settings are saved.')
  })

  it('is filled again when the bar comes back after being hidden, not after a failed save', () => {
    const { container, rerender } = render(<UnsavedChangesBar {...props()} />)
    const first = live(container)[0]
    rerender(<UnsavedChangesBar {...props({ state: 'saving' })} />)
    rerender(<UnsavedChangesBar {...props({ error: 'x' })} />)
    expect(live(container)[0]).toBe(first)
    rerender(<UnsavedChangesBar {...props({ state: 'hidden' })} />)
    rerender(<UnsavedChangesBar {...props()} />)
    expect(live(container)[0]).not.toBe(first)
    expect(live(container)[0]).toHaveTextContent('You have unsaved changes')
  })
})

describe('<UnsavedChangesBar> accessibility and i18n', () => {
  it.each(AXE_MODES)('has no axe violations in %s (dirty with an error, saving, saved)', async (mode) => {
    for (const p of [
      props({ error: "Couldn't save Profile. Try again." }),
      props({ state: 'saving' }),
      props({ state: 'saved' }),
    ]) {
      const { container, unmount } = render(inMode(<UnsavedChangesBar {...p} />, mode))
      await expectNoAxeViolations(container)
      unmount()
    }
  })

  it('has no English literal under the pseudo-locale, names and labels included', async () => {
    await installPseudoLocale()
    const { container, rerender } = render(<UnsavedChangesBar {...props({ error: pseudoize('Failed.') })} />)
    expect(findLiteralText(container)).toEqual([])
    expect(screen.getByRole('region').getAttribute('aria-label')).toMatch(/^⟦.+⟧$/)
    rerender(<UnsavedChangesBar {...props({ state: 'saved' })} />)
    expect(findLiteralText(container)).toEqual([])
    expect(screen.getByRole('button').getAttribute('aria-label')).toMatch(/^⟦.+⟧$/)
  })

  it('reads in Arabic, with the spec wording for message, save and discard', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    const { rerender } = render(<UnsavedChangesBar {...props()} />)
    expect(screen.getByRole('region', { name: 'تغييرات غير محفوظة' })).toBeInTheDocument()
    expect(screen.getByText('لديك تغييرات غير محفوظة')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'تجاهل' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'حفظ التغييرات' })).toBeInTheDocument()
    rerender(<UnsavedChangesBar {...props({ state: 'saved' })} />)
    expect(screen.getByRole('status')).toHaveTextContent('تم حفظ إعداداتك.')
    expect(screen.getByRole('button', { name: 'إغلاق' })).toBeInTheDocument()
  })

  it('carries the leave and error strings in both languages', () => {
    const en = i18n.getResourceBundle('en', 'common').unsaved
    expect(en.leave_title).toBe('Leave without saving?')
    expect(en.leave_body).toBe('Your changes on this page will be lost.')
    expect([en.leave, en.stay]).toEqual(['Leave', 'Stay'])
    expect(i18n.t('unsaved.error', { sections: 'Profile' })).toBe("Couldn't save Profile. Try again.")
    expect(Object.keys(arCommon.unsaved).sort()).toEqual(Object.keys(en).sort())
  })
})
