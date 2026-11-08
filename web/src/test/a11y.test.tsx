import { describe, it } from 'vitest'
import { render } from '@testing-library/react'

import { PageHeader } from '@/components/shared/PageHeader'
import { Button } from '@/components/ui/shadcn/button'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

// axe-core finds WCAG 2.2 AA violations in a rendered DOM subtree (helper:
// src/test/axe.ts, shared with every component test). We run it against the
// handful of components we can render without a router / router-context. The
// tanstack-router file routes need a RouterProvider wrapper which is out of
// scope for a smoke test; adding that here would drag the whole app boot into
// the a11y pass.

describe('a11y — axe smoke', () => {
  it('PageHeader has no violations', async () => {
    const { container } = render(
      <PageHeader title="Users" description="Manage team members" />,
    )
    await expectNoAxeViolations(container)
  })

  it('Button has no violations', async () => {
    const { container } = render(<Button>Save</Button>)
    await expectNoAxeViolations(container)
  })

  it('Disabled Button has no violations', async () => {
    // Disabled state is its own rule family (color-contrast, focusable,
    // etc.) — pin it separately.
    const { container } = render(<Button disabled>Save</Button>)
    await expectNoAxeViolations(container)
  })

  // The shared helper runs every component in light, dark and RTL.
  // jsdom loads no stylesheet and cannot compute colour contrast, so the
  // dark run checks structure and ARIA under the dark wrapper only; contrast
  // is covered by styles/__tests__/theme-contrast.test.ts and Playwright
  // journey 70 (e2e/70-a11y.spec.ts).
  it.each(AXE_MODES)('Button has no violations in %s', async (mode) => {
    const { container } = render(inMode(<Button>Save</Button>, mode))
    await expectNoAxeViolations(container)
  })
})
