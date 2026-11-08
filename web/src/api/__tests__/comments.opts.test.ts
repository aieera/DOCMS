// The comments panel reports its own failures (one toast each), so the client's generic toast is
// switched off per call (`suppressErrorToast`). Client-side only: the request is unchanged, and a
// call that passes no option sends the request it always did.
import { describe, it, expect, vi } from 'vitest'

import { api } from '@/api/client'
import {
  addReaction,
  createComment,
  deleteComment,
  removeReaction,
  replyToComment,
  resolveComment,
  unresolveComment,
} from '@/api/comments'

const SILENT = { suppressErrorToast: true }

describe('api/comments: suppressErrorToast', () => {
  it('createComment posts the body and forwards the option as the request config', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { id: 'c1' } })
    try {
      await createComment('d1', 'hello', 'v1', SILENT)
      expect(post).toHaveBeenLastCalledWith('/documents/d1/comments', { body: 'hello', version_id: 'v1' }, SILENT)
      await createComment('d1', 'hello')
      expect(post).toHaveBeenLastCalledWith('/documents/d1/comments', { body: 'hello', version_id: undefined }, undefined)
    } finally {
      post.mockRestore()
    }
  })

  it('replyToComment posts the reply and forwards the option', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { id: 'r1' } })
    try {
      await replyToComment('c1', 'thanks', SILENT)
      expect(post).toHaveBeenLastCalledWith('/comments/c1/replies', { body: 'thanks' }, SILENT)
      await replyToComment('c1', 'thanks')
      expect(post).toHaveBeenLastCalledWith('/comments/c1/replies', { body: 'thanks' }, undefined)
    } finally {
      post.mockRestore()
    }
  })

  it.each([
    ['resolveComment', resolveComment, '/comments/c1/resolve'],
    ['unresolveComment', unresolveComment, '/comments/c1/unresolve'],
  ])('%s posts with no body and forwards the option', async (_name, fn, url) => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: undefined })
    try {
      await fn('c1', SILENT)
      expect(post).toHaveBeenLastCalledWith(url, undefined, SILENT)
      await fn('c1')
      expect(post).toHaveBeenLastCalledWith(url, undefined, undefined)
    } finally {
      post.mockRestore()
    }
  })

  it('deleteComment forwards the option in the request config', async () => {
    const del = vi.spyOn(api, 'delete').mockResolvedValue({ data: undefined })
    try {
      await deleteComment('c1', SILENT)
      expect(del).toHaveBeenLastCalledWith('/comments/c1', SILENT)
      await deleteComment('c1')
      expect(del).toHaveBeenLastCalledWith('/comments/c1', undefined)
    } finally {
      del.mockRestore()
    }
  })

  it('addReaction posts the emoji and forwards the option', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: undefined })
    try {
      await addReaction('c1', '👍', SILENT)
      expect(post).toHaveBeenLastCalledWith('/comments/c1/reactions', { emoji: '👍' }, SILENT)
      await addReaction('c1', '👍')
      expect(post).toHaveBeenLastCalledWith('/comments/c1/reactions', { emoji: '👍' }, undefined)
    } finally {
      post.mockRestore()
    }
  })

  it('removeReaction keeps the emoji in the request body and adds the option to the config', async () => {
    const del = vi.spyOn(api, 'delete').mockResolvedValue({ data: undefined })
    try {
      await removeReaction('c1', '👍', SILENT)
      expect(del).toHaveBeenLastCalledWith('/comments/c1/reactions', { data: { emoji: '👍' }, suppressErrorToast: true })
      await removeReaction('c1', '👍')
      expect(del).toHaveBeenLastCalledWith('/comments/c1/reactions', { data: { emoji: '👍' } })
    } finally {
      del.mockRestore()
    }
  })
})
