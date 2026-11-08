import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { useState } from 'react'

import { SearchInput } from '@/components/ui/SearchInput'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/shadcn/dialog'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'

/** Controlled host: the page owns `value`, as a real filter bar does. */
function Host(props: Partial<React.ComponentProps<typeof SearchInput>> & { initial?: string }) {
  const { initial = '', onChange, ...rest } = props
  const [value, setValue] = useState(initial)
  return (
    <SearchInput
      label="Filter workspaces"
      value={value}
      onChange={(v) => {
        setValue(v)
        onChange?.(v)
      }}
      {...rest}
    />
  )
}

afterEach(() => {
  vi.useRealTimers()
})

describe('<SearchInput>', () => {
  it('is a searchbox named by its label, with dir="auto" once it holds text and autocomplete off', () => {
    render(<SearchInput label="Filter workspaces" value="abc" onChange={() => {}} placeholder="Search…" />)
    const box = screen.getByRole('searchbox', { name: 'Filter workspaces' })
    expect(box).toHaveAttribute('type', 'search')
    expect(box).toHaveAttribute('dir', 'auto')
    expect(box).toHaveAttribute('autocomplete', 'off')
    expect(box).toHaveAttribute('placeholder', 'Search…')
    // The label is for assistive tech only.
    expect(screen.getByText('Filter workspaces', { selector: 'label' })).toHaveClass('sr-only')
  })

  it('ties the label to the input through a given id', () => {
    render(<SearchInput label="Find" value="" onChange={() => {}} id="ws-search" />)
    expect(screen.getByRole('searchbox', { name: 'Find' })).toHaveAttribute('id', 'ws-search')
  })

  it('wears the toolbar width on its wrapper and the outline surface on the field', () => {
    render(<SearchInput label="Filter workspaces" value="" onChange={() => {}} />)
    const root = screen.getByTestId('search-input')
    expect(root).toHaveClass('relative', 'flex-[1_1_240px]', 'max-w-[320px]')
    const box = screen.getByRole('searchbox')
    expect(box).toHaveClass(
      'h-9', 'rounded-md', 'border', 'border-input', 'bg-outline-bg', 'ps-[34px]', 'pe-9', 'text-sm', 'shadow-xs',
      '[&::-webkit-search-cancel-button]:appearance-none',
      'focus-visible:shadow-focus-halo',
    )
  })

  it('takes className on the wrapper and a data-testid override', () => {
    render(<SearchInput label="Filter" value="" onChange={() => {}} className="w-full" data-testid="ws-filter" />)
    expect(screen.getByTestId('ws-filter')).toHaveClass('w-full', 'relative')
    expect(screen.queryByTestId('search-input')).toBeNull()
  })

  it('calls onChange on every keystroke when debounceMs is 0 (the default)', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<SearchInput label="Filter" value="" onChange={onChange} />)
    await user.type(screen.getByRole('searchbox'), 'ac')
    expect(onChange).toHaveBeenNthCalledWith(1, 'a')
    expect(onChange).toHaveBeenNthCalledWith(2, 'ac')
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('holds the call back until debounceMs has passed, and sends only the last value', () => {
    vi.useFakeTimers()
    const onChange = vi.fn()
    render(<SearchInput label="Filter" value="" onChange={onChange} debounceMs={300} />)
    const box = screen.getByRole('searchbox')
    act(() => { box.focus() })
    // Drive the input through the DOM value setter so fake timers stay in charge.
    const type = (v: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      act(() => {
        setter.call(box, v)
        box.dispatchEvent(new Event('input', { bubbles: true }))
      })
    }
    type('a')
    act(() => { vi.advanceTimersByTime(299) })
    type('ac')
    expect(onChange).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(299) })
    expect(onChange).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(1) })
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('ac')
  })

  it('shows the field value at once even while the callback is debounced', async () => {
    const user = userEvent.setup()
    render(<SearchInput label="Filter" value="" onChange={() => {}} debounceMs={300} />)
    await user.type(screen.getByRole('searchbox'), 'abc')
    expect(screen.getByRole('searchbox')).toHaveValue('abc')
  })

  it('follows the value prop when the page changes it (e.g. a "Clear filters" button)', () => {
    const { rerender } = render(<SearchInput label="Filter" value="abc" onChange={() => {}} />)
    expect(screen.getByRole('searchbox')).toHaveValue('abc')
    rerender(<SearchInput label="Filter" value="" onChange={() => {}} />)
    expect(screen.getByRole('searchbox')).toHaveValue('')
  })

  it('drops a pending debounced call when the page resets the value', () => {
    vi.useFakeTimers()
    const onChange = vi.fn()
    const { rerender } = render(<SearchInput label="Filter" value="x" onChange={onChange} debounceMs={300} />)
    const box = screen.getByRole('searchbox')
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    act(() => {
      setter.call(box, 'xy')
      box.dispatchEvent(new Event('input', { bubbles: true }))
    })
    rerender(<SearchInput label="Filter" value="" onChange={onChange} debounceMs={300} />)
    act(() => { vi.advanceTimersByTime(1000) })
    expect(onChange).not.toHaveBeenCalled()
    expect(box).toHaveValue('')
  })

  it('keeps what was typed while the parent echoes an earlier value back late', () => {
    vi.useFakeTimers()
    const onChange = vi.fn()
    const { rerender } = render(<SearchInput label="Filter" value="" onChange={onChange} debounceMs={300} />)
    const box = screen.getByRole('searchbox')
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    const type = (v: string) => {
      act(() => {
        setter.call(box, v)
        box.dispatchEvent(new Event('input', { bubbles: true }))
      })
    }

    type('a')
    act(() => { vi.advanceTimersByTime(300) })
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenLastCalledWith('a')

    // The user keeps typing before the parent (say, URL-driven) hands "a" back.
    type('ab')
    rerender(<SearchInput label="Filter" value="a" onChange={onChange} debounceMs={300} />)

    // The echo of our own call must neither rewind the field nor cancel "ab".
    expect(box).toHaveValue('ab')
    act(() => { vi.advanceTimersByTime(299) })
    expect(onChange).toHaveBeenCalledTimes(1)
    act(() => { vi.advanceTimersByTime(1) })
    expect(onChange).toHaveBeenCalledTimes(2)
    expect(onChange).toHaveBeenLastCalledWith('ab')

    // And the echo of "ab" is just as harmless.
    rerender(<SearchInput label="Filter" value="ab" onChange={onChange} debounceMs={300} />)
    expect(box).toHaveValue('ab')
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('shows the Clear search button only while the field has text', async () => {
    const user = userEvent.setup()
    render(<Host />)
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull()
    await user.type(screen.getByRole('searchbox'), 'a')
    expect(screen.getByRole('button', { name: 'Clear search' })).toBeInTheDocument()
  })

  it('shapes the clear button as a 28px ghost button at the inline end', async () => {
    render(<SearchInput label="Filter" value="abc" onChange={() => {}} />)
    const clear = screen.getByRole('button', { name: 'Clear search' })
    expect(clear).toHaveAttribute('type', 'button')
    expect(clear).toHaveClass(
      'absolute', 'end-1', 'h-7', 'w-7', 'rounded-[6px]', 'focus-visible:shadow-focus-halo',
    )
  })

  it('clears through the button, tells the page at once, and keeps focus in the field', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Host initial="abc" debounceMs={300} onChange={onChange} />)
    await user.click(screen.getByRole('button', { name: 'Clear search' }))
    const box = screen.getByRole('searchbox')
    expect(box).toHaveValue('')
    // Clearing is a discrete act: it is not held back by the debounce.
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('')
    expect(box).toHaveFocus()
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull()
  })

  it('Escape on a non-empty field clears it and stops there', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    const onKeyDown = vi.fn()
    render(
      <div onKeyDown={onKeyDown}>
        <Host initial="abc" onChange={onChange} />
      </div>,
    )
    await user.click(screen.getByRole('searchbox'))
    await user.keyboard('{Escape}')
    expect(screen.getByRole('searchbox')).toHaveValue('')
    expect(onChange).toHaveBeenCalledWith('')
    expect(screen.getByRole('searchbox')).toHaveFocus()
    expect(onKeyDown).not.toHaveBeenCalled()
  })

  it('leaves Escape alone on an empty field, so it reaches whatever is listening', async () => {
    const user = userEvent.setup()
    const onKeyDown = vi.fn()
    render(
      <div onKeyDown={onKeyDown}>
        <SearchInput label="Filter" value="" onChange={() => {}} />
      </div>,
    )
    await user.click(screen.getByRole('searchbox'))
    await user.keyboard('{Escape}')
    expect(onKeyDown).toHaveBeenCalledTimes(1)
    expect(onKeyDown.mock.calls[0][0].key).toBe('Escape')
  })

  it('ignores Escape pressed elsewhere on the page', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(
      <>
        <button type="button">Elsewhere</button>
        <SearchInput label="Filter" value="abc" onChange={onChange} />
      </>,
    )
    await user.click(screen.getByRole('button', { name: 'Elsewhere' }))
    await user.keyboard('{Escape}')
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('searchbox')).toHaveValue('abc')
  })

  it('does not clear on Escape that ends an IME composition', () => {
    const onChange = vi.fn()
    render(<SearchInput label="Filter" value="abc" onChange={onChange} />)
    const box = screen.getByRole('searchbox')
    act(() => { box.focus() })
    const e = new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true, cancelable: true })
    act(() => { box.dispatchEvent(e) })
    expect(onChange).not.toHaveBeenCalled()
    expect(box).toHaveValue('abc')
  })

  it('removes its window Escape listener, the very one it added, on unmount', () => {
    const add = vi.spyOn(window, 'addEventListener')
    const remove = vi.spyOn(window, 'removeEventListener')
    try {
      const { unmount } = render(<SearchInput label="Filter" value="abc" onChange={() => {}} />)
      const added = add.mock.calls.filter(([type, , opts]) => type === 'keydown' && typeof opts === 'object' && opts.capture)
      expect(added).toHaveLength(1)
      const handler = added[0][1]
      expect(remove).not.toHaveBeenCalledWith('keydown', handler, { capture: true })

      unmount()
      expect(remove).toHaveBeenCalledWith('keydown', handler, { capture: true })
    } finally {
      add.mockRestore()
      remove.mockRestore()
    }
  })

  it('keeps a surrounding dialog open on the first Escape and closes it on the second', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    const onChange = vi.fn()
    render(
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogTitle>Find a workspace</DialogTitle>
          <DialogDescription>Type to narrow the list.</DialogDescription>
          <Host initial="abc" onChange={onChange} />
        </DialogContent>
      </Dialog>,
    )
    await user.click(screen.getByRole('searchbox', { name: 'Filter workspaces' }))
    await user.keyboard('{Escape}')
    expect(screen.getByRole('searchbox')).toHaveValue('')
    expect(onChange).toHaveBeenLastCalledWith('')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(onOpenChange).not.toHaveBeenCalled()

    await user.keyboard('{Escape}')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('names the clear button in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      render(<SearchInput label="تصفية مساحات العمل" value="abc" onChange={() => {}} />)
      expect(screen.getByRole('button', { name: arCommon.actions.clear_search })).toBeInTheDocument()
      expect(arCommon.actions.clear_search).toBe('مسح البحث')
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })

  it('leaves direction to the page while empty, so an Arabic placeholder sits at the inline start', async () => {
    // An empty dir="auto" field resolves to LTR, which would push the Arabic
    // placeholder away from the search icon on an RTL page; the palette's input
    // does the same (spec 9.6: auto direction follows what is typed).
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      const user = userEvent.setup()
      render(<Host label="تصفية مساحات العمل" placeholder="بحث…" />)
      const box = screen.getByRole('searchbox', { name: 'تصفية مساحات العمل' })
      expect(box).not.toHaveAttribute('dir')
      await user.type(box, 'abc')
      expect(box).toHaveAttribute('dir', 'auto')
      await user.clear(box)
      expect(box).not.toHaveAttribute('dir')
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(
      inMode(<SearchInput label="Filter workspaces" value="abc" onChange={() => {}} placeholder="Search…" />, mode),
    )
    await expectNoAxeViolations(container)
  })
})
