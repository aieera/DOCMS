// Files dragged in from the operating system: the overlay shows while they are over the explorer,
// and a drop hands them to the uploader. Only a drag that carries files counts (the explorer's own
// drag-and-drop is pointer-based and never reaches this), and only while the zone is enabled.

import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { useDesktopDrop } from '../useDesktopDrop'

type Handlers = ReturnType<typeof useDesktopDrop>['handlers']

const drag = (types: string[], files: File[] = []) => ({
  dataTransfer: { types, files, dropEffect: 'copy' as string },
  preventDefault: vi.fn(),
})
type Event = ReturnType<typeof drag>

/** What a dropped OS entry looks like to the page: `isFile` false is a folder. `entry: undefined` is a browser without the Entries API. */
const entryItem = (file: File, isFile: boolean | undefined) => ({
  kind: 'file',
  getAsFile: () => file,
  webkitGetAsEntry: isFile === undefined ? undefined : () => ({ isFile, isDirectory: !isFile }),
})

function setup(enabled = true) {
  const onFiles = vi.fn()
  const onFolders = vi.fn()
  const view = renderHook(({ enabled }: { enabled: boolean }) => useDesktopDrop(onFiles, enabled, onFolders), { initialProps: { enabled } })
  const h = () => view.result.current.handlers
  const over = () => view.result.current.dragOver
  /** Calls a handler the way React does, inside act. */
  const fire = (name: keyof Handlers, event: Event) => act(() => (h()[name] as (e: unknown) => void)(event))
  return { onFiles, onFolders, view, over, fire }
}

const FILES = ['Files']

describe('dragOver', () => {
  it('is false until a drag of files enters', () => {
    const { over } = setup()
    expect(over()).toBe(false)
  })

  it('turns true when a drag that carries files enters', () => {
    const { over, fire } = setup()
    fire('onDragEnter', drag(FILES))
    expect(over()).toBe(true)
  })

  it('counts enters and leaves: the pointer crossing a child fires leave then enter, and the overlay stays', () => {
    const { over, fire } = setup()
    fire('onDragEnter', drag(FILES))
    fire('onDragEnter', drag(FILES))
    fire('onDragLeave', drag(FILES))
    expect(over()).toBe(true)
    fire('onDragLeave', drag(FILES))
    expect(over()).toBe(false)
  })

  it('a stray leave never drives the count below zero: the next drag still shows the overlay once', () => {
    const { over, fire } = setup()
    fire('onDragLeave', drag(FILES))
    fire('onDragLeave', drag(FILES))
    fire('onDragEnter', drag(FILES))
    expect(over()).toBe(true)
    fire('onDragLeave', drag(FILES))
    expect(over()).toBe(false)
  })

  it('ignores a drag that does not carry files (text, a link, the page\'s own elements)', () => {
    const { over, fire } = setup()
    const event = drag(['text/plain'])
    fire('onDragEnter', event)
    expect(over()).toBe(false)
    expect(event.preventDefault).not.toHaveBeenCalled()
    fire('onDragLeave', drag(['text/plain']))
    expect(over()).toBe(false)
  })

  it('a text drag that leaves does not cancel a file drag that is over', () => {
    const { over, fire } = setup()
    fire('onDragEnter', drag(FILES))
    fire('onDragLeave', drag(['text/plain']))
    // The count is the files drag's alone; a foreign leave is not its leave.
    expect(over()).toBe(true)
  })

  it('reads the types the way a browser hands them over (a DOMStringList-like, not an array)', () => {
    const { over, fire } = setup()
    const types = { 0: 'Files', length: 1, contains: (s: string) => s === 'Files', [Symbol.iterator]: Array.prototype[Symbol.iterator] }
    fire('onDragEnter', { dataTransfer: { types, files: [] }, preventDefault: vi.fn() } as unknown as Event)
    expect(over()).toBe(true)
  })

  it('a drag with no dataTransfer at all is ignored', () => {
    const { over, fire } = setup()
    fire('onDragEnter', { preventDefault: vi.fn() } as unknown as Event)
    expect(over()).toBe(false)
  })
})

