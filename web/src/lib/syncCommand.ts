// The copy-paste command for connecting a registered sync device: it runs the
// headless `dms-sync` agent against this server. The API key is never filled
// in (this page does not have it) and travels in an environment variable, not
// a flag, so it stays out of the process list.

export const API_KEY_PLACEHOLDER = '<YOUR_API_KEY>'
export const WORKSPACE_PLACEHOLDER = '<WORKSPACE_ID>'

export interface SyncCommandInput {
  deviceId: string
  /** linux | macos | windows; anything else gets the POSIX form. */
  platform: string
  /** The workspace the device is pinned to. The agent requires one. */
  workspaceId?: string
  /** Server address the agent talks to, e.g. window.location.origin. */
  baseUrl: string
}

const posixQuote = (v: string) => `'${v.replace(/'/g, `'\\''`)}'`
const psQuote = (v: string) => `'${v.replace(/'/g, "''")}'`

export function buildSyncCommand({ deviceId, platform, workspaceId, baseUrl }: SyncCommandInput): string {
  const workspace = workspaceId || WORKSPACE_PLACEHOLDER

  if (platform === 'windows') {
    return [
      `$env:DMS_SYNC_KEY = ${psQuote(API_KEY_PLACEHOLDER)}`,
      `.\\dms-sync.exe -base ${psQuote(baseUrl)} -workspace ${psQuote(workspace)} -device-id ${psQuote(deviceId)} -dir "$env:USERPROFILE\\SeDoc"`,
    ].join('\n')
  }

  return [
    `DMS_SYNC_KEY=${posixQuote(API_KEY_PLACEHOLDER)} ./dms-sync \\`,
    `  -base ${posixQuote(baseUrl)} \\`,
    `  -workspace ${posixQuote(workspace)} \\`,
    `  -device-id ${posixQuote(deviceId)} \\`,
    `  -dir "$HOME/SeDoc"`,
  ].join('\n')
}
