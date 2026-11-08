// DuplicateUploadDialog - the global prompt for an upload that collides with something already
// there. Two kinds share it (the store queues them):
//   - content: the bytes exist in the workspace (same SHA-256): Skip or Upload anyway;
//   - name: a document with the file's name is in the target folder (QA 2026-11-04 #13):
//     Upload as new version, Keep both (renamed "report (2).pdf"), or Skip.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import arCommon from '../../../../public/locales/ar/common.json'
import { DuplicateUploadDialog } from '@/components/documents/DuplicateUploadDialog'
import { isolate } from '@/lib/bidi'
import { formatDate } from '@/lib/formatters'
import { shortFileName } from '@/lib/uploadNames'
import { useUploadStore, type NameConflictChoice } from '@/store/uploadStore'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

const existing = {
  document_id: 'd1',
  title: 'report.pdf',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-10-20T09:30:00Z',
}

function ask(over: Partial<{ sameContent: boolean; suggestedName: string }> = {}): Promise<NameConflictChoice> {
  let decision!: Promise<NameConflictChoice>
  act(() => {
    decision = useUploadStore
      .getState()
      .requestNameConflictDecision('report.pdf', { existing, suggestedName: 'report (2).pdf', sameContent: false, ...over })
  })
  return decision
}

beforeEach(() => useUploadStore.getState().reset())

describe('<DuplicateUploadDialog> with a very long name', () => {
  // QA 2026-11-07: a 255-character name with no spaces ran out of the dialog on both sides.
  const long = `qa_${'a'.repeat(248)}.txt`
  const short = shortFileName(long)
  const copy = `qa_${'a'.repeat(248)} (2).txt`

  it('shortens the name in the sentences and keeps the whole of it a hover away', () => {
    act(() => {
      void useUploadStore.getState().requestNameConflictDecision(long, {
        existing: { ...existing, title: long },
        suggestedName: copy,
        sameContent: false,
      })
    })
    render(<DuplicateUploadDialog />)

    const description = screen.getByText((text) => text.includes(short) && text.includes('already in this folder'))
    expect(description).toHaveAttribute('title', long)
    const hint = screen.getByText((text) => text.includes(shortFileName(copy)))
    expect(hint).toHaveAttribute('title', copy)
    expect(screen.getByTestId('name-conflict-existing').querySelector('span')).toHaveAttribute('title', long)
  })

  it('does the same for a duplicate of content', () => {
    act(() => {
      void useUploadStore.getState().requestDuplicateDecision(long, [{ document_id: 'd1', workspace_id: 'w1', title: long, created_at: '2026-01-01T00:00:00Z' }])
    })
    render(<DuplicateUploadDialog />)

    expect(screen.getByText((text) => text.includes(short) && text.includes('same content'))).toHaveAttribute('title', long)
    expect(screen.getByTestId('duplicate-upload-dialog').querySelector('li span')).toHaveAttribute('title', long)
  })
})

describe('<DuplicateUploadDialog> when the existing document is WORM-locked', () => {
  it('does not offer a new version the server would refuse, and says until when', () => {
    act(() => {
      void useUploadStore.getState().requestNameConflictDecision('report.pdf', {
        existing: { ...existing, worm_retain_until: '2099-03-01T00:00:00Z' },
        suggestedName: 'report (2).pdf',
        sameContent: false,
      })
    })
    render(<DuplicateUploadDialog />)
    expect(screen.getByTestId('name-conflict-new-version')).toBeDisabled()
    expect(screen.getByText('WORM-locked until Mar 1, 2099: new versions and restores are refused.')).toBeInTheDocument()
    expect(screen.getByTestId('name-conflict-keep-both')).toBeEnabled()
  })
})

