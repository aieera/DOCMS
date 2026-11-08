// QA finding 1 (the web side of the seam): the template editor sent its
// approver as `assignee: {type, value}`, a field the backend's decoder drops,
// so every saved step had nobody to ask. The payload these tests build through
// the real panel is pinned to the same file the Go test runs through the
// backend's decoder (services/workflow/internal/handler/handler_test.go).
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { ADR0073Step } from '@/api/workflows'
import { server } from '@/test/mocks/server'

import { StepConfigPanel } from '../StepConfigPanel'
import { newStepFrom, presetFor, type StepType } from '../step-presets'

const payload = JSON.parse(
  readFileSync(resolve(__dirname, '../../../../../docs/api/workflow-examples/editor-save-payload.json'), 'utf8'),
) as { name: string; description: string; steps: ADR0073Step[] }

const LEGAL = '486d4442-32cc-4820-b1b4-a9c04f87abd2'
const CEO = '0193f0f6-7a11-7c3e-8a55-3f7f1a2b4c5d'
const DIRECTORY = [
  { id: LEGAL, display_name: 'Lena Legal', email: 'lena@acme.test' },
  { id: CEO, display_name: 'Cy Ceo', email: 'cy@acme.test' },
]

function renderPanel(step: ADR0073Step, onChange = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const r = render(
    <QueryClientProvider client={client}>
      <StepConfigPanel step={step} onChange={onChange} onRemove={vi.fn()} issues={[]} />
    </QueryClientProvider>,
  )
  return { ...r, onChange }
}

/** A step made the way the editor makes one, with its approver picked in the panel. */
async function configure(type: StepType, id: string, name: string, approver: { id: string; search: string }) {
  const step: ADR0073Step = { ...newStepFrom(presetFor(type)), id, name }
  const { onChange, unmount } = renderPanel(step)
  await userEvent.type(screen.getByTestId('assignee-search'), approver.search)
  await userEvent.click(await screen.findByTestId(`assignee-option-${approver.id}`, {}, { timeout: 3000 }))
  unmount()
  return { ...step, ...onChange.mock.lastCall?.[0] } as ADR0073Step
}

beforeEach(() => {
  server.use(
    http.get('*/api/v1/auth/users/directory', ({ request }) => {
      const q = new URL(request.url).searchParams.get('q')?.toLowerCase()
      const users = q ? DIRECTORY.filter((u) => u.display_name.toLowerCase().includes(q)) : DIRECTORY
      return HttpResponse.json({ users })
    }),
  )
})

describe('the template editor on the wire', () => {
  it('saves an approver under the name the backend decodes', async () => {
    const steps = [
      await configure('approval', 'step-legal', 'Legal review', { id: LEGAL, search: 'lena' }),
      await configure('signature', 'step-sign', 'CEO countersign', { id: CEO, search: 'cy' }),
    ]

    const body = JSON.parse(JSON.stringify({ name: payload.name, description: payload.description, steps }))

    expect(body.steps).toEqual(payload.steps)
    expect(body.steps[0]).not.toHaveProperty('assignee')
  })
})

describe('<StepConfigPanel> approver', () => {
  it('asks for a person, not a raw id', () => {
    renderPanel({ ...newStepFrom(presetFor('approval')), id: 's1' })
    expect(screen.getByTestId('assignee-search')).toBeInTheDocument()
    expect(screen.queryByLabelText('editor.fields.assignee_type')).not.toBeInTheDocument()
    expect(screen.queryByText('editor.fields.assignee_value_help')).not.toBeInTheDocument()
  })

  it('shows a stored approver by name', async () => {
    renderPanel({ ...newStepFrom(presetFor('approval')), id: 's1', assignee_id: LEGAL })
    expect(await screen.findByText('Lena Legal')).toBeInTheDocument()
  })

  it('keeps the stored approver named while searching for another', async () => {
    renderPanel({ ...newStepFrom(presetFor('approval')), id: 's1', assignee_id: LEGAL })
    await screen.findByText('Lena Legal')
    await userEvent.type(screen.getByTestId('assignee-search'), 'cy')
    await screen.findByTestId(`assignee-option-${CEO}`, {}, { timeout: 3000 })
    expect(screen.getByTestId(`assignee-chip-${LEGAL}`)).toHaveTextContent('Lena Legal')
  })

  it('has one approver: picking another replaces the first', async () => {
    const { onChange } = renderPanel({ ...newStepFrom(presetFor('approval')), id: 's1', assignee_id: LEGAL })
    await screen.findByText('Lena Legal')
    await userEvent.type(screen.getByTestId('assignee-search'), 'cy')
    await userEvent.click(await screen.findByTestId(`assignee-option-${CEO}`, {}, { timeout: 3000 }))
    expect(onChange).toHaveBeenLastCalledWith({ assignee_id: CEO })
  })

  it('clears the approver when the chip is removed', async () => {
    const { onChange } = renderPanel({ ...newStepFrom(presetFor('approval')), id: 's1', assignee_id: LEGAL })
    await userEvent.click(await screen.findByRole('button', { name: 'Remove Lena Legal' }))
    expect(onChange).toHaveBeenLastCalledWith({ assignee_id: undefined })
  })
})