describe('onDragOver', () => {
  it('lets a drag of files drop here: the default would refuse it', () => {
    const { fire } = setup()
    const event = drag(FILES)
    fire('onDragOver', event)
    expect(event.preventDefault).toHaveBeenCalled()
  })

  it('leaves any other drag alone', () => {
    const { fire } = setup()
    const event = drag(['text/plain'])
    fire('onDragOver', event)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(event.dataTransfer.dropEffect).toBe('copy')
  })

  it('brings the overlay back when a drag is over the zone with the overlay down (re-enabled mid-drag)', () => {
    const { over, fire, view } = setup(true)
    fire('onDragEnter', drag(FILES))
    view.rerender({ enabled: false })
    expect(over()).toBe(false)
    view.rerender({ enabled: true })
    // The browser keeps firing dragover on the element the pointer is over.
    fire('onDragOver', drag(FILES))
    expect(over()).toBe(true)
    // And the leave that follows balances it: one leave and it is down again.
    fire('onDragLeave', drag(FILES))
    expect(over()).toBe(false)
  })

  it('counts the enter it missed, so crossing a child afterwards does not flicker the overlay off', () => {
    const { over, fire, view } = setup(true)
    view.rerender({ enabled: false })
    view.rerender({ enabled: true })
    fire('onDragOver', drag(FILES))
    // The pointer moves into a child (enter fires on the child first, then leave on the parent).
    fire('onDragEnter', drag(FILES))
    fire('onDragLeave', drag(FILES))
    expect(over()).toBe(true)
    fire('onDragLeave', drag(FILES))
    expect(over()).toBe(false)
  })

  it('keeps the count when the overlay is already up: dragover is not another enter', () => {
    const { over, fire } = setup()
    fire('onDragEnter', drag(FILES))
    fire('onDragOver', drag(FILES))
    fire('onDragOver', drag(FILES))
    fire('onDragLeave', drag(FILES))
    expect(over()).toBe(false)
  })

  it('does not show the overlay for a drag that is not files', () => {
    const { over, fire } = setup()
    fire('onDragOver', drag(['text/plain']))
    expect(over()).toBe(false)
  })
})

