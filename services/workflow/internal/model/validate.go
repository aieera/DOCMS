package model

import (
	"fmt"
	"strings"

	"github.com/google/uuid"
)

// InvalidDefinitionError says why a template could not run. Its message is
// shown to the person saving or starting the template.
type InvalidDefinitionError struct{ Problems []string }

func (e *InvalidDefinitionError) Error() string { return strings.Join(e.Problems, "; ") }

// ValidateSteps rejects a template ApprovalWorkflow could not run to an
// outcome, at save and again at start (for rows saved before this check).
// A step with no approver used to be stored silently: CreateTask failed on
// the empty assignee, nobody was asked, and the document sat In review until
// the SLA rejected it. So the rules follow what the engine does, not what the
// ADR 0064 schema describes:
//
//   - approval, review and signature (and a step with no type, which the
//     engine treats the same way) wait for one user: assignee_id, a user id.
//     assignee_group is stored but the engine never assigns from it.
//   - conditional needs its expression; its branch steps are checked too.
//   - parallel and notification have no branch in ApprovalWorkflow, so they
//     would wait for nobody. They are refused until the engine runs them.
func ValidateSteps(steps []Step) error {
	var problems []string
	if len(steps) == 0 {
		// The loop would finish at once and approve the document.
		problems = append(problems, "a workflow needs at least one step")
	}
	collectStepProblems(steps, &problems)
	if len(problems) > 0 {
		return &InvalidDefinitionError{Problems: problems}
	}
	return nil
}

func collectStepProblems(steps []Step, problems *[]string) {
	for i := range steps {
		s := &steps[i]
		label := s.Name
		if label == "" {
			label = s.ID
		}
		switch s.Type {
		case "", "approval", "review", "signature":
			if _, err := uuid.Parse(s.AssigneeID); err != nil {
				*problems = append(*problems, fmt.Sprintf("step %q has no approver", label))
			}
		case "condition", "conditional":
			if s.Condition == "" && s.ConditionRego == "" {
				*problems = append(*problems, fmt.Sprintf("step %q has no condition", label))
			}
			collectStepProblems(s.OnTrue, problems)
			collectStepProblems(s.OnFalse, problems)
		default:
			*problems = append(*problems, fmt.Sprintf("step %q cannot run: %s steps are not supported yet", label, s.Type))
		}
	}
}
