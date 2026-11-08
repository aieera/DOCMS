import { describe, it, expect, beforeEach } from 'vitest'
import { useUploadStore } from '@/store/uploadStore'

// M-29: two concurrent upload batches each await a duplicate decision.
// A single-slot prompt let the second request overwrite the first, so
// the first batch's promise never resolved and its files stranded in
// `pending`. Prompts are now a FIFO queue.
describe('uploadStore duplicate prompts (M-29)', () => {
  beforeEach(() => useUploadStore.getState().reset())

  it('two batches both resolve', async () => {
    const s = useUploadStore.getState()
    const first = s.requestDuplicateDecision('a.pdf', [])
    const second = s.requestDuplicateDecision('b.pdf', [])

    // Head of the queue is shown first.
    expect(useUploadStore.getState().duplicatePrompt?.fileName).toBe('a.pdf')
    useUploadStore.getState().resolveDuplicate(true)
    await expect(first).resolves.toBe(true)

    // Then the second batch's prompt.
    expect(useUploadStore.getState().duplicatePrompt?.fileName).toBe('b.pdf')
    useUploadStore.getState().resolveDuplicate(false)
    await expect(second).resolves.toBe(false)

    expect(useUploadStore.getState().duplicatePrompt).toBeNull()
  })

  it('reset releases every queued prompt as skip', async () => {
    const s = useUploadStore.getState()
    const p1 = s.requestDuplicateDecision('a.pdf', [])
    const p2 = s.requestDuplicateDecision('b.pdf', [])
    useUploadStore.getState().reset()
    await expect(p1).resolves.toBe(false)
    await expect(p2).resolves.toBe(false)
    expect(useUploadStore.getState().duplicatePrompt).toBeNull()
  })
})

// QA 2026-11-04 #13: a file whose name is already taken in the target folder asks a three-way
// question (new version / keep both / skip). It queues with the content-duplicate prompts, so only
// one dialog is ever up and both kinds resolve in order.
describe('uploadStore name-conflict prompts', () => {
  beforeEach(() => useUploadStore.getState().reset())

  const existing = { document_id: 'd1', title: 'report.pdf', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-02-01T00:00:00Z' }

  it('resolves with the chosen action', async () => {
    const decision = useUploadStore
      .getState()
      .requestNameConflictDecision('report.pdf', { existing, suggestedName: 'report (2).pdf', sameContent: false })

    const prompt = useUploadStore.getState().duplicatePrompt
    expect(prompt).toMatchObject({
      kind: 'name',
      fileName: 'report.pdf',
      existing,
      suggestedName: 'report (2).pdf',
      sameContent: false,
    })
    useUploadStore.getState().resolveNameConflict('new_version')
    await expect(decision).resolves.toBe('new_version')
    expect(useUploadStore.getState().duplicatePrompt).toBeNull()
  })

  it('queues behind a content-duplicate prompt, in the order asked', async () => {
    const s = useUploadStore.getState()
    const content = s.requestDuplicateDecision('a.pdf', [])
    const name = s.requestNameConflictDecision('b.pdf', { existing, suggestedName: 'b (2).pdf', sameContent: true })

    expect(useUploadStore.getState().duplicatePrompt?.kind).toBe('content')
    useUploadStore.getState().resolveDuplicate(true)
    await expect(content).resolves.toBe(true)

    expect(useUploadStore.getState().duplicatePrompt?.kind).toBe('name')
    useUploadStore.getState().resolveNameConflict('keep_both')
    await expect(name).resolves.toBe('keep_both')
  })

  // The dialog closing by Escape or the backdrop calls resolveDuplicate(false): skip, the safe choice.
  it('resolveDuplicate(false) on a name prompt means skip', async () => {
    const decision = useUploadStore
      .getState()
      .requestNameConflictDecision('report.pdf', { existing, suggestedName: 'report (2).pdf', sameContent: false })
    useUploadStore.getState().resolveDuplicate(false)
    await expect(decision).resolves.toBe('skip')
  })

  it('reset releases a queued name prompt as skip', async () => {
    const decision = useUploadStore
      .getState()
      .requestNameConflictDecision('report.pdf', { existing, suggestedName: 'report (2).pdf', sameContent: false })
    useUploadStore.getState().reset()
    await expect(decision).resolves.toBe('skip')
    expect(useUploadStore.getState().duplicatePrompt).toBeNull()
  })
})