describe('onDrop', () => {
  const file = new File(['x'], 'plan.pdf', { type: 'application/pdf' })

  it('hands the dropped files to onFiles and hides the overlay', () => {
    const { onFiles, over, fire } = setup()
    fire('onDragEnter', drag(FILES))
    expect(over()).toBe(true)
    const event = drag(FILES, [file])
    fire('onDrop', event)
    expect(onFiles).toHaveBeenCalledTimes(1)
    expect(onFiles).toHaveBeenCalledWith([file])
    expect(over()).toBe(false)
    // The browser would otherwise open the file in the tab.
    expect(event.preventDefault).toHaveBeenCalled()
  })

  it('hands over a real array, in order', () => {
    const { onFiles, fire } = setup()
    const other = new File(['y'], 'notes.txt')
    const list = { 0: file, 1: other, length: 2, [Symbol.iterator]: Array.prototype[Symbol.iterator] }
    fire('onDrop', { dataTransfer: { types: FILES, files: list }, preventDefault: vi.fn() } as unknown as Event)
    expect(onFiles).toHaveBeenCalledWith([file, other])
    expect(Array.isArray(onFiles.mock.calls[0][0])).toBe(true)
  })

  it('resets the count: a drag after a drop starts from nothing', () => {
    const { over, fire } = setup()
    fire('onDragEnter', drag(FILES))
    fire('onDragEnter', drag(FILES))
    fire('onDrop', drag(FILES, [file]))
    fire('onDragEnter', drag(FILES))
    expect(over()).toBe(true)
    fire('onDragLeave', drag(FILES))
    expect(over()).toBe(false)
  })

  it('a drop with no files uploads nothing', () => {
    const { onFiles, over, fire } = setup()
    fire('onDragEnter', drag(FILES))
    fire('onDrop', drag(FILES, []))
    expect(onFiles).not.toHaveBeenCalled()
    expect(over()).toBe(false)
  })

  it('a drop that is not files is left to the browser', () => {
    const { onFiles, fire } = setup()
    const event = drag(['text/plain'])
    fire('onDrop', event)
    expect(onFiles).not.toHaveBeenCalled()
    expect(event.preventDefault).not.toHaveBeenCalled()
  })

  describe('a folder dropped from the desktop', () => {
    const dir = new File([], 'Contracts')
    const dropOf = (items: unknown, files: File[]) =>
      ({ dataTransfer: { types: FILES, files, items }, preventDefault: vi.fn() }) as unknown as Event

    it('is not a file: only the real files go to onFiles', () => {
      const { onFiles, fire } = setup()
      const other = new File(['y'], 'notes.txt')
      fire('onDrop', dropOf([entryItem(file, true), entryItem(dir, false), entryItem(other, true)], [file, dir, other]))
      expect(onFiles).toHaveBeenCalledWith([file, other])
    })

    it('a drop of folders alone uploads nothing, and still keeps the browser from opening it', () => {
      const { onFiles, over, fire } = setup()
      fire('onDragEnter', drag(FILES))
      const event = dropOf([entryItem(dir, false)], [dir])
      fire('onDrop', event)
      expect(onFiles).not.toHaveBeenCalled()
      expect(event.preventDefault).toHaveBeenCalled()
      expect(over()).toBe(false)
    })

    it('says how many folders were left out, whether or not files came with them', () => {
      const { onFiles, onFolders, fire } = setup()
      fire('onDrop', dropOf([entryItem(dir, false)], [dir]))
      expect(onFolders).toHaveBeenLastCalledWith(1)
      expect(onFiles).not.toHaveBeenCalled()

      const other = new File([], 'Archive')
      fire('onDrop', dropOf([entryItem(file, true), entryItem(dir, false), entryItem(other, false)], [file, dir, other]))
      expect(onFiles).toHaveBeenCalledWith([file])
      expect(onFolders).toHaveBeenLastCalledWith(2)
    })

    it('says nothing about folders when there were none, or when the zone is off', () => {
      const { onFolders, fire } = setup()
      fire('onDrop', dropOf([entryItem(file, true)], [file]))
      expect(onFolders).not.toHaveBeenCalled()

      const off = setup(false)
      off.fire('onDrop', dropOf([entryItem(dir, false)], [dir]))
      expect(off.onFolders).not.toHaveBeenCalled()
    })

    it('an entry the browser cannot describe (null) is kept: it is read as a file', () => {
      const { onFiles, fire } = setup()
      const unknown = { kind: 'file', getAsFile: () => file, webkitGetAsEntry: () => null }
      fire('onDrop', dropOf([unknown], [file]))
      expect(onFiles).toHaveBeenCalledWith([file])
    })

    it('falls back to the files when the browser has no Entries API', () => {
      const { onFiles, fire } = setup()
      fire('onDrop', dropOf([entryItem(file, undefined), entryItem(dir, undefined)], [file, dir]))
      expect(onFiles).toHaveBeenCalledWith([file, dir])
    })

    it('falls back to the files when the items do not line up with them: no guessing which is which', () => {
      const { onFiles, fire } = setup()
      const other = new File(['y'], 'notes.txt')
      // One folder entry for two files: reading it by position would drop the wrong one.
      fire('onDrop', dropOf([entryItem(dir, false)], [file, other]))
      expect(onFiles).toHaveBeenCalledWith([file, other])
    })

    it('ignores a dragged string among the items: only the file kind lines up with the files', () => {
      const { onFiles, fire } = setup()
      fire('onDrop', dropOf([{ kind: 'string', getAsFile: () => null }, entryItem(file, true), entryItem(dir, false)], [file, dir]))
      expect(onFiles).toHaveBeenCalledWith([file])
    })
  })

  it('calls the latest onFiles: the uploader is rebuilt when the open folder changes', () => {
    const first = vi.fn()
    const second = vi.fn()
    const view = renderHook(({ onFiles }: { onFiles: (f: File[]) => void }) => useDesktopDrop(onFiles, true), { initialProps: { onFiles: first } })
    view.rerender({ onFiles: second })
    act(() => view.result.current.handlers.onDrop(drag(FILES, [file]) as never))
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledWith([file])
  })
})

