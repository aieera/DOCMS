import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'

// Files dragged in from the operating system. The explorer's own drag-and-drop is pointer-based
// (dnd-kit) and never raises these events, so anything here that carries `Files` is from outside.
// `dragOver` is true while such a drag is over the zone, for the overlay; a drop hands the files to
// `onFiles`. `enabled` is false when there is nowhere to put the files (no folder to upload to, the
// workspace cannot be opened): the zone then shows nothing and uploads nothing, but it still takes
// the drop away from the browser (a no-drop cursor), which would otherwise open the file in this tab
// and take the user out of the app.

type Handlers = {
  onDragEnter(e: DragEvent): void
  onDragOver(e: DragEvent): void
  onDragLeave(e: DragEvent): void
  onDrop(e: DragEvent): void
}

/** The drag carries files (not text, a link, or an element of the page). */
const carriesFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files')

/** Says "not here" with the cursor, for a drag that carries files into a zone that has nowhere to put them. */
function refuse(e: DragEvent) {
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'
}

/**
 * The files of a drop, without the folders, and how many folders there were: a folder dragged from
 * the desktop arrives as a `File` with no content, and uploading it would create an empty document.
 * Which entries are folders is only readable while the event is being handled, so this is called
 * synchronously. A browser with no Entries API (or whose items do not line up with the files) gives
 * every file and no folders.
 */
function droppedFiles(dt: DataTransfer | null | undefined): { files: File[]; folders: number } {
  const files = Array.from(dt?.files ?? [])
  const entries = Array.from(dt?.items ?? []).filter((item) => item.kind === 'file')
  if (entries.length !== files.length || entries.some((item) => typeof item.webkitGetAsEntry !== 'function')) return { files, folders: 0 }
  const isFolder = entries.map((item) => item.webkitGetAsEntry()?.isFile === false)
  return { files: files.filter((_, i) => !isFolder[i]), folders: isFolder.filter(Boolean).length }
}

/**
 * `onFolders` hears of a drop that carried folders (how many), which are never uploaded: for a drop
 * of folders alone it is the only answer the user gets, since `onFiles` is not called.
 */
export function useDesktopDrop(
  onFiles: (files: File[]) => void,
  enabled: boolean,
  onFolders?: (count: number) => void,
): { dragOver: boolean; handlers: Handlers } {
  const [dragOver, setDragOver] = useState(false)
  // dragenter fires again for every child the pointer crosses and dragleave for every one it leaves:
  // the overlay shows on the first enter and hides on the leave that balances it.
  const depth = useRef(0)
  const filesRef = useRef(onFiles)
  const foldersRef = useRef(onFolders)
  useEffect(() => {
    filesRef.current = onFiles
    foldersRef.current = onFolders
  })

  // Disabled mid-drag: the overlay goes, and the next drag counts from nothing. (State is adjusted
  // while rendering, so the stale overlay is never committed.)
  if (!enabled && dragOver) setDragOver(false)
  useEffect(() => {
    if (!enabled) depth.current = 0
  }, [enabled])

  const onDragEnter = useCallback(
    (e: DragEvent) => {
      if (!carriesFiles(e)) return
      e.preventDefault()
      // Refused from the first event: Firefox and Safari pick the drop target on dragenter, and one
      // that was never cancelled hands the drop (and the file) to the page.
      if (!enabled) return refuse(e)
      depth.current += 1
      if (depth.current === 1) setDragOver(true)
    },
    [enabled],
  )

  const onDragOver = useCallback(
    (e: DragEvent) => {
      if (!carriesFiles(e)) return
      // Cancelled, or the browser refuses the drop.
      e.preventDefault()
      // Nowhere to put the files: say so with the cursor, and no drop follows for the browser to
      // open the file with.
      if (!enabled) return refuse(e)
      // Over the zone with no overlay: the zone was enabled again mid-drag (its `enter` came while it
      // was off). Counted as the enter it missed, so the leave that follows balances.
      if (depth.current === 0) {
        depth.current = 1
        setDragOver(true)
      }
    },
    [enabled],
  )

  const onDragLeave = useCallback(
    (e: DragEvent) => {
      if (!enabled || !carriesFiles(e)) return
      e.preventDefault()
      depth.current = Math.max(0, depth.current - 1)
      if (depth.current === 0) setDragOver(false)
    },
    [enabled],
  )

  const onDrop = useCallback(
    (e: DragEvent) => {
      const dt = e.dataTransfer
      // Not a drop of ours: leave it to the browser.
      if (!dt?.files.length && !carriesFiles(e)) return
      // Or the browser opens the file in this tab (and with the zone off, there is nowhere to put it).
      e.preventDefault()
      if (!enabled) return
      depth.current = 0
      setDragOver(false)
      const { files, folders } = droppedFiles(dt)
      if (files.length > 0) filesRef.current(files)
      if (folders > 0) foldersRef.current?.(folders)
    },
    [enabled],
  )

  const handlers = useMemo<Handlers>(() => ({ onDragEnter, onDragOver, onDragLeave, onDrop }), [onDragEnter, onDragOver, onDragLeave, onDrop])
  return { dragOver, handlers }
}
