// The focus hand-off on its own, with plain rows: the page tests cover the
// whole flow (checkbox, menu, Delete); these pin the edges.
import { createRef, useEffect, type RefObject } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, render, renderHook, screen } from '@testing-library/react'

import type { Task } from '@/api/tasks'
import { FOCUS_HAND_OFF_MS, useTaskFocus, useTaskFocusRestore, type TaskFocusApi } from '../useTaskFocusRestore'

const task = (id: string, status: Task['status'] = 'open'): Task =>
  ({ id, title: `Task ${id}`, status }) as Task

function Rows({
  tasks,
  fallback,
  onApi,
  generation = 0,
}: {
  tasks: Task[]
  fallback: RefObject<HTMLElement | null>
  onApi: (api: TaskFocusApi) => void
  /** Changing it remounts every row, as a row moving to another group does. */
  generation?: number
}) {
  const api = useTaskFocusRestore(tasks, fallback)
  useEffect(() => {
    onApi(api)
  }, [api, onApi])
  return (
    <>
      <button ref={fallback as RefObject<HTMLButtonElement>}>New task</button>
      <button>Elsewhere</button>
      <ul>
        {tasks.map((t) => (
          <li key={`${t.id}-${generation}`} data-task-id={t.id}>
            <button role="checkbox" aria-checked="false" aria-label={`check ${t.id}`} />
            <button data-task-title>{`title ${t.id}`}</button>
            <button aria-haspopup="menu" aria-label={`menu ${t.id}`} />
          </li>
        ))}
      </ul>
    </>
  )
}

function setup(initial: Task[]) {
  const fallback = createRef<HTMLElement>()
  let api!: TaskFocusApi
  const onApi = (a: TaskFocusApi) => (api = a)
  const utils = render(<Rows tasks={initial} fallback={fallback} onApi={onApi} />)
  const update = (tasks: Task[], generation = 0) =>
    utils.rerender(<Rows tasks={tasks} fallback={fallback} onApi={onApi} generation={generation} />)
  return { ...utils, api: () => api, update }
}

const abc = [task('a'), task('b'), task('c')]

afterEach(() => vi.useRealTimers())

describe('useTaskFocusRestore', () => {
  it('without a provider the context is inert (a row on its own, a panel)', () => {
    const { result } = renderHook(() => useTaskFocus())
    expect(() => {
      result.current.started('x')
      result.current.succeeded('x')
    }).not.toThrow()
  })

  it('a row that was remounted gets focus back on the control the user was on', () => {
    const { api, update } = setup(abc)
    screen.getByLabelText('menu b').focus()
    act(() => {
      api().started('b')
      api().succeeded('b')
    })
    update(abc, 1)
    expect(screen.getByLabelText('menu b')).toHaveFocus()
  })

  it('goes to the checkbox when the user was on no row control at all', () => {
    const { api, update } = setup(abc)
    act(() => {
      api().started('b')
      api().succeeded('b')
    })
    update(abc, 1)
    expect(screen.getByLabelText('check b')).toHaveFocus()
  })

  it('a removed row hands focus to the next row\'s title, else the previous one\'s, else the fallback', () => {
    const { api, update } = setup(abc)
    screen.getByLabelText('check b').focus()
    act(() => {
      api().started('b')
      api().succeeded('b')
    })
    update([task('a'), task('c')])
    expect(screen.getByText('title c')).toHaveFocus()

    screen.getByLabelText('check c').focus()
    act(() => {
      api().started('c')
      api().succeeded('c')
    })
    update([task('a')])
    expect(screen.getByText('title a')).toHaveFocus()

    screen.getByLabelText('check a').focus()
    act(() => {
      api().started('a')
      api().succeeded('a')
    })
    update([])
    expect(screen.getByText('New task')).toHaveFocus()
  })

  it('the neighbours are taken in the order drawn: To do, In progress, then Done', () => {
    // b is in progress, c is done, a is open: the order drawn is a, b, c.
    const { api, update } = setup([task('c', 'done'), task('a'), task('b', 'in_progress')])
    screen.getByLabelText('check a').focus()
    act(() => {
      api().started('a')
      api().succeeded('a')
    })
    update([task('c', 'done'), task('b', 'in_progress')])
    expect(screen.getByText('title b')).toHaveFocus()
  })

  it('skips a neighbour that went too and takes the next one that is left', () => {
    const { api, update } = setup(abc)
    screen.getByLabelText('check a').focus()
    act(() => {
      api().started('a')
      api().succeeded('a')
    })
    update([task('c')])
    expect(screen.getByText('title c')).toHaveFocus()
  })

  it('leaves focus alone when the user has moved on to another control', () => {
    const { api, update } = setup(abc)
    screen.getByLabelText('check b').focus()
    act(() => {
      api().started('b')
      api().succeeded('b')
    })
    screen.getByText('Elsewhere').focus()
    update([task('a'), task('c')])
    expect(screen.getByText('Elsewhere')).toHaveFocus()
  })

  it('waits while the old row is still in the document (an unrelated refetch), then restores', () => {
    const { api, update } = setup(abc)
    screen.getByLabelText('check b').focus()
    act(() => {
      api().started('b')
      api().succeeded('b')
    })
    // Another task changed first; b's row is untouched and still holds focus.
    update([task('a'), task('b'), task('c', 'done')])
    expect(screen.getByLabelText('check b')).toHaveFocus()
    // Then b moves.
    update([task('a'), task('b', 'done'), task('c', 'done')], 1)
    expect(screen.getByLabelText('check b')).toHaveFocus()
    expect(screen.getByLabelText('check b').isConnected).toBe(true)
  })

  it('a hand-off older than the limit is dropped, so it cannot take focus later', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-28T10:00:00Z'))
    const { api, update } = setup(abc)
    screen.getByLabelText('check b').focus()
    act(() => {
      api().started('b')
      api().succeeded('b')
    })
    // Focus is lost later, long after, for an unrelated reason.
    vi.setSystemTime(new Date(Date.now() + FOCUS_HAND_OFF_MS + 1))
    update([task('a'), task('c')])
    expect(document.body).toHaveFocus()
  })

  it('a hand-off is used once', () => {
    const { api, update } = setup(abc)
    screen.getByLabelText('check b').focus()
    act(() => {
      api().started('b')
      api().succeeded('b')
    })
    update([task('a'), task('c')])
    expect(screen.getByText('title c')).toHaveFocus()
    ;(document.activeElement as HTMLElement).blur()
    update([task('a')])
    expect(document.body).toHaveFocus()
  })

  it('a call that started and failed hands nothing over', () => {
    const { api, update } = setup(abc)
    screen.getByLabelText('check b').focus()
    act(() => api().started('b'))
    // No succeeded(): the row is removed by something else, focus is lost.
    update([task('a'), task('c')])
    expect(document.body).toHaveFocus()
  })
})
