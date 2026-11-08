import type { ADR0073Step, WorkflowDefinition } from '@/api/workflows'

// ValidationIssue ties a single error to the step that triggered it.
// stepId is the ADR0073Step.id field; the editor highlights the
// matching chip in the chain list and the field in the config panel.
// code picks the sentence (workflows: editor.issues.<code>), values fill it.
export interface ValidationIssue {
  stepId: string
  code:
    | 'duplicate_id'
    | 'no_approver'
    | 'unsupported_type'
    | 'branches_unsupported'
    | 'no_condition'
    | 'sla_range'
    | 'missing_branch'
  values?: Record<string, string>
}

// validateSteps returns every issue across the whole chain. Pure
// function — no React, no I/O — so the same logic powers the
// template builder's live banner, the "Save" button's disabled
// state, and the admin-side health column for a saved template.
//
// Rules:
//   - step ids must be unique inside a chain
//   - approval / signature need an approver
//   - parallel and notification cannot run yet, and the server refuses
//     them (model.ValidateSteps): the engine has no branch for either
//   - conditional needs a Rego expression, and cannot have branches yet:
//     the editor holds step ids where the engine decodes nested steps
//   - sla_hours, when set, must be 1..720
//   - on_true / on_false branches must reference step ids that
//     actually exist in the chain
export function validateSteps(steps: ADR0073Step[]): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const ids = new Set<string>()
  for (const s of steps) {
    if (ids.has(s.id)) {
      issues.push({ stepId: s.id, code: 'duplicate_id', values: { id: s.id } })
    }
    ids.add(s.id)
    if ((s.type === 'approval' || s.type === 'signature') && !s.assignee_id) {
      issues.push({ stepId: s.id, code: 'no_approver' })
    }
    if (s.type === 'parallel' || s.type === 'notification') {
      issues.push({ stepId: s.id, code: 'unsupported_type' })
    }
    if (s.type === 'conditional' && !s.condition_rego?.trim()) {
      issues.push({ stepId: s.id, code: 'no_condition' })
    }
    if (s.type === 'conditional' && branchRefs(s).length > 0) {
      issues.push({ stepId: s.id, code: 'branches_unsupported' })
    }
    if (s.sla_hours != null && (s.sla_hours < 1 || s.sla_hours > 720)) {
      issues.push({ stepId: s.id, code: 'sla_range' })
    }
  }
  for (const s of steps) {
    if (s.type !== 'conditional') continue
    for (const ref of branchRefs(s)) {
      if (!ids.has(ref)) {
        issues.push({ stepId: s.id, code: 'missing_branch', values: { id: ref } })
      }
    }
  }
  return issues
}

// The step ids a conditional's branches name. A definition written through the API can carry
// nested steps there instead, which the engine runs and these rules leave alone.
function branchRefs(s: ADR0073Step): string[] {
  return [...(s.on_true ?? []), ...(s.on_false ?? [])].filter((ref) => typeof ref === 'string')
}

// canStart: whether the server would start this template. A template saved
// before it validated steps can have a step with nobody to ask; the Submit
// dialog leaves such a template out rather than submit and then fail to
// start it. Reads a stored definition, so only what the wire carries counts.
export function canStart(def: WorkflowDefinition): boolean {
  const steps = (def.steps ?? []) as unknown as ADR0073Step[]
  return steps.length > 0 && validateSteps(steps).length === 0
}

// issuesByStep buckets the flat issue list by stepId so a config
// panel rendering one step can pull out its own issues without
// re-walking the array.
export function issuesByStep(issues: ValidationIssue[]): Record<string, ValidationIssue[]> {
  const out: Record<string, ValidationIssue[]> = {}
  for (const i of issues) {
    if (!out[i.stepId]) out[i.stepId] = []
    out[i.stepId].push(i)
  }
  return out
}
