package model

import (
	"errors"
	"strings"
	"testing"
)

const someUser = "486d4442-32cc-4820-b1b4-a9c04f87abd2"

func TestValidateSteps(t *testing.T) {
	approval := Step{ID: "a", Name: "Legal", Type: "approval", AssigneeID: someUser}
	cases := []struct {
		name  string
		steps []Step
		want  string // a fragment of the error; empty = valid
	}{
		{name: "approval with an approver", steps: []Step{approval}},
		{name: "signature with an approver", steps: []Step{{Name: "Sign", Type: "signature", AssigneeID: someUser}}},
		{name: "a step with no type runs as an approval", steps: []Step{{Name: "Old", AssigneeID: someUser}}},
		{name: "conditional routing to approvers", steps: []Step{{
			Name: "Gate", Type: "conditional", ConditionRego: "true",
			OnTrue: []Step{approval},
		}}},

		{name: "no steps at all would approve instantly", steps: nil, want: "at least one step"},
		{name: "approval with no approver", steps: []Step{{Name: "Legal", Type: "approval"}}, want: `"Legal" has no approver`},
		{name: "signature with no signer", steps: []Step{{Name: "Sign", Type: "signature"}}, want: `"Sign" has no approver`},
		{name: "an approver that is not a user id", steps: []Step{{Name: "Legal", Type: "approval", AssigneeID: "bob"}}, want: `"Legal" has no approver`},
		{name: "a group is not an approver the engine can assign", steps: []Step{{Name: "Legal", Type: "approval", AssigneeGroup: "legal-team"}}, want: `"Legal" has no approver`},
		{name: "the id names the step when it has no name", steps: []Step{{ID: "step-1", Type: "approval"}}, want: `"step-1" has no approver`},
		{name: "conditional with no condition", steps: []Step{{Name: "Gate", Type: "conditional"}}, want: `"Gate" has no condition`},
		{name: "a branch step with no approver", steps: []Step{{
			Name: "Gate", Type: "conditional", ConditionRego: "true",
			OnFalse: []Step{{Name: "VP", Type: "approval"}},
		}}, want: `"VP" has no approver`},
		{name: "parallel never runs in ApprovalWorkflow", steps: []Step{{
			Name: "Both", Type: "parallel", Mode: "require_all", Approvers: []string{someUser, someUser},
		}}, want: `"Both" cannot run`},
		{name: "notification would block on nobody", steps: []Step{{Name: "Tell", Type: "notification"}}, want: `"Tell" cannot run`},
		{name: "an unknown type", steps: []Step{{Name: "Odd", Type: "odd"}}, want: `"Odd" cannot run`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := ValidateSteps(tc.steps)
			if tc.want == "" {
				if err != nil {
					t.Fatalf("want valid, got %v", err)
				}
				return
			}
			if err == nil {
				t.Fatalf("want an error containing %q, got none", tc.want)
			}
			var invalid *InvalidDefinitionError
			if !errors.As(err, &invalid) {
				t.Fatalf("want *InvalidDefinitionError, got %T", err)
			}
			if !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("want %q in %q", tc.want, err.Error())
			}
		})
	}
}

func TestValidateSteps_ReportsEveryBadStep(t *testing.T) {
	err := ValidateSteps([]Step{
		{Name: "One", Type: "approval"},
		{Name: "Two", Type: "approval", AssigneeID: someUser},
		{Name: "Three", Type: "signature"},
	})
	if err == nil {
		t.Fatal("want an error")
	}
	for _, name := range []string{`"One"`, `"Three"`} {
		if !strings.Contains(err.Error(), name) {
			t.Errorf("want %s named in %q", name, err.Error())
		}
	}
	if strings.Contains(err.Error(), `"Two"`) {
		t.Errorf("a valid step must not be named: %q", err.Error())
	}
}
