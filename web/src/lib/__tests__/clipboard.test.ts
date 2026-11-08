import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { copyText } from '../clipboard'

describe('copyText on a plain-HTTP origin', () => {
  let copied: string[]
  let answer: boolean

  beforeEach(() => {
    copied = []
    answer = true
    vi.stubGlobal('isSecureContext', false)
    document.execCommand = vi.fn(() => {
      const box = document.activeElement as HTMLTextAreaElement
      if (box.tagName === 'TEXTAREA') copied.push(box.value.slice(box.selectionStart, box.selectionEnd))
      return answer
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  it('copies from a box on the page, and leaves focus where it was', async () => {
    const button = document.body.appendChild(document.createElement('button'))
    button.focus()
    await copyText('secret')
    expect(copied).toEqual(['secret'])
    expect(document.querySelector('textarea')).toBeNull()
    expect(button).toHaveFocus()
  })

  it.each(['dialog', 'alertdialog'])('copies from inside a %s, whose focus trap refuses the page', async (role) => {
    const dialog = document.body.appendChild(document.createElement('div'))
    dialog.setAttribute('role', role)
    const button = dialog.appendChild(document.createElement('button'))
    button.focus()
    let host: Element | null = null
    vi.mocked(document.execCommand).mockImplementation(() => {
      host = document.activeElement?.parentElement ?? null
      return true
    })
    await copyText('secret')
    expect(host).toBe(dialog)
    expect(dialog.querySelector('textarea')).toBeNull()
    expect(button).toHaveFocus()
  })

  // A real Radix trap: focus went straight back, execCommand copied nothing and said true.
  it('fails when the box could not take focus, instead of reporting a copy that never happened', async () => {
    const button = document.body.appendChild(document.createElement('button'))
    button.focus()
    const trap = (e: FocusEvent) => {
      if (e.target !== button) button.focus()
    }
    document.addEventListener('focusin', trap)
    await expect(copyText('secret')).rejects.toThrow()
    document.removeEventListener('focusin', trap)
    expect(copied).toEqual([])
  })

  it('fails when the browser refuses', async () => {
    answer = false
    await expect(copyText('secret')).rejects.toThrow()
  })
})