describe('<DuplicateUploadDialog> for a name conflict', () => {
  it('is closed until something asks', () => {
    render(<DuplicateUploadDialog />)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('names the file, the existing document and its last change, and offers the three choices', async () => {
    render(<DuplicateUploadDialog />)
    void ask()
    const dialog = await screen.findByRole('dialog', { name: 'A file with this name already exists' })
    expect(dialog).toHaveAccessibleDescription(`“${isolate('report.pdf')}” is already in this folder. What should happen to the file you are uploading?`)
    expect(within(dialog).getByTestId('name-conflict-existing')).toHaveTextContent('report.pdf')
    expect(within(dialog).getByTestId('name-conflict-existing')).toHaveTextContent(`Last changed ${formatDate(existing.updated_at)}`)

    expect(within(dialog).getByRole('button', { name: 'Upload as new version' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Keep both' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Skip' })).toBeInTheDocument()
  })

  it('says what Keep both will name the new document', async () => {
    render(<DuplicateUploadDialog />)
    void ask({ suggestedName: 'report (3).pdf' })
    const dialog = await screen.findByRole('dialog')
    const keep = within(dialog).getByRole('button', { name: 'Keep both' })
    expect(keep).toHaveAccessibleDescription(`Uploads your file as a separate document named “${isolate('report (3).pdf')}”.`)
  })

  it('says so when the existing document already has the same content', async () => {
    render(<DuplicateUploadDialog />)
    void ask({ sameContent: true })
    expect(await screen.findByTestId('name-conflict-same-content')).toHaveTextContent(
      'Its content is identical to the file you are uploading.',
    )
  })

  it('does not claim identical content when it is not', async () => {
    render(<DuplicateUploadDialog />)
    void ask({ sameContent: false })
    await screen.findByRole('dialog')
    expect(screen.queryByTestId('name-conflict-same-content')).toBeNull()
  })

  it.each([
    ['Upload as new version', 'new_version'],
    ['Keep both', 'keep_both'],
    ['Skip', 'skip'],
  ] as const)('%s resolves the upload with %s and closes', async (button, choice) => {
    const user = userEvent.setup()
    render(<DuplicateUploadDialog />)
    const decision = ask()
    await user.click(await screen.findByRole('button', { name: button }))
    await expect(decision).resolves.toBe(choice)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  // Closing it any other way must not upload anything: skip is the safe default.
  it('Escape skips', async () => {
    const user = userEvent.setup()
    render(<DuplicateUploadDialog />)
    const decision = ask()
    await screen.findByRole('dialog')
    await user.keyboard('{Escape}')
    await expect(decision).resolves.toBe('skip')
  })

  it('moves focus into the dialog', async () => {
    render(<DuplicateUploadDialog />)
    void ask()
    const dialog = await screen.findByRole('dialog')
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true))
  })

  // Review M3 follow-up: the first focus is on Skip, the safe choice, so an Enter pressed as the
  // prompt appears (or one pressed twice) never uploads anything.
  it('puts the first focus on Skip, so an Enter straight away skips', async () => {
    const user = userEvent.setup()
    render(<DuplicateUploadDialog />)
    const decision = ask()
    const dialog = await screen.findByRole('dialog')
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Skip' })).toHaveFocus())
    await user.keyboard('{Enter}')
    await expect(decision).resolves.toBe('skip')
  })

  it('shows the next prompt after the first is answered', async () => {
    const user = userEvent.setup()
    render(<DuplicateUploadDialog />)
    const first = ask()
    let second!: Promise<boolean>
    act(() => {
      second = useUploadStore.getState().requestDuplicateDecision('b.pdf', [])
    })
    await user.click(await screen.findByRole('button', { name: 'Skip' }))
    await expect(first).resolves.toBe('skip')

    // Now the content-duplicate prompt.
    const dialog = await screen.findByRole('dialog', { name: 'Possible duplicate' })
    await user.click(within(dialog).getByTestId('duplicate-proceed'))
    await expect(second).resolves.toBe(true)
  })
})

// Review M3 and re-review N1/N2: prompts queued one after another, of either kind. Each is a new,
// announced question with Skip focused (an Enter carried over from the previous file never uploads),
// and once the last is answered the focus goes back to the control that started the upload. The
// dialog stays open between them, so the opener it recorded on opening is not lost.
const nameAsk = (file: string): Promise<NameConflictChoice> => {
  let decision!: Promise<NameConflictChoice>
  act(() => {
    decision = useUploadStore.getState().requestNameConflictDecision(file, {
      existing: { ...existing, document_id: `d-${file}`, title: file },
      suggestedName: file.replace('.', ' (2).'),
      sameContent: false,
    })
  })
  return decision
}
const contentAsk = (file: string): Promise<boolean> => {
  let decision!: Promise<boolean>
  act(() => {
    decision = useUploadStore.getState().requestDuplicateDecision(file, [
      { document_id: `x-${file}`, title: `Copy of ${file}`, workspace_id: 'ws-1', created_at: '2026-01-01T00:00:00Z' },
    ])
  })
  return decision
}
const nameDesc = (file: string) => `“${isolate(file)}” is already in this folder. What should happen to the file you are uploading?`
const contentDesc = (file: string) => `“${isolate(file)}” has the same content as 1 existing document.`

function withOpener() {
  render(
    <>
      <button type="button">Upload files</button>
      <DuplicateUploadDialog />
    </>,
  )
  const opener = screen.getByRole('button', { name: 'Upload files' })
  act(() => opener.focus())
  return opener
}

describe('<DuplicateUploadDialog> for consecutive prompts', () => {
  it('two name conflicts: Skip focused on each, the next file announced, focus back on the opener', async () => {
    const user = userEvent.setup()
    const opener = withOpener()
    const first = nameAsk('report.pdf')
    const second = nameAsk('notes.docx')

    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveAccessibleDescription(nameDesc('report.pdf'))
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Skip' })).toHaveFocus())
    const keep = within(dialog).getByRole('button', { name: 'Keep both' })
    await user.click(keep)
    await expect(first).resolves.toBe('keep_both')

    // The next question: its own file in the description and in a polite status line.
    await waitFor(() => expect(screen.getByRole('dialog')).toHaveAccessibleDescription(nameDesc('notes.docx')))
    const next = screen.getByRole('dialog')
    expect(within(next).getByRole('status')).toHaveTextContent(`Next file: “${isolate('notes.docx')}”`)
    await waitFor(() => expect(within(next).getByRole('button', { name: 'Skip' })).toHaveFocus())
    expect(document.activeElement).not.toBe(keep)

    // An Enter now skips; the dialog closes and the focus is back where the upload started.
    await user.keyboard('{Enter}')
    await expect(second).resolves.toBe('skip')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it('two content duplicates: Skip focused on each (never Upload anyway), announced, focus back on the opener', async () => {
    const user = userEvent.setup()
    const opener = withOpener()
    const first = contentAsk('a.pdf')
    const second = contentAsk('b.pdf')

    const dialog = await screen.findByRole('dialog', { name: 'Possible duplicate' })
    expect(dialog).toHaveAccessibleDescription(contentDesc('a.pdf'))
    await waitFor(() => expect(within(dialog).getByTestId('duplicate-skip')).toHaveFocus())
    const proceed = within(dialog).getByTestId('duplicate-proceed')
    await user.click(proceed)
    await expect(first).resolves.toBe(true)

    await waitFor(() => expect(screen.getByRole('dialog')).toHaveAccessibleDescription(contentDesc('b.pdf')))
    const next = screen.getByRole('dialog')
    expect(within(next).getByRole('status')).toHaveTextContent(`Next file: “${isolate('b.pdf')}”`)
    expect(within(next).getByText('Copy of b.pdf')).toBeInTheDocument()
    await waitFor(() => expect(within(next).getByTestId('duplicate-skip')).toHaveFocus())
    expect(document.activeElement).not.toBe(proceed)

    // A repeated Enter skips the second file instead of uploading a duplicate unseen.
    await user.keyboard('{Enter}')
    await expect(second).resolves.toBe(false)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it('a name conflict then a content duplicate: the same, across the two kinds', async () => {
    const user = userEvent.setup()
    const opener = withOpener()
    const first = nameAsk('report.pdf')
    const second = contentAsk('b.pdf')

    const dialog = await screen.findByRole('dialog')
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Skip' })).toHaveFocus())
    await user.keyboard('{Enter}')
    await expect(first).resolves.toBe('skip')

    const next = await screen.findByRole('dialog', { name: 'Possible duplicate' })
    await waitFor(() => expect(within(next).getByTestId('duplicate-skip')).toHaveFocus())
    await user.keyboard('{Escape}')
    await expect(second).resolves.toBe(false)
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it('says nothing in the status line for the first question (the dialog itself is announced)', async () => {
    withOpener()
    void nameAsk('report.pdf')
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('status')).toHaveTextContent('')
  })
})

// Re-review round 2, I1: a batch asks about its files one at a time, so after a Skip the queue is
// empty for a moment and the dialog starts closing; the next file's prompt usually arrives inside
// that ~200 ms exit animation, while the closing dialog is still on screen. That prompt is the next
// question too: Skip focused, the file announced, Enter skips it, and the focus goes back to the
// opener at the end.
//
// jsdom runs no CSS animations, so Radix would unmount a closed dialog at once. Here every element
// with a data-state reports the app's enter/exit animation by its state, and Radix Presence keeps
// the closing content mounted until the test ends the animation by hand.
describe('<DuplicateUploadDialog> when the next prompt arrives while the dialog is closing', () => {
  beforeEach(() => {
    const real = window.getComputedStyle.bind(window)
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string | null) => {
      const style = real(el, pseudo)
      return new Proxy(style, {
        get(target, prop) {
          if (prop === 'animationName') {
            const state = el.getAttribute?.('data-state')
            return state === 'closed' ? 'exit' : state === 'open' ? 'enter' : 'none'
          }
          const value = Reflect.get(target, prop)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  /** The exit animation ends for everything still closing (the overlay and the content). */
  const finishExit = () =>
    act(() => {
      for (const el of Array.from(document.querySelectorAll('[data-state="closed"]'))) {
        const event = new Event('animationend')
        Object.defineProperty(event, 'animationName', { value: 'exit' })
        el.dispatchEvent(event)
      }
    })

  it('a same-name prompt asked mid-exit: Skip focused, announced, Enter skips, focus back on the opener', async () => {
    const user = userEvent.setup()
    const opener = withOpener()
    const first = nameAsk('report.pdf')
    const dialog = await screen.findByRole('dialog')
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Skip' })).toHaveFocus())
    await user.keyboard('{Enter}')
    await expect(first).resolves.toBe('skip')
    // The queue is empty and the dialog is closing, still on screen.
    expect(dialog).toHaveAttribute('data-state', 'closed')

    const second = nameAsk('notes.docx')
    await waitFor(() => expect(screen.getByRole('dialog')).toHaveAccessibleDescription(nameDesc('notes.docx')))
    const next = screen.getByRole('dialog')
    expect(next).toHaveAttribute('data-state', 'open')
    expect(within(next).getByRole('status')).toHaveTextContent(`Next file: “${isolate('notes.docx')}”`)
    await waitFor(() => expect(within(next).getByRole('button', { name: 'Skip' })).toHaveFocus())

    await user.keyboard('{Enter}')
    await expect(second).resolves.toBe('skip')
    finishExit()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it('a same-content prompt asked mid-exit: the same, never "Upload anyway" focused', async () => {
    const user = userEvent.setup()
    const opener = withOpener()
    const first = contentAsk('a.pdf')
    const dialog = await screen.findByRole('dialog', { name: 'Possible duplicate' })
    await waitFor(() => expect(within(dialog).getByTestId('duplicate-skip')).toHaveFocus())
    await user.keyboard('{Enter}')
    await expect(first).resolves.toBe(false)
    expect(dialog).toHaveAttribute('data-state', 'closed')

    const second = contentAsk('b.pdf')
    await waitFor(() => expect(screen.getByRole('dialog')).toHaveAccessibleDescription(contentDesc('b.pdf')))
    const next = screen.getByRole('dialog')
    expect(within(next).getByRole('status')).toHaveTextContent(`Next file: “${isolate('b.pdf')}”`)
    await waitFor(() => expect(within(next).getByTestId('duplicate-skip')).toHaveFocus())

    await user.keyboard('{Enter}')
    await expect(second).resolves.toBe(false)
    finishExit()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it('a prompt asked after the dialog has fully closed opens afresh: Skip focused, nothing announced as "next"', async () => {
    const user = userEvent.setup()
    const opener = withOpener()
    const first = nameAsk('report.pdf')
    await waitFor(() => expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Skip' })).toHaveFocus())
    await user.keyboard('{Enter}')
    await expect(first).resolves.toBe('skip')
    finishExit()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(opener).toHaveFocus())

    void contentAsk('b.pdf')
    const dialog = await screen.findByRole('dialog', { name: 'Possible duplicate' })
    await waitFor(() => expect(within(dialog).getByTestId('duplicate-skip')).toHaveFocus())
    expect(within(dialog).getByRole('status')).toHaveTextContent('')
  })
})

describe('<DuplicateUploadDialog> for a content duplicate', () => {
  it('keeps its Skip / Upload anyway pair', async () => {
    const user = userEvent.setup()
    render(<DuplicateUploadDialog />)
    let decision!: Promise<boolean>
    act(() => {
      decision = useUploadStore.getState().requestDuplicateDecision('a.pdf', [
        { document_id: 'x', title: 'Copy of a.pdf', workspace_id: 'ws-1', created_at: '2026-01-01T00:00:00Z' },
      ])
    })
    const dialog = await screen.findByRole('dialog', { name: 'Possible duplicate' })
    expect(dialog).toHaveAccessibleDescription(`“${isolate('a.pdf')}” has the same content as 1 existing document.`)
    expect(within(dialog).getByText('Copy of a.pdf')).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Keep both' })).toBeNull()
    await user.click(within(dialog).getByTestId('duplicate-skip'))
    await expect(decision).resolves.toBe(false)
  })
})

describe('<DuplicateUploadDialog> in Arabic', () => {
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

  // Review M9: the content-duplicate prompt was hard-coded English.
  it('reads the content-duplicate prompt from the catalogue, its count in the right Arabic form', async () => {
    render(<DuplicateUploadDialog />)
    act(() => {
      void useUploadStore.getState().requestDuplicateDecision('a.pdf', [
        { document_id: 'x', title: '', workspace_id: 'ws-1', created_at: '2026-01-01T00:00:00Z' },
        { document_id: 'y', title: 'b.pdf', workspace_id: 'ws-1', created_at: '2026-01-01T00:00:00Z' },
      ])
    })
    const up = arCommon.upload
    const dialog = await screen.findByRole('dialog', { name: up.dup_title })
    expect(dialog).toHaveAccessibleDescription(up.dup_desc_two.replace('{{file}}', isolate('a.pdf')))
    expect(within(dialog).getByText(up.dup_untitled)).toBeInTheDocument()
    expect(dialog).toHaveTextContent(up.dup_note)
    expect(within(dialog).getByTestId('duplicate-skip')).toHaveTextContent(up.dup_skip)
    expect(within(dialog).getByTestId('duplicate-proceed')).toHaveTextContent(up.dup_proceed)
  })

  it('reads the title, the three choices and the keep-both hint from the catalogue', async () => {
    render(<DuplicateUploadDialog />)
    void ask({ suggestedName: 'report (2).pdf' })
    const dialog = await screen.findByRole('dialog', { name: arCommon.upload.conflict_title })
    for (const key of ['conflict_new_version', 'conflict_keep_both', 'conflict_skip'] as const) {
      expect(within(dialog).getByRole('button', { name: arCommon.upload[key] })).toBeInTheDocument()
    }
    expect(within(dialog).getByRole('button', { name: arCommon.upload.conflict_keep_both })).toHaveAccessibleDescription(
      arCommon.upload.conflict_keep_both_hint.replace('{{name}}', isolate('report (2).pdf')),
    )
  })
})

describe('<DuplicateUploadDialog> accessibility', () => {
  it.each(AXE_MODES)('has no axe violations (%s; scans document.body, the dialog is a portal)', async (mode) => {
    render(inMode(<DuplicateUploadDialog />, mode))
    void ask({ sameContent: true })
    await screen.findByRole('dialog')
    await expectNoAxeViolations(document.body)
  })
})
