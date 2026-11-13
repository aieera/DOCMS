import { describe, expect, it } from 'vitest'

import { buildSyncCommand, API_KEY_PLACEHOLDER, WORKSPACE_PLACEHOLDER } from '../syncCommand'

const base = {
  deviceId: '3f2a9c1e-1111-4222-8333-444455556666',
  workspaceId: 'aaaa1111-2222-4333-8444-555566667777',
  baseUrl: 'https://dms.example.com',
}

describe('buildSyncCommand', () => {
  it('builds a POSIX command for linux with the key in an env var, not a flag', () => {
    expect(buildSyncCommand({ ...base, platform: 'linux' })).toBe(
      [
        `DMS_SYNC_KEY='${API_KEY_PLACEHOLDER}' ./dms-sync \\`,
        `  -base 'https://dms.example.com' \\`,
        `  -workspace 'aaaa1111-2222-4333-8444-555566667777' \\`,
        `  -device-id '3f2a9c1e-1111-4222-8333-444455556666' \\`,
        `  -dir "$HOME/SeDoc"`,
      ].join('\n'),
    )
  })

  it('uses the same POSIX form for macos', () => {
    expect(buildSyncCommand({ ...base, platform: 'macos' })).toBe(
      buildSyncCommand({ ...base, platform: 'linux' }),
    )
  })

  it('builds a PowerShell command for windows', () => {
    expect(buildSyncCommand({ ...base, platform: 'windows' })).toBe(
      [
        `$env:DMS_SYNC_KEY = '${API_KEY_PLACEHOLDER}'`,
        `.\\dms-sync.exe -base 'https://dms.example.com' -workspace 'aaaa1111-2222-4333-8444-555566667777' -device-id '3f2a9c1e-1111-4222-8333-444455556666' -dir "$env:USERPROFILE\\SeDoc"`,
      ].join('\n'),
    )
  })

  it('leaves a placeholder when the device is not pinned to a workspace (the agent requires one)', () => {
    const cmd = buildSyncCommand({ ...base, workspaceId: undefined, platform: 'linux' })
    expect(cmd).toContain(`-workspace '${WORKSPACE_PLACEHOLDER}'`)
    expect(cmd).not.toContain('aaaa1111')
  })

  it('falls back to the POSIX form for an unknown platform', () => {
    expect(buildSyncCommand({ ...base, platform: 'plan9' })).toBe(
      buildSyncCommand({ ...base, platform: 'linux' }),
    )
  })

  it("escapes single quotes so a value can't break out of its quoting", () => {
    const posix = buildSyncCommand({ ...base, baseUrl: "https://x'; rm -rf ~; '", platform: 'linux' })
    expect(posix).toContain(`-base 'https://x'\\''; rm -rf ~; '\\'''`)

    const ps = buildSyncCommand({ ...base, baseUrl: "https://x'; calc; '", platform: 'windows' })
    expect(ps).toContain(`-base 'https://x''; calc; '''`)
  })

  it('never puts a real key anywhere: the key is always the placeholder', () => {
    for (const platform of ['linux', 'macos', 'windows']) {
      expect(buildSyncCommand({ ...base, platform })).toContain(API_KEY_PLACEHOLDER)
    }
  })
})
