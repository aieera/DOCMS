// ADR 0067 — annotation toolbar journey.
//
// Coverage:
//   1. Image documents render the image annotation layer with a
//      toolbar (rect, ellipse, arrow, comment) + visibility toggle.
//   2. Visibility toggle hides the SVG overlay.
//   3. Video documents render the video pin layer with a single
//      "Pin" tool + visibility toggle.
//
// Real canvas drawing (mouse-drag to draw a rect, click-to-pin a
// timestamp) needs a real browser canvas and lands in the
// integration suite. This spec pins the structural surface.

import { test, expect, type Page } from '@playwright/test'

import { mockViewerHotPath } from './support/viewerMocks'

// The viewer's canvas: the picture or video, with its annotation toolbar and overlay, is the
// "Document content" region.
const canvas = (page: Page) => page.getByRole('region', { name: 'Document content' })

const TENANT = 't-1'
const USER   = 'u-1'

test.describe('Journey 49 — annotation layers', () => {
  test.beforeEach(async ({ page }) => {
    // The viewer's hot path, first: the catch-all abort (later routes win), the watermark status and
    // the signed URL of the file (404: no journey here needs a drawn page).
    await mockViewerHotPath(page)
    await page.route('**/api/v1/auth/me', (route) =>
      route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          id: USER, email: 'me@example.com', display_name: 'Me',
          role: 'owner', tenant_id: TENANT, tenant_slug: 'demo',
        }),
      }),
    )
    await page.route('**/api/v1/documents/*/versions/*/annotations', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ annotations: [] }) }),
    )
  })

  test('image viewer shows toolbar + overlay', async ({ page }) => {
    await page.route('**/api/v1/documents/img-1', (route) =>
      route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          id: 'img-1', title: 'photo.jpg',
          workspace_id: 'w-1', folder_id: 'f-1',
          mime_type: 'image/jpeg', current_version_id: 'v-1',
          lifecycle_state: 'draft',
        }),
      }),
    )
    await page.goto('/workspaces/w-1/documents/img-1')

    await expect(canvas(page).getByTestId('annotation-toolbar')).toBeVisible()
    await expect(canvas(page).getByTestId('tool-image-rect')).toBeVisible()
    await expect(canvas(page).getByTestId('tool-image-ellipse')).toBeVisible()
    await expect(canvas(page).getByTestId('tool-image-arrow')).toBeVisible()
    await expect(canvas(page).getByTestId('tool-image-note')).toBeVisible()
    await expect(canvas(page).getByTestId('annotation-visibility-toggle')).toBeVisible()
    // Overlay layer is rendered.
    await expect(canvas(page).getByTestId('image-annotation-overlay')).toBeAttached()
  })

  test('visibility toggle hides the image overlay', async ({ page }) => {
    await page.route('**/api/v1/documents/img-1', (route) =>
      route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          id: 'img-1', title: 'photo.jpg',
          workspace_id: 'w-1', folder_id: 'f-1',
          mime_type: 'image/jpeg', current_version_id: 'v-1',
          lifecycle_state: 'draft',
        }),
      }),
    )
    await page.goto('/workspaces/w-1/documents/img-1')

    await expect(canvas(page).getByTestId('image-annotation-overlay')).toBeAttached()
    await canvas(page).getByTestId('annotation-visibility-toggle').click()
    await expect(canvas(page).getByTestId('image-annotation-overlay')).not.toBeAttached()
  })

  test('video viewer shows pin tool + element', async ({ page }) => {
    await page.route('**/api/v1/documents/vid-1', (route) =>
      route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          id: 'vid-1', title: 'clip.mp4',
          workspace_id: 'w-1', folder_id: 'f-1',
          mime_type: 'video/mp4', current_version_id: 'v-1',
          lifecycle_state: 'draft',
        }),
      }),
    )
    // The video streams from the version's signed URL (SP4 final review A-I4): the player mounts
    // once /storage/downloads has answered `{ url }`, and the <video> loads that URL as it plays
    // (here the decrypt-stream route, answering stand-in bytes; nothing has to decode).
    await page.route('**/api/v1/storage/downloads/vid-1/v-1', (route) =>
      route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ url: '/api/v1/documents/vid-1/versions/v-1/decrypt-stream', expires_at: new Date(Date.now() + 600_000).toISOString() }),
      }),
    )
    await page.route('**/api/v1/documents/vid-1/versions/v-1/decrypt-stream', (route) =>
      route.fulfill({ status: 200, contentType: 'video/mp4', body: Buffer.from('fake-mp4-bytes') }),
    )
    await page.goto('/workspaces/w-1/documents/vid-1')

    await expect(canvas(page).getByTestId('tool-video-pin')).toBeVisible()
    await expect(canvas(page).getByTestId('video-element')).toBeVisible()
  })
})
