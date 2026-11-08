import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }))
// The browser editor cannot be reached, so the desktop-app fallback shows.
vi.mock('@/api/coauth', () => ({
  startCoauthSession: vi.fn(async () => ({
    provider: 'collabora',
    mode: 'edit',
    iframe_url: 'https://office.example.com/browser/cool.html?WOPISrc=x',
    editor_health_url: 'https://office.example.com/hosting/discovery',
  })),
  probeEditorReachable: vi.fn(async () => false),
}))
vi.mock('@/lib/download', () => ({ saveVersionFile: vi.fn() }))

import { CoauthorEditor } from '@/components/viewer/CoauthorEditor'
import { saveVersionFile } from '@/lib/download'

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

async function openFallback() {
  const user = userEvent.setup()
  const view = render(<CoauthorEditor documentId="d1" versionId="v1" mimeType={DOCX} fileName="Report.docx" canEdit />)
  await user.click(screen.getByTestId('edit-in-browser'))
  await screen.findByTestId('coauth-fallback')
  return { user, ...view }
}

// The route /documents/{id}/versions/{vid}/download answers { url } JSON, not the file (DEF-12): a
// link to it saved a JSON file named like the document.
describe('CoauthorEditor desktop-app fallback', () => {
  beforeEach(() => {
    vi.mocked(saveVersionFile).mockReset()
    vi.mocked(saveVersionFile).mockResolvedValue(undefined)
  })

  it('downloads the version through saveVersionFile, named by the file', async () => {
    const { user } = await openFallback()
    await user.click(screen.getByRole('button', { name: /Open in desktop app/ }))
    expect(saveVersionFile).toHaveBeenCalledTimes(1)
    expect(saveVersionFile).toHaveBeenCalledWith('d1', 'v1', 'Report.docx')
  })

  it('has no link at all: nothing points at the download alias', async () => {
    const { container } = await openFallback()
    expect(screen.getByTestId('coauth-fallback').querySelectorAll('a')).toHaveLength(0)
    expect(container.querySelectorAll('a[href*="/download"]')).toHaveLength(0)
  })
})
