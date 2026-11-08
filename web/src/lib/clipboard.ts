/** Copy text to the clipboard, working on plain-HTTP origins too.
 *
 * navigator.clipboard exists only in secure contexts (HTTPS or localhost).
 * Test servers are routinely reached over http://<lan-ip>, where the API is
 * undefined and every copy button silently fails — so fall back to the
 * legacy hidden-textarea + execCommand path there. Throws when both paths
 * fail, so callers can keep their existing error toasts.
 */
export async function copyText(text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text)
    return
  }
  const opener = document.activeElement
  const ta = document.createElement('textarea')
  ta.value = text
  ta.setAttribute('readonly', '')
  // Keep it rendered (execCommand needs a selectable node) but invisible
  // and out of the layout.
  ta.style.position = 'fixed'
  ta.style.top = '0'
  ta.style.opacity = '0'
  // A modal dialog traps focus: a textarea on <body> loses it at once, and
  // execCommand then copies nothing and still answers true. So it goes inside
  // the dialog that holds focus, and a textarea without focus is a failure.
  const host = opener?.closest('[role="dialog"], [role="alertdialog"]') ?? document.body
  host.appendChild(ta)
  ta.focus({ preventScroll: true })
  ta.select()
  try {
    if (document.activeElement !== ta || !document.execCommand('copy')) {
      throw new Error('execCommand("copy") did not copy')
    }
  } finally {
    ta.remove()
    if (opener instanceof HTMLElement) opener.focus({ preventScroll: true })
  }
}
