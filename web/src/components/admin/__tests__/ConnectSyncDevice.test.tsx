import type { ReactNode } from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

import type { SyncDevice } from '@/api/sync'

const copyText = vi.fn<(text: string) => Promise<void>>()
vi.mock('@/lib/clipboard', () => ({ copyText: (t: string) => copyText(t) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@tanstack/react-router', async (importOriginal) => {
  return {
    ...(await importOriginal<typeof import('@tanstack/react-router')>()),
    Link: ({ children, to, ...r }: { children: ReactNode; to?: string } & Record<string, unknown>) => (
      <a href={to} {...r}>
        {children}
      </a>
    ),
  }
})

import { ConnectSyncDevice } from '../ConnectSyncDevice'

const device: SyncDevice = {
  id: '3f2a9c1e-1111-4222-8333-444455556666',
  name: 'ops-laptop-01',
  platform: 'linux',
  workspace_id: 'aaaa1111-2222-4333-8444-555566667777',
  cursor: '',
  created_at: '2026-11-08T00:00:00Z',
  revoked: false,
  selective_folders: [],
}

beforeEach(() => {
  copyText.mockReset()
  copyText.mockResolvedValue(undefined)
})

describe('ConnectSyncDevice', () => {
  it('shows the device id and a ready-to-run command for it', () => {
    render(<ConnectSyncDevice device={device} />)

    expect(screen.getByText(/Connect ops-laptop-01/)).toBeInTheDocument()
    expect(screen.getByText(device.id)).toBeInTheDocument()
    const cmd = screen.getByTestId('sync-command')
    expect(cmd).toHaveTextContent(`-device-id '${device.id}'`)
    expect(cmd).toHaveTextContent(`-workspace '${device.workspace_id}'`)
    expect(cmd).toHaveTextContent('DMS_SYNC_KEY=')
  })

  it('keeps the command LTR even in an RTL page', () => {
    render(<ConnectSyncDevice device={device} />)
    expect(screen.getByTestId('sync-command')).toHaveAttribute('dir', 'ltr')
  })

  it('uses the PowerShell form for a windows device', () => {
    render(<ConnectSyncDevice device={{ ...device, platform: 'windows' }} />)
    expect(screen.getByTestId('sync-command')).toHaveTextContent('$env:DMS_SYNC_KEY')
    expect(screen.getByTestId('sync-command')).toHaveTextContent('dms-sync.exe')
  })

  it('asks for the workspace id only when the device is not pinned', () => {
    const { rerender } = render(<ConnectSyncDevice device={device} />)
    expect(screen.queryByText(/ID of the workspace to mirror/)).not.toBeInTheDocument()

    rerender(<ConnectSyncDevice device={{ ...device, workspace_id: undefined }} />)
    expect(screen.getByText(/ID of the workspace to mirror/)).toBeInTheDocument()
    expect(screen.getByTestId('sync-command')).toHaveTextContent("-workspace '<WORKSPACE_ID>'")
  })

  it('copies the device id and the command', async () => {
    render(<ConnectSyncDevice device={device} />)

    fireEvent.click(screen.getByRole('button', { name: 'Copy device ID' }))
    await waitFor(() => expect(copyText).toHaveBeenCalledWith(device.id))

    fireEvent.click(screen.getByRole('button', { name: 'Copy command' }))
    await waitFor(() => expect(copyText).toHaveBeenCalledTimes(2))
    expect(copyText.mock.calls[1][0]).toContain(`-device-id '${device.id}'`)
  })

  it('points the admin at the API keys page and names the required scopes', () => {
    render(<ConnectSyncDevice device={device} />)
    expect(screen.getByRole('link', { name: 'API keys' })).toHaveAttribute('href', '/admin/api-keys')
    expect(screen.getByText(/documents:read, documents:write and upload/)).toBeInTheDocument()
  })
})
