import { create } from 'zustand'
import type { DuplicateMatch } from '@/api/documents'

// A row's life: `pending` (hashing, checking the name), `waiting` while the file's fate is the
// user's to decide (the "already exists" prompt below), `uploading`, then one of the three ends:
// `completed`, `failed`, or `skipped`, the user's "don't upload this one".
export interface UploadItem {
  id: string
  file: File
  progress: number
  status: 'pending' | 'waiting' | 'uploading' | 'completed' | 'failed' | 'skipped'
  error?: string
}

// A prompt is an in-flight "this file already exists - what now?" decision.
// uploadFiles awaits the resolver; a globally-mounted dialog renders the
// prompt and resolves it. Uploads within a batch are sequential, but two
// batches can run concurrently (M-29), so prompts queue FIFO:
// `duplicatePrompt` is the head of `duplicateQueue`.
//
// Two kinds share the queue (one dialog is up at a time):
//   - 'content': the bytes already exist in the workspace (same SHA-256).
//     Skip, or upload anyway.
//   - 'name': a document with the file's name is already in the target
//     folder (QA 2026-11-04 #13). Upload as a new version of it, keep both
//     (the new one is renamed), or skip.
export interface ContentDuplicatePrompt {
  kind: 'content'
  fileName: string
  matches: DuplicateMatch[]
  resolve: (proceed: boolean) => void
}

/** The document that already holds the file's name in the target folder. */
export interface NameConflictExisting {
  document_id: string
  title: string
  created_at?: string
  updated_at?: string
  /** A WORM lock on it: the server refuses a new version until this date. */
  worm_retain_until?: string | null
}

export type NameConflictChoice = 'new_version' | 'keep_both' | 'skip'

export interface NameConflictPrompt {
  kind: 'name'
  fileName: string
  existing: NameConflictExisting
  /** The name "Keep both" would give the new document ("report (2).pdf"). */
  suggestedName: string
  /** The existing document's content is byte-for-byte the file's (same SHA-256). */
  sameContent: boolean
  resolve: (choice: NameConflictChoice) => void
}

export type DuplicatePrompt = ContentDuplicatePrompt | NameConflictPrompt

export interface NameConflictRequest {
  existing: NameConflictExisting
  suggestedName: string
  sameContent: boolean
}

interface UploadState {
  uploads: Map<string, UploadItem>
  addUpload: (item: UploadItem) => void
  updateProgress: (id: string, progress: number) => void
  setStatus: (id: string, status: UploadItem['status'], error?: string) => void
  removeUpload: (id: string) => void
  clearCompleted: () => void
  // Duplicate-confirmation handshake.
  duplicatePrompt: DuplicatePrompt | null
  duplicateQueue: DuplicatePrompt[]
  requestDuplicateDecision: (fileName: string, matches: DuplicateMatch[]) => Promise<boolean>
  requestNameConflictDecision: (fileName: string, request: NameConflictRequest) => Promise<NameConflictChoice>
  /** Answers the head prompt. `false` is skip (a name prompt closed by Escape or the backdrop); `true` proceeds / keeps both. */
  resolveDuplicate: (proceed: boolean) => void
  /** Answers the head prompt when it is a name conflict. */
  resolveNameConflict: (choice: NameConflictChoice) => void
  // H-25: drop every upload row and release any pending duplicate
  // decision (resolved as "skip") — called on logout.
  reset: () => void
}

export const useUploadStore = create<UploadState>((set, get) => ({
  uploads: new Map(),
  addUpload: (item) =>
    set((s) => { const m = new Map(s.uploads); m.set(item.id, item); return { uploads: m } }),
  updateProgress: (id, progress) =>
    set((s) => {
      const m = new Map(s.uploads)
      const item = m.get(id)
      if (item) m.set(id, { ...item, progress })
      return { uploads: m }
    }),
  setStatus: (id, status, error) =>
    set((s) => {
      const m = new Map(s.uploads)
      const item = m.get(id)
      if (item) m.set(id, { ...item, status, error })
      return { uploads: m }
    }),
  removeUpload: (id) =>
    set((s) => { const m = new Map(s.uploads); m.delete(id); return { uploads: m } }),
  clearCompleted: () =>
    set((s) => {
      const m = new Map(s.uploads)
      for (const [k, v] of m) { if (v.status === 'completed' || v.status === 'skipped') m.delete(k) }
      return { uploads: m }
    }),
  duplicatePrompt: null,
  duplicateQueue: [],
  requestDuplicateDecision: (fileName, matches) =>
    new Promise<boolean>((resolve) => {
      set((s) => {
        const queue = [...s.duplicateQueue, { kind: 'content' as const, fileName, matches, resolve }]
        return { duplicateQueue: queue, duplicatePrompt: queue[0] }
      })
    }),
  requestNameConflictDecision: (fileName, request) =>
    new Promise<NameConflictChoice>((resolve) => {
      set((s) => {
        const queue = [...s.duplicateQueue, { kind: 'name' as const, fileName, ...request, resolve }]
        return { duplicateQueue: queue, duplicatePrompt: queue[0] }
      })
    }),
  resolveDuplicate: (proceed) => {
    const [head, ...rest] = get().duplicateQueue
    set({ duplicateQueue: rest, duplicatePrompt: rest[0] ?? null })
    if (head?.kind === 'name') head.resolve(proceed ? 'keep_both' : 'skip')
    else head?.resolve(proceed)
  },
  resolveNameConflict: (choice) => {
    const [head, ...rest] = get().duplicateQueue
    set({ duplicateQueue: rest, duplicatePrompt: rest[0] ?? null })
    if (head?.kind === 'name') head.resolve(choice)
    else head?.resolve(choice !== 'skip')
  },
  reset: () => {
    const pending = get().duplicateQueue
    set({ uploads: new Map(), duplicatePrompt: null, duplicateQueue: [] })
    // Released as "skip", never as a decision to upload.
    for (const p of pending) {
      if (p.kind === 'name') p.resolve('skip')
      else p.resolve(false)
    }
  },
}))
