// Keyboard focus for the Tasks page when the control that had it goes away.
//
// A task action (check, Start, Cancel, Delete...) changes a row's group, or
// removes it, once the lists have refetched. A row that changes group remounts
// under another parent, and a deleted row is simply gone; the browser then drops
// focus to <body> and a keyboard user starts again from the top of the page.
//
// `useTaskFocusRestore` (the page calls it) and `TaskFocusContext` (the rows
// reach it through `useTaskActions`) put it back:
//   - a row that moved: the same kind of control on the moved row (its checkbox,
//     or its menu button), whichever the user was last on;
//   - a row that left (Delete, or Complete with completed tasks hidden): the
//     title of the next row, else the previous one, else the page's own
//     fallback (the New task button), because an empty list has no row to offer.
// Only when focus was actually lost: a user who has gone on to another control
// keeps it, and a hand-off older than FOCUS_HAND_OFF_MS is dropped.
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react'

import type { Task } from '@/api/tasks'
import { groupTasks } from '@/lib/groupTasks'

type Control = 'check' | 'title' | 'menu'

// How the controls are found inside a row or card (`data-task-id` marks the
// root). The checkbox and the Radix menu trigger identify themselves; the title
// buttons carry `data-task-title`.
const CONTROL: Record<Control, string> = {
  check: '[role="checkbox"]',
  title: '[data-task-title]',
  menu: '[aria-haspopup="menu"]',
}

/** A hand-off older than this is stale: the lists never changed the way it expected (a slow refetch still fits). */
export const FOCUS_HAND_OFF_MS = 15_000

export interface TaskFocusApi {
  /**
   * A call on this task is starting (`useTaskActions`' onMutate): note which of
   * the row's controls the user is on, while it still has them.
   */
  started: (taskId: string) => void
  /**
   * The call succeeded; the row is about to move or go. `useTaskActions` calls
   * this before it invalidates the lists. A failed call never gets here.
   */
  succeeded: (taskId: string) => void
}

const NO_FOCUS_RESTORE: TaskFocusApi = { started: () => {}, succeeded: () => {} }

/** Without a provider (a row on its own, a panel) there is nothing to restore. */
export const TaskFocusContext = createContext<TaskFocusApi>(NO_FOCUS_RESTORE)
export const useTaskFocus = (): TaskFocusApi => useContext(TaskFocusContext)

interface HandOff {
  id: string
  /** The row as it was; the hand-off completes once it has left the document. */
  row: HTMLElement
  control: Control
  /** The ids to try if the row is gone: after it, nearest first, then before it, nearest first. */
  around: string[]
  at: number
}

const rowOf = (id: string): HTMLElement | undefined =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-task-id]')).find((el) => el.dataset.taskId === id)

const controlOf = (row: HTMLElement | undefined, kind: Control) =>
  row?.querySelector<HTMLElement>(CONTROL[kind]) ?? undefined

const focusIsLost = () => {
  const el = document.activeElement
  return !el || el === document.body || el === document.documentElement || !el.isConnected
}

/** The order the tasks are drawn in, for both layouts: To do, In progress, Done. */
const drawnOrder = (tasks: readonly Task[]) => {
  const g = groupTasks(tasks)
  return [...g.todo, ...g.inProgress, ...g.done].map((t) => t.id)
}

/**
 * @param tasks the tasks the page is drawing now.
 * @param fallback where focus goes when the row left and no other row is left to
 *   take it (the page's New task button).
 * @returns the api to provide through `TaskFocusContext`.
 */
export function useTaskFocusRestore(tasks: readonly Task[], fallback: RefObject<HTMLElement | null>): TaskFocusApi {
  const drawn = useRef(tasks)
  const last = useRef<{ id: string; kind: Control } | null>(null)
  const started = useRef(new Map<string, Control>())
  const handOff = useRef<HandOff | null>(null)

  // Which control of which row the keyboard (or pointer) was last on. A menu's
  // items live in a portal outside the row and are ignored, so after choosing
  // an item the answer is still the menu button, where Radix returns focus.
  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      const el = e.target
      if (!(el instanceof Element)) return
      const id = el.closest<HTMLElement>('[data-task-id]')?.dataset.taskId
      const kind = (Object.keys(CONTROL) as Control[]).find((k) => el.matches(CONTROL[k]))
      if (id && kind) last.current = { id, kind }
    }
    document.addEventListener('focusin', onFocusIn)
    return () => document.removeEventListener('focusin', onFocusIn)
  }, [])

  const api = useMemo<TaskFocusApi>(
    () => ({
      started: (id) => {
        // A menu item that has just been chosen is still focused (the menu
        // closes after its handler); otherwise the last control the user was on,
        // else the checkbox (a pointer that never focuses buttons, Safari).
        const inMenu = document.activeElement?.closest('[role="menu"]')
        started.current.set(id, inMenu ? 'menu' : last.current?.id === id ? last.current.kind : 'check')
      },
      succeeded: (id) => {
        const row = rowOf(id)
        if (!row) return
        const ids = drawnOrder(drawn.current)
        const at = ids.indexOf(id)
        handOff.current = {
          id,
          row,
          control: started.current.get(id) ?? 'check',
          around: at < 0 ? [] : [...ids.slice(at + 1), ...ids.slice(0, at).reverse()],
          at: Date.now(),
        }
        started.current.delete(id)
      },
    }),
    [],
  )

  // Runs after every render of the page (a cheap early return unless a hand-off
  // is waiting), so it sees the commit that removed the old row and mounted the
  // new one however that came about.
  useLayoutEffect(() => {
    drawn.current = tasks
    const pending = handOff.current
    if (!pending) return
    if (Date.now() - pending.at > FOCUS_HAND_OFF_MS) {
      handOff.current = null
      return
    }
    // The old row is still here: the commit that moves it has not happened.
    if (pending.row.isConnected) return
    handOff.current = null
    if (!focusIsLost()) return

    const moved = rowOf(pending.id)
    if (moved) {
      ;(controlOf(moved, pending.control) ?? controlOf(moved, 'check'))?.focus()
      return
    }
    for (const id of pending.around) {
      const title = controlOf(rowOf(id), 'title')
      if (title) {
        title.focus()
        return
      }
    }
    fallback.current?.focus()
  })

  return api
}
