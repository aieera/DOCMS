// The draft model on its own, no router: what the bar is told as saves run, fail and race edits.
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'

import arCommon from '../../../../public/locales/ar/common.json'
import { SettingsDraftProvider } from '../SettingsDraft'
import { useRegisterDraft, useSettingsDraft } from '../useSettingsDraft'
import { deferred, fakeSection, type FakeSection } from './fakeSections'

function Readout() {
  const d = useSettingsDraft()
  return (
    <>
      <output data-testid="bar">{d.barState}</output>
      <output data-testid="dirty">{String(d.dirty)}</output>
      <output data-testid="error">{d.error ?? ''}</output>
      <button type="button" onClick={() => void d.saveAll()}>save</button>
      <button type="button" onClick={d.discardAll}>discard</button>
      <button type="button" onClick={d.dismiss}>dismiss</button>
    </>
  )
}

function mount(...sections: FakeSection[]) {
  return render(
    <SettingsDraftProvider>
      {sections.map(({ Section }, i) => (
        <Section key={i} />
      ))}
      <Readout />
    </SettingsDraftProvider>,
  )
}

const bar = () => screen.getByTestId('bar').textContent
const error = () => screen.getByTestId('error').textContent

afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

describe('useSettingsDraft', () => {
  it('starts hidden, and any dirty part makes the bar dirty', async () => {
    const user = userEvent.setup()
    const p = fakeSection('preferences')
    mount(p)
    expect(bar()).toBe('hidden')
    await user.type(screen.getByLabelText('preferences field'), 'x')
    expect(bar()).toBe('dirty')
    expect(screen.getByTestId('dirty')).toHaveTextContent('true')
  })

  it('goes dirty, saving, saved, and is clean when the save resolves', async () => {
    const user = userEvent.setup()
    const p = fakeSection('preferences')
    const running = deferred()
    p.save.mockReturnValueOnce(running.promise)
    mount(p)
    await user.type(screen.getByLabelText('preferences field'), 'x')
    await user.click(screen.getByText('save'))
    expect(bar()).toBe('saving')
    await act(async () => running.resolve())
    await waitFor(() => expect(bar()).toBe('saved'))
    expect(screen.getByTestId('dirty')).toHaveTextContent('false')
  })

  it('never shows the bar dirty between a resolved save and the part taking its baseline', async () => {
    const user = userEvent.setup()
    const p = fakeSection('preferences')
    const seen: (string | null | undefined)[] = []
    function Spy() {
      seen.push(useSettingsDraft().barState)
      return null
    }
    render(
      <SettingsDraftProvider>
        <p.Section />
        <Spy />
        <Readout />
      </SettingsDraftProvider>,
    )
    await user.type(screen.getByLabelText('preferences field'), 'x')
    seen.length = 0
    await user.click(screen.getByText('save'))
    await waitFor(() => expect(bar()).toBe('saved'))
    expect(seen).not.toContain('hidden')
    expect(seen.slice(seen.indexOf('saving'))).not.toContain('dirty')
  })

  it('does nothing on a save with nothing dirty', async () => {
    const user = userEvent.setup()
    const p = fakeSection('preferences')
    mount(p)
    await user.click(screen.getByText('save'))
    expect(p.save).not.toHaveBeenCalled()
    expect(bar()).toBe('hidden')
  })

  it('does not start a second save while one runs', async () => {
    const user = userEvent.setup()
    const p = fakeSection('preferences')
    const running = deferred()
    p.save.mockReturnValueOnce(running.promise)
    mount(p)
    await user.type(screen.getByLabelText('preferences field'), 'x')
    await user.click(screen.getByText('save'))
    await user.click(screen.getByText('save'))
    expect(p.save).toHaveBeenCalledTimes(1)
    await act(async () => running.resolve())
  })

  it('counts a save that throws before its first await as a failure', async () => {
    const user = userEvent.setup()
    const p = fakeSection('preferences')
    p.save.mockImplementationOnce(() => {
      throw new Error('boom')
    })
    mount(p)
    await user.type(screen.getByLabelText('preferences field'), 'x')
    await user.click(screen.getByText('save'))
    await waitFor(() => expect(error()).toBe("Couldn't save Preferences. Try again."))
    expect(bar()).toBe('dirty')
  })

  it('goes back to dirty, not saved, when the field was edited while the save ran', async () => {
    const user = userEvent.setup()
    const p = fakeSection('preferences')
    const running = deferred()
    p.save.mockReturnValueOnce(running.promise)
    mount(p)
    const field = screen.getByLabelText('preferences field')
    await user.type(field, 'x')
    await user.click(screen.getByText('save'))
    await user.type(field, 'y')
    await act(async () => running.resolve())
    await waitFor(() => expect(bar()).toBe('dirty'))
    expect(screen.getByTestId('dirty')).toHaveTextContent('true')
    expect(p.save).toHaveBeenCalledTimes(1)
  })

  it('goes back to dirty, not saved, when another part was edited while the save ran', async () => {
    const user = userEvent.setup()
    const a = fakeSection('preferences')
    const b = fakeSection('notifications')
    const running = deferred()
    a.save.mockReturnValueOnce(running.promise)
    mount(a, b)
    await user.type(screen.getByLabelText('preferences field'), 'x')
    await user.click(screen.getByText('save'))
    await user.type(screen.getByLabelText('notifications field'), 'y')
    await act(async () => running.resolve())
    await waitFor(() => expect(bar()).toBe('dirty'))
    await user.click(screen.getByText('discard'))
    expect(bar()).toBe('hidden')
  })

  it('hides saved on a later edit and on dismiss', async () => {
    const user = userEvent.setup()
    const p = fakeSection('preferences')
    mount(p)
    const field = screen.getByLabelText('preferences field')
    await user.type(field, 'x')
    await user.click(screen.getByText('save'))
    await waitFor(() => expect(bar()).toBe('saved'))
    await user.type(field, 'y')
    expect(bar()).toBe('dirty')
    await user.click(screen.getByText('save'))
    await waitFor(() => expect(bar()).toBe('saved'))
    await user.click(screen.getByText('dismiss'))
    expect(bar()).toBe('hidden')
  })

  it('names one section once, however many of its parts failed', async () => {
    const user = userEvent.setup()
    const matrix = fakeSection('notifications', { partId: 'matrix' })
    const dnd = fakeSection('notifications', { partId: 'dnd' })
    matrix.save.mockRejectedValueOnce(new Error('no'))
    dnd.save.mockRejectedValueOnce(new Error('no'))
    mount(matrix, dnd)
    await user.type(screen.getByLabelText('matrix field'), 'x')
    await user.type(screen.getByLabelText('dnd field'), 'x')
    await user.click(screen.getByText('save'))
    await waitFor(() => expect(error()).toBe("Couldn't save Notifications. Try again."))
  })

  it('lists two failed sections in page order through Intl.ListFormat', async () => {
    const user = userEvent.setup()
    const notifications = fakeSection('notifications')
    const preferences = fakeSection('preferences')
    notifications.save.mockRejectedValueOnce(new Error('no'))
    preferences.save.mockRejectedValueOnce(new Error('no'))
    mount(notifications, preferences)
    await user.type(screen.getByLabelText('notifications field'), 'x')
    await user.type(screen.getByLabelText('preferences field'), 'x')
    await user.click(screen.getByText('save'))
    await waitFor(() => expect(error()).toBe("Couldn't save Preferences and Notifications. Try again."))
  })

  it('reads the error in the language on screen, also after it changes', async () => {
    const user = userEvent.setup()
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    const p = fakeSection('preferences')
    p.save.mockRejectedValueOnce(new Error('no'))
    mount(p)
    await user.type(screen.getByLabelText('preferences field'), 'x')
    await user.click(screen.getByText('save'))
    await waitFor(() => expect(error()).toContain('Preferences'))
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    expect(error()).toBe('تعذّر حفظ التفضيلات. حاول مرة أخرى.')
  })

  it('drops a failed section from the error once its part is clean again', async () => {
    const user = userEvent.setup()
    const failed = fakeSection('notifications')
    const other = fakeSection('preferences')
    failed.save.mockRejectedValueOnce(new Error('no'))
    mount(failed, other)
    const field = screen.getByLabelText('notifications field')
    await user.type(field, 'x')
    await user.click(screen.getByText('save'))
    await waitFor(() => expect(error()).not.toBe(''))
    await user.type(screen.getByLabelText('preferences field'), 'y')
    await user.clear(field)
    expect(error()).toBe('')
    expect(bar()).toBe('dirty')
  })

  it('clears the failure and every draft on discard', async () => {
    const user = userEvent.setup()
    const a = fakeSection('preferences')
    const b = fakeSection('notifications')
    a.save.mockRejectedValueOnce(new Error('no'))
    mount(a, b)
    await user.type(screen.getByLabelText('preferences field'), 'x')
    await user.click(screen.getByText('save'))
    await waitFor(() => expect(error()).not.toBe(''))
    await user.click(screen.getByText('discard'))
    expect(a.discard).toHaveBeenCalledTimes(1)
    expect(b.discard).toHaveBeenCalledTimes(1)
    expect(bar()).toBe('hidden')
    expect(error()).toBe('')
  })

  it('does not discard while a save runs, so the draft is not swapped under it', async () => {
    const user = userEvent.setup()
    const p = fakeSection('preferences')
    const running = deferred()
    p.save.mockReturnValueOnce(running.promise)
    mount(p)
    await user.type(screen.getByLabelText('preferences field'), 'x')
    await user.click(screen.getByText('save'))
    await user.click(screen.getByText('discard'))
    expect(p.discard).not.toHaveBeenCalled()
    expect(bar()).toBe('saving')
    await act(async () => running.resolve())
    await waitFor(() => expect(bar()).toBe('saved'))
  })

  it('removes a part when it unmounts', async () => {
    const user = userEvent.setup()
    const p = fakeSection('preferences')
    const tree = (show: boolean) => (
      <SettingsDraftProvider>
        {show && <p.Section />}
        <Readout />
      </SettingsDraftProvider>
    )
    const { rerender } = render(tree(true))
    await user.type(screen.getByLabelText('preferences field'), 'x')
    expect(bar()).toBe('dirty')
    rerender(tree(false))
    expect(bar()).toBe('hidden')
    await user.click(screen.getByText('save'))
    expect(p.save).not.toHaveBeenCalled()
  })

  it('throws outside the provider instead of dropping the draft silently', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    function Orphan() {
      useRegisterDraft({ id: 'x', section: 'profile', dirty: false, save: async () => {}, discard: () => {} })
      return null
    }
    expect(() => render(<Orphan />)).toThrow(/SettingsDraftProvider/)
    expect(() => render(<Readout />)).toThrow(/SettingsDraftProvider/)
    error.mockRestore()
  })
})
