import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Search, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { cn } from '@/lib/cn'

interface SearchInputProps {
  /** Accessible name (a visually hidden <label>); a search field has no visible one. */
  label: string
  value: string
  onChange: (v: string) => void
  placeholder?: string
  /** Delay before `onChange` fires. 0 (default) = on every keystroke; server-backed filters pass 300. */
  debounceMs?: number
  id?: string
  autoFocus?: boolean
  className?: string
  'data-testid'?: string
}

/**
 * The toolbar search field. The field shows what the user typed at once; only
 * the `onChange` call is debounced. Clearing (button or Esc) is a discrete act
 * and is never held back.
 */
export function SearchInput({
  label,
  value,
  onChange,
  placeholder,
  debounceMs = 0,
  id,
  autoFocus,
  className,
  'data-testid': testId = 'search-input',
}: SearchInputProps) {
  const { t } = useTranslation('common')
  const generatedId = useId()
  const inputId = id ?? generatedId
  const inputRef = useRef<HTMLInputElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const [local, setLocal] = useState(value)

  // A debounced call fires later, so it reads the newest callback, not the one
  // that was current when the user typed.
  const onChangeRef = useRef(onChange)
  useEffect(() => { onChangeRef.current = onChange })

  // The page owns the value, but a value equal to the one we last handed to
  // `onChange` is only the page echoing our own call back, possibly late (a
  // URL-driven filter): it must not rewind text typed since, nor cancel the call
  // waiting on it. Any other change is the page resetting the field (a "Clear
  // filters" button): the field follows and the stale pending call is dropped.
  // State is adjusted during render, as React documents for props that reset
  // state; `resets` lets the timer be cancelled from an effect, not from render.
  const [seenValue, setSeenValue] = useState(value)
  const [emitted, setEmitted] = useState(value)
  const [resets, setResets] = useState(0)
  if (value !== seenValue) {
    setSeenValue(value)
    if (value !== emitted) {
      setLocal(value)
      setEmitted(value)
      setResets((n) => n + 1)
    }
  }
  useEffect(() => { clearTimeout(timer.current) }, [resets])

  useEffect(() => () => clearTimeout(timer.current), [])

  const emit = useCallback((v: string) => {
    setEmitted(v)
    onChangeRef.current(v)
  }, [])

  const handleChange = (v: string) => {
    setLocal(v)
    clearTimeout(timer.current)
    if (debounceMs > 0) {
      timer.current = setTimeout(() => emit(v), debounceMs)
    } else {
      emit(v)
    }
  }

  const clear = useCallback(() => {
    clearTimeout(timer.current)
    setLocal('')
    emit('')
    inputRef.current?.focus()
  }, [emit])

  // Esc on a non-empty field clears it and goes no further, so a dialog around
  // the field stays open until the second Esc. Radix listens on `document` in
  // the capture phase, which a handler on the input (or its ancestors) cannot
  // get ahead of; a `window` capture listener fires first. The handler checks
  // focus itself, so the listener can stay registered for the component's life.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const input = inputRef.current
      if (e.key !== 'Escape' || e.isComposing) return
      if (!input || document.activeElement !== input || input.value === '') return
      e.stopPropagation()
      e.preventDefault()
      clear()
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true })
  }, [clear])

  return (
    <div data-testid={testId} className={cn('relative flex-[1_1_240px] max-w-[320px]', className)}>
      <label htmlFor={inputId} className="sr-only">{label}</label>
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 start-[11px] my-auto h-4 w-4 text-muted-foreground"
      />
      <input
        ref={inputRef}
        id={inputId}
        type="search"
        // Auto direction follows what is typed. While empty it must not: an empty
        // `dir=auto` field resolves to LTR, which would push an Arabic placeholder
        // away from the search icon on an RTL page (same as the palette's input).
        dir={local === '' ? undefined : 'auto'}
        autoComplete="off"
        value={local}
        onChange={(e) => handleChange(e.target.value)}
        placeholder={placeholder}
        autoFocus={autoFocus}
        className={cn(
          'h-9 w-full rounded-md border border-input bg-outline-bg ps-[34px] pe-9 text-sm text-foreground shadow-xs',
          'placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:appearance-none',
          'transition-shadow',
          'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo',
        )}
      />
      {local && (
        <button
          type="button"
          onClick={clear}
          aria-label={t('actions.clear_search')}
          className={cn(
            'absolute end-1 top-1 inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-muted-foreground',
            'hover:bg-muted hover:text-foreground',
            'transition-colors duration-150 motion-reduce:transition-none',
            'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo',
          )}
        >
          <X aria-hidden="true" className="h-4 w-4" />
        </button>
      )}
    </div>
  )
}
