import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import i18n from 'i18next'

import arCommon from '../../../../public/locales/ar/common.json'
import { TypedConfirmDialog } from '@/components/ui/shadcn/typed-confirm-dialog'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

// TypedConfirmDialog is the high-risk-action variant of ConfirmDialog —
// the confirm button stays disabled until the user types the exact
// expected value (case + whitespace sensitive). These tests pin the
// gate so future refactors can't accidentally accept a confirm with a
// near-match.

describe('<TypedConfirmDialog>', () => {
  it('renders the expected value inline so the user knows what to type', () => {
    render(
      <TypedConfirmDialog
        open
        onOpenChange={() => {}}
        title="Delete workspace?"
        description="Soft-deletes the workspace."
        expectedValue="Sales reports"
        onConfirm={() => {}}
      />,
    )
    const alert = screen.getByRole('alertdialog')
    expect(within(alert).getByText('Sales reports')).toBeInTheDocument()
  })

  it('keeps confirm disabled until the typed value matches exactly', () => {
    const onConfirm = vi.fn()
    render(
      <TypedConfirmDialog
        open
        onOpenChange={() => {}}
        title="x"
        description="d"
        expectedValue="ACME Holdings"
        confirmLabel="Delete"
        destructive
        onConfirm={onConfirm}
      />,
    )
    const confirm = screen.getByTestId('typed-confirm-confirm')
    const input = screen.getByTestId('typed-confirm-input') as HTMLInputElement
    expect(confirm).toBeDisabled()
    // Direct value writes (fireEvent.change) instead of userEvent.type
    // — three keystroke-by-keystroke type calls would exceed the 5s
    // vitest default timeout under suite-wide load and aren't part of
    // what the test pins (the *resulting* value, not the typing
    // motion, is what gates confirm).
    fireEvent.change(input, { target: { value: 'acme holdings' } }) // wrong case
    expect(confirm).toBeDisabled()
    fireEvent.change(input, { target: { value: 'ACME Holdings ' } }) // trailing space
    expect(confirm).toBeDisabled()
    fireEvent.change(input, { target: { value: 'ACME Holdings' } }) // exact
    expect(confirm).not.toBeDisabled()
    fireEvent.click(confirm)
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('clears the typed value each time the dialog re-opens', () => {
    const { rerender } = render(
      <TypedConfirmDialog
        open
        onOpenChange={() => {}}
        title="x"
        description="d"
        expectedValue="repo-x"
        onConfirm={() => {}}
      />,
    )
    const input1 = screen.getByTestId('typed-confirm-input') as HTMLInputElement
    fireEvent.change(input1, { target: { value: 'repo-x' } })
    expect(input1.value).toBe('repo-x')

    rerender(
      <TypedConfirmDialog
        open={false}
        onOpenChange={() => {}}
        title="x"
        description="d"
        expectedValue="repo-x"
        onConfirm={() => {}}
      />,
    )
    rerender(
      <TypedConfirmDialog
        open
        onOpenChange={() => {}}
        title="x"
        description="d"
        expectedValue="repo-x"
        onConfirm={() => {}}
      />,
    )
    const input2 = screen.getByTestId('typed-confirm-input') as HTMLInputElement
    expect(input2.value).toBe('')
    expect(screen.getByTestId('typed-confirm-confirm')).toBeDisabled()
  })

  it('shows a spinner and stays disabled while loading=true', () => {
    render(
      <TypedConfirmDialog
        open
        onOpenChange={() => {}}
        title="x"
        description="d"
        expectedValue="match"
        loading
        onConfirm={() => {}}
      />,
    )
    const input = screen.getByTestId('typed-confirm-input') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'match' } })
    expect(screen.getByTestId('typed-confirm-confirm')).toBeDisabled()
  })

  it('prints the hint sentence through the catalogue, with the value in a code element', () => {
    render(
      <TypedConfirmDialog
        open
        onOpenChange={() => {}}
        title="x"
        description="d"
        expectedValue="Sales reports"
        onConfirm={() => {}}
      />,
    )
    const alert = screen.getByRole('alertdialog')
    expect(alert).toHaveTextContent('To confirm, type Sales reports below.')
    const code = within(alert).getByText('Sales reports')
    expect(code.tagName).toBe('CODE')
  })

  it('never reads the expected value as markup', () => {
    render(
      <TypedConfirmDialog
        open
        onOpenChange={() => {}}
        title="x"
        description="d"
        expectedValue="<b>Q3</b> & more"
        onConfirm={() => {}}
      />,
    )
    const alert = screen.getByRole('alertdialog')
    expect(within(alert).getByText('<b>Q3</b> & more').tagName).toBe('CODE')
    expect(alert.querySelector('b')).toBeNull()
  })

  describe('input direction', () => {
    it('defaults to auto on the input and the code (the value may be a name in either script)', () => {
      render(
        <TypedConfirmDialog open onOpenChange={() => {}} title="x" description="d" expectedValue="Sales" onConfirm={() => {}} />,
      )
      expect(screen.getByTestId('typed-confirm-input')).toHaveAttribute('dir', 'auto')
      expect(within(screen.getByRole('alertdialog')).getByText('Sales')).toHaveAttribute('dir', 'auto')
    })

    it('inputDir="ltr" sets dir="ltr" on the input and on the code (a typed word such as DELETE)', () => {
      render(
        <TypedConfirmDialog
          open
          onOpenChange={() => {}}
          title="x"
          description="d"
          expectedValue="DELETE"
          inputDir="ltr"
          onConfirm={() => {}}
        />,
      )
      expect(screen.getByTestId('typed-confirm-input')).toHaveAttribute('dir', 'ltr')
      expect(within(screen.getByRole('alertdialog')).getByText('DELETE')).toHaveAttribute('dir', 'ltr')
    })
  })

  describe('Unicode normalisation', () => {
    const open = (expectedValue: string, onConfirm = vi.fn()) => {
      render(
        <TypedConfirmDialog open onOpenChange={() => {}} title="x" description="d" expectedValue={expectedValue} onConfirm={onConfirm} />,
      )
      return {
        confirm: screen.getByTestId('typed-confirm-confirm'),
        type: (value: string) => fireEvent.change(screen.getByTestId('typed-confirm-input'), { target: { value } }),
        onConfirm,
      }
    }

    it('accepts a precomposed letter for a decomposed one, and the other way round', () => {
      const { confirm, type } = open('Cafe\u0301 menu')
      type('Caf\u00e9 menu')
      expect(confirm).not.toBeDisabled()
    })

    it('accepts Arabic marks typed in another order (shadda and fatha)', () => {
      // The name is stored with shadda before fatha; many keyboards emit fatha first.
      const stored = '\u0645\u062D\u0645\u0651\u064E\u062F'
      const typed = '\u0645\u062D\u0645\u064E\u0651\u062F'
      expect(stored).not.toBe(typed)
      const { confirm, type } = open(stored)
      type(typed)
      expect(confirm).not.toBeDisabled()
    })

    it('still rejects a different case, a different letter and extra whitespace', () => {
      const { confirm, type } = open('Caf\u00e9')
      type('caf\u00e9')
      expect(confirm).toBeDisabled()
      type('Cafe')
      expect(confirm).toBeDisabled()
      type('Caf\u00e9 ')
      expect(confirm).toBeDisabled()
    })
  })

  describe('in Arabic', () => {
    beforeEach(async () => {
      i18n.addResourceBundle('ar', 'common', arCommon, true, true)
      await act(async () => {
        await i18n.changeLanguage('ar')
      })
    })
    afterEach(async () => {
      await act(async () => {
        await i18n.changeLanguage('en')
      })
    })

    it('translates the hint sentence around the value', () => {
      render(
        <TypedConfirmDialog open onOpenChange={() => {}} title="x" description="d" expectedValue="DELETE" inputDir="ltr" onConfirm={() => {}} />,
      )
      const alert = screen.getByRole('alertdialog')
      expect(alert).toHaveTextContent('للتأكيد، اكتب DELETE أدناه.')
      expect(alert.textContent).not.toContain('To confirm')
      expect(within(alert).getByText('DELETE').tagName).toBe('CODE')
    })
  })

  describe('accessibility', () => {
    it.each(AXE_MODES)('has no axe violations (%s; scans document.body, the dialog is a portal)', async (mode) => {
      render(
        inMode(
          <TypedConfirmDialog
            open
            onOpenChange={() => {}}
            title="Delete forever?"
            description="This cannot be undone."
            expectedValue="DELETE"
            inputDir="ltr"
            destructive
            onConfirm={() => {}}
          />,
          mode,
        ),
      )
      await expectNoAxeViolations(document.body)
    })
  })
})