describe('enabled: false', () => {
  const file = new File(['x'], 'plan.pdf')

  it('shows no overlay and uploads nothing', () => {
    const { onFiles, over, fire } = setup(false)
    fire('onDragEnter', drag(FILES))
    expect(over()).toBe(false)
    fire('onDragOver', drag(FILES))
    expect(over()).toBe(false)
    fire('onDrop', drag(FILES, [file]))
    expect(over()).toBe(false)
    expect(onFiles).not.toHaveBeenCalled()
  })

  it('refuses the drag from its first event: Firefox and Safari decide on dragenter, and would otherwise fall through to the page', () => {
    const { over, fire } = setup(false)
    const enter = drag(FILES)
    fire('onDragEnter', enter)
    expect(enter.preventDefault).toHaveBeenCalled()
    expect(enter.dataTransfer.dropEffect).toBe('none')
    // And leaving it again changes nothing either: no overlay, no count.
    fire('onDragLeave', drag(FILES))
    expect(over()).toBe(false)
  })

  it('refuses the drop instead of leaving it to the browser, which would open the file and leave the app', () => {
    const { fire } = setup(false)
    const over = drag(FILES)
    fire('onDragOver', over)
    // Cancelled, with the effect "none": the pointer shows a no-drop cursor and no drop event follows.
    expect(over.preventDefault).toHaveBeenCalled()
    expect(over.dataTransfer.dropEffect).toBe('none')
    // And a drop that comes anyway is swallowed too.
    const dropped = drag(FILES, [file])
    fire('onDrop', dropped)
    expect(dropped.preventDefault).toHaveBeenCalled()
  })

  it('leaves a drag that is not files alone, as ever', () => {
    const { onFiles, fire } = setup(false)
    const over = drag(['text/plain'])
    fire('onDragEnter', over)
    fire('onDragOver', over)
    fire('onDrop', over)
    expect(over.preventDefault).not.toHaveBeenCalled()
    expect(over.dataTransfer.dropEffect).toBe('copy')
    expect(onFiles).not.toHaveBeenCalled()
  })

  it('a drag whose dataTransfer takes no dropEffect does not throw', () => {
    const { fire } = setup(false)
    const bare = { dataTransfer: { types: FILES, files: [] }, preventDefault: vi.fn() } as unknown as Event
    expect(() => fire('onDragOver', bare)).not.toThrow()
    expect(() => fire('onDragEnter', bare)).not.toThrow()
  })

  it('hides an overlay that is up when the zone is disabled mid-drag, and starts clean when it is enabled again', () => {
    const { over, fire, view } = setup(true)
    fire('onDragEnter', drag(FILES))
    expect(over()).toBe(true)
    view.rerender({ enabled: false })
    expect(over()).toBe(false)
    view.rerender({ enabled: true })
    // The count was reset with it: one enter, one leave, and it is down.
    fire('onDragEnter', drag(FILES))
    fire('onDragLeave', drag(FILES))
    expect(over()).toBe(false)
  })
})

describe('on a real element', () => {
  function Zone({ onFiles }: { onFiles: (f: File[]) => void }) {
    const { dragOver, handlers } = useDesktopDrop(onFiles, true)
    return (
      <div {...handlers} data-testid="zone">
        <button type="button">child</button>
        {dragOver && <p>Drop here</p>}
      </div>
    )
  }

  it('shows while files are over, leaves with them, and uploads what was dropped', () => {
    const onFiles = vi.fn()
    render(<Zone onFiles={onFiles} />)
    const zone = screen.getByTestId('zone')
    fireEvent.dragEnter(zone, { dataTransfer: { types: ['Files'], files: [] } })
    expect(screen.getByText('Drop here')).toBeInTheDocument()
    fireEvent.dragLeave(zone, { dataTransfer: { types: ['Files'], files: [] } })
    expect(screen.queryByText('Drop here')).not.toBeInTheDocument()
    const file = new File(['x'], 'a.pdf')
    fireEvent.dragEnter(zone, { dataTransfer: { types: ['Files'], files: [file] } })
    fireEvent.drop(zone, { dataTransfer: { types: ['Files'], files: [file] } })
    expect(onFiles).toHaveBeenCalledWith([file])
    expect(screen.queryByText('Drop here')).not.toBeInTheDocument()
  })
})
