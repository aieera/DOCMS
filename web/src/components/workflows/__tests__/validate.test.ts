import { describe, expect, it } from 'vitest'

import type { ADR0073Step, WorkflowDefinition } from '@/api/workflows'

import { STEP_PRESETS } from '../step-presets'
import { canStart, validateSteps } from '../validate'

const USER = '486d4442-32cc-4820-b1b4-a9c04f87abd2'

const codes = (steps: ADR0073Step[]) => validateSteps(steps).map((i) => i.code)

describe('validateSteps', () => {
  it('passes an approval and a signature with their approvers', () => {
    expect(
      codes([
        { id: 'a', type: 'approval', assignee_id: USER },
        { id: 'b', type: 'signature', assignee_id: USER },
      ]),
    ).toEqual([])
  })

  it('needs an approver on an approval and a signature', () => {
    expect(codes([{ id: 'a', type: 'approval' }])).toEqual(['no_approver'])
    expect(codes([{ id: 'b', type: 'signature' }])).toEqual(['no_approver'])
  })

  it('refuses the steps the server cannot run yet, as it does (model.ValidateSteps)', () => {
    expect(codes([{ id: 'a', type: 'notification' }])).toEqual(['unsupported_type'])
    expect(codes([{ id: 'b', type: 'parallel', mode: 'require_all', approvers: [USER, USER] }])).toEqual(['unsupported_type'])
  })

  it('refuses conditional branches, which the server cannot decode yet', () => {
    expect(
      codes([
        { id: 'a', type: 'conditional', condition_rego: 'true', on_true: ['b'] },
        { id: 'b', type: 'approval', assignee_id: USER },
      ]),
    ).toEqual(['branches_unsupported'])
  })
})

describe('the Add step menu', () => {
  it('offers only what can run', () => {
    expect(STEP_PRESETS.filter((p) => p.runnable).map((p) => p.type)).toEqual(['approval', 'signature', 'conditional'])
  })
})

describe('canStart', () => {
  const def = (steps: unknown[]) => ({ steps }) as unknown as WorkflowDefinition

  it('is true for a template every step of which can run', () => {
    expect(canStart(def([{ id: 'a', type: 'approval', assignee_id: USER }]))).toBe(true)
  })

  // Written through the API before the editor existed: nested steps, which the engine runs.
  it('is true for a conditional with nested branch steps', () => {
    expect(
      canStart(
        def([
          {
            id: 'gate', type: 'conditional', condition_rego: 'true',
            on_true: [{ id: 'vp', type: 'approval', assignee_id: USER }],
          },
        ]),
      ),
    ).toBe(true)
  })

  it('is false for a template the server would refuse to start', () => {
    expect(canStart(def([]))).toBe(false)
    expect(canStart(def([{ id: 'a', type: 'approval' }]))).toBe(false)
  })
})
