// ADR 0086 — unified notification preferences API client.
import type { CallOptions } from './callOptions'
import { api } from './client'

export type Channel = 'in_app' | 'email' | 'push' | 'slack' | 'teams' | 'sms'

export interface PrefCell {
  tenant_id?: string
  user_id?: string
  channel: Channel
  event_type: string
  is_enabled: boolean
  digest_enabled: boolean
}

export interface Snooze {
  id: string
  event_type: string
  until_at: string
  reason?: string
  created_at: string
}

export interface DND {
  dnd_start: string // "HH:MM"
  dnd_end: string
  timezone: string
  updated_at?: string
}

// CHANNELS / EVENT_TYPES drive the matrix in My settings, so the section renders before the user has
// saved a cell (the backend returns []). The event order is the matrix's, top to bottom. Names and
// descriptions are in the catalogue (`settings.notif.events.<id>`).
export const CHANNELS: Channel[] = ['in_app', 'email', 'push', 'slack', 'teams', 'sms']
export const EVENT_TYPES = [
  'comment.mention',
  'comment.reply',
  // Task ids MUST match the `type` the task service puts on its
  // dms.notify.task.*.v1 payloads ("task." + suffix). `task.due` used to
  // be listed here, but nothing ever emits that type — the emitter has
  // always sent task.due_soon — so the toggle wrote preference rows that
  // could never match, and since Decide() defaults to enabled when no row
  // matches, due-soon mail could not be switched off.
  'task.mention',
  'task.assigned',
  'task.due_soon',
  'task.overdue',
  'task.completed',
  'workflow.step_assigned',
  'signature.requested',
  'signature.completed',
  'signature.cancelled',
  'document.shared',
  'document.version_uploaded',
] as const

// `suppressErrorToast` (client-side only; the request is unchanged): My settings reports a failure
// itself, once (PF-18), so the client's generic toast would be a second message for it.

export async function getMatrix(opts?: CallOptions): Promise<PrefCell[]> {
  const { data } = await api.get<{ cells: PrefCell[] }>(
    '/notifications/preferences/matrix',
    opts as Parameters<typeof api.get>[1],
  )
  return data?.cells ?? []
}

export async function putMatrix(cells: PrefCell[], opts?: CallOptions): Promise<void> {
  await api.put('/notifications/preferences/matrix', { cells }, opts as Parameters<typeof api.put>[2])
}

export async function patchCell(cell: PrefCell): Promise<void> {
  await api.patch('/notifications/preferences/cell', cell)
}

export async function listSnoozes(opts?: CallOptions): Promise<Snooze[]> {
  const { data } = await api.get<{ snoozes: Snooze[] }>('/notifications/snoozes', opts as Parameters<typeof api.get>[1])
  return data?.snoozes ?? []
}

export async function createSnooze(input: { event_type: string; duration_minutes: number; reason?: string }): Promise<Snooze> {
  const { data } = await api.post<Snooze>('/notifications/snooze', input)
  return data
}

export async function deleteSnooze(id: string, opts?: CallOptions): Promise<void> {
  await api.delete(`/notifications/snooze/${id}`, opts as Parameters<typeof api.delete>[1])
}

export async function getDND(opts?: CallOptions): Promise<DND | null> {
  const { data } = await api.get<{ dnd: DND | null }>('/notifications/dnd', opts as Parameters<typeof api.get>[1])
  return data?.dnd ?? null
}

export async function putDND(input: { start: string; end: string; timezone: string }, opts?: CallOptions): Promise<DND> {
  const { data } = await api.put<DND>('/notifications/dnd', input, opts as Parameters<typeof api.put>[2])
  return data
}

export async function deleteDND(opts?: CallOptions): Promise<void> {
  await api.delete('/notifications/dnd', opts as Parameters<typeof api.delete>[1])
}
