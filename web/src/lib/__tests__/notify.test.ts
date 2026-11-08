import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act } from '@testing-library/react'
import i18n from 'i18next'
import { toast } from 'sonner'

import { notify } from '../notify'
import arCommon from '../../../public/locales/ar/common.json'

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(() => 'toast-id'),
    error: vi.fn(() => 'toast-id'),
    info: vi.fn(() => 'toast-id'),
    warning: vi.fn(() => 'toast-id'),
  },
}))

type ToastAction = { label: string; onClick: () => void }
// The options notify handed to the n-th sonner call of one kind.
function lastOptions(kind: 'success' | 'error' | 'info' | 'warning') {
  const calls = vi.mocked(toast[kind]).mock.calls
  return calls[calls.length - 1][1] as { action?: ToastAction; duration?: number; description?: string }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('notify', () => {
  it('calls the matching sonner function with the message and the 4s default', () => {
    notify.success('Moved')
    expect(toast.success).toHaveBeenCalledWith('Moved', expect.objectContaining({ duration: 4000 }))
    notify.error('Failed')
    expect(toast.error).toHaveBeenCalledWith('Failed', expect.objectContaining({ duration: 4000 }))
    notify.info('FYI')
    expect(toast.info).toHaveBeenCalledWith('FYI', expect.objectContaining({ duration: 4000 }))
    notify.warning('Careful')
    expect(toast.warning).toHaveBeenCalledWith('Careful', expect.objectContaining({ duration: 4000 }))
  })

  it('returns the id sonner assigned, so a caller can dismiss or update the toast', () => {
    expect(notify.success('Moved')).toBe('toast-id')
  })

  it('hands sonner a fixed id, so a repeat replaces the toast instead of stacking', () => {
    notify.info('Wait', { id: 'busy' })
    expect(toast.info).toHaveBeenCalledWith('Wait', expect.objectContaining({ id: 'busy' }))
  })

  it('offers no action when neither undo nor action is given', () => {
    notify.success('Moved')
    expect(lastOptions('success').action).toBeUndefined()
  })

  it('shows an Undo action for 8s and runs onUndo once when it is clicked', () => {
    const onUndo = vi.fn()
    notify.success('Deleted', { undo: { onUndo } })
    const opts = lastOptions('success')
    expect(opts.duration).toBe(8000)
    expect(opts.action?.label).toBe('Undo')
    expect(onUndo).not.toHaveBeenCalled()
    opts.action?.onClick()
    expect(onUndo).toHaveBeenCalledTimes(1)
  })

  it('uses the caller\'s Undo label when one is given', () => {
    notify.success('Deleted', { undo: { onUndo: vi.fn(), label: 'Put back' } })
    expect(lastOptions('success').action?.label).toBe('Put back')
  })

  it('resolves the Undo label in the active language when the toast is shown', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      notify.success('Deleted', { undo: { onUndo: vi.fn() } })
      expect(lastOptions('success').action?.label).toBe(arCommon.notify.undo)
      expect(arCommon.notify.undo).not.toBe('Undo')
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })

  it('passes a forward action through for 8s without wrapping it', () => {
    const onClick = vi.fn()
    notify.success('Restored', { action: { label: 'Open', onClick } })
    const opts = lastOptions('success')
    expect(opts.duration).toBe(8000)
    expect(opts.action?.label).toBe('Open')
    opts.action?.onClick()
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('lets an explicit duration win over both defaults', () => {
    notify.success('Deleted', { undo: { onUndo: vi.fn() }, duration: 12000 })
    expect(lastOptions('success').duration).toBe(12000)
    notify.info('Quick', { duration: 1500 })
    expect(lastOptions('info').duration).toBe(1500)
  })

  it('carries a description on any kind', () => {
    notify.warning('3 skipped', { description: 'Under legal hold' })
    expect(toast.warning).toHaveBeenCalledWith(
      '3 skipped',
      expect.objectContaining({ description: 'Under legal hold', duration: 4000 }),
    )
  })

  it('reports a failed undo (rejected promise) as an error toast', async () => {
    const onUndo = vi.fn().mockRejectedValue(new Error('boom'))
    notify.success('Deleted', { undo: { onUndo } })
    lastOptions('success').action?.onClick()
    await vi.waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Couldn't undo that. Try again.")
    })
  })

  it('reports a failed undo (synchronous throw) the same way', async () => {
    const onUndo = vi.fn(() => { throw new Error('boom') })
    notify.success('Deleted', { undo: { onUndo } })
    lastOptions('success').action?.onClick()
    await vi.waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Couldn't undo that. Try again.")
    })
  })

  it('does not put an Undo on the failure toast, and stays quiet when the undo succeeds', async () => {
    const failing = vi.fn().mockRejectedValue(new Error('boom'))
    notify.success('Deleted', { undo: { onUndo: failing } })
    lastOptions('success').action?.onClick()
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    // Called with the message alone: no options, so no action and no recursion.
    expect(vi.mocked(toast.error).mock.calls[0]).toEqual(["Couldn't undo that. Try again."])

    vi.clearAllMocks()
    const ok = vi.fn().mockResolvedValue(undefined)
    notify.success('Deleted', { undo: { onUndo: ok } })
    lastOptions('success').action?.onClick()
    await vi.waitFor(() => expect(ok).toHaveBeenCalledTimes(1))
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('refuses undo and action together at the type level', () => {
    // @ts-expect-error a toast carries `undo` or `action`, not both
    notify.success('x', { undo: { onUndo: vi.fn() }, action: { label: 'Open', onClick: vi.fn() } })
    expect(toast.success).toHaveBeenCalledTimes(1)
  })
})
