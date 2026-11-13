//go:build integration
// +build integration

// Hand-back decision 4: an approval run may apply its approval to the
// document only while its own row is still open. The document service closes
// the row, in the same transaction as the version, when new content arrives
// during review (and moves the document back to draft). A run whose approval
// signal landed just before that must not then promote the document: nobody
// approved the new content. SetDocumentLifecycleForRun reads the row after
// taking the document's lock, so the version transaction is either seen or
// waits behind it. Reuses the lifecycle fixture.
package activities

import (
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
)

// seedRunFor writes a workflow_instances row of doc in status.
func (f *lifecycleFixture) seedRunFor(t *testing.T, doc uuid.UUID, status string) uuid.UUID {
	t.Helper()
	def, inst := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	_, err := f.a.Pool.Exec(f.ctx, `
		INSERT INTO workflow_definitions (tenant_id, id, name, definition, created_by)
		VALUES ($1, $2, $3, '{"steps":[]}', $4)`, f.tenant, def, "tpl-"+def.String(), f.user)
	require.NoError(t, err)
	_, err = f.a.Pool.Exec(f.ctx, `
		INSERT INTO workflow_instances (tenant_id, id, definition_id, document_id, status, started_by, temporal_workflow_id)
		VALUES ($1, $2, $3, $4, $5, $6, 'run-1')`, f.tenant, inst, def, doc, status, f.user)
	require.NoError(t, err)
	return inst
}

func TestSetDocumentLifecycleForRun_OpenRunApproves(t *testing.T) {
	f := newLifecycleFixture(t)
	doc := f.seedDoc(t, "in_review")
	inst := f.seedRunFor(t, doc, "running")

	require.NoError(t, f.a.SetDocumentLifecycleForRun(f.ctx, f.tenant.String(), inst.String(), doc.String(), "active"))

	require.Equal(t, "active", f.state(t, doc))
	require.Len(t, f.outbox(t, doc), 1)
}

func TestSetDocumentLifecycleForRun_ClosedRunDoesNotApprove(t *testing.T) {
	f := newLifecycleFixture(t)
	for _, from := range []string{"draft", "in_review"} {
		t.Run(from, func(t *testing.T) {
			doc := f.seedDoc(t, from)
			inst := f.seedRunFor(t, doc, "cancelled")

			err := f.a.SetDocumentLifecycleForRun(f.ctx, f.tenant.String(), inst.String(), doc.String(), "active")

			requireNonRetryable(t, err, ErrTypeRunClosed)
			require.Equal(t, from, f.state(t, doc), "content nobody approved stays unapproved")
			require.Empty(t, f.outbox(t, doc))
		})
	}
}

// Going back to draft never approves anything: a cancelled run still takes its
// document out of review (the initiator's cancel closes the row first).
func TestSetDocumentLifecycleForRun_ClosedRunStillReturnsToDraft(t *testing.T) {
	f := newLifecycleFixture(t)
	doc := f.seedDoc(t, "in_review")
	inst := f.seedRunFor(t, doc, "cancelled")

	require.NoError(t, f.a.SetDocumentLifecycleForRun(f.ctx, f.tenant.String(), inst.String(), doc.String(), "draft"))

	require.Equal(t, "draft", f.state(t, doc))
}

// StartInstance writes the row after the run has started, so a run can reach
// its end before its row exists. No row is not a closed row.
func TestSetDocumentLifecycleForRun_NoRowYetApproves(t *testing.T) {
	f := newLifecycleFixture(t)
	doc := f.seedDoc(t, "in_review")

	require.NoError(t, f.a.SetDocumentLifecycleForRun(f.ctx, f.tenant.String(), uuid.NewString(), doc.String(), "active"))

	require.Equal(t, "active", f.state(t, doc))
}

// The hold and state-machine guards still apply first.
func TestSetDocumentLifecycleForRun_KeepsTheLifecycleGuards(t *testing.T) {
	f := newLifecycleFixture(t)
	held := f.seedDoc(t, "in_review")
	f.bindHold(t, held, "in_review")
	err := f.a.SetDocumentLifecycleForRun(f.ctx, f.tenant.String(), f.seedRunFor(t, held, "running").String(), held.String(), "active")
	requireNonRetryable(t, err, ErrTypeLegalHold)

	archived := f.seedDoc(t, "archived")
	err = f.a.SetDocumentLifecycleForRun(f.ctx, f.tenant.String(), f.seedRunFor(t, archived, "running").String(), archived.String(), "active")
	requireNonRetryable(t, err, ErrTypeInvalidLifecycleTransition)
}
