package service

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/pkg/auth"
)

type fakeRunEnder struct {
	calls []string
	err   error
	ctxOK bool
}

func (f *fakeRunEnder) EndRunForNewContent(ctx context.Context, tenantID, instanceID string) error {
	f.calls = append(f.calls, tenantID+"/"+instanceID)
	// NATS consumers re-establish the tenant from the envelope.
	if tid, err := auth.GetTenantID(ctx); err == nil && tid.String() == tenantID {
		f.ctxOK = true
	}
	return f.err
}

func envelope(t *testing.T, tenant string, data map[string]any) []byte {
	t.Helper()
	raw, err := json.Marshal(data)
	require.NoError(t, err)
	env, err := json.Marshal(map[string]any{
		"specversion": "1.0", "type": SubjectApprovalCancelled, "tenantid": tenant, "data": json.RawMessage(raw),
	})
	require.NoError(t, err)
	return env
}

const (
	tenantA = "0193a5f2-1111-7000-8000-000000000001"
	runA    = "0193a5f2-2222-7000-8000-000000000002"
)

func TestApprovalCancelConsumer_EndsTheNamedRun(t *testing.T) {
	ender := &fakeRunEnder{}
	c := &ApprovalCancelConsumer{ender: ender}

	got := c.process(context.Background(), envelope(t, tenantA, map[string]any{
		"document_id": "d", "instance_id": runA, "reason": "new_version",
	}))

	require.Equal(t, ackDone, got)
	require.Equal(t, []string{tenantA + "/" + runA}, ender.calls)
	require.True(t, ender.ctxOK, "the tenant comes from the envelope")
}

func TestApprovalCancelConsumer_RetriesWhatCanSucceedLater(t *testing.T) {
	c := &ApprovalCancelConsumer{ender: &fakeRunEnder{err: errors.New("temporal unavailable")}}
	require.Equal(t, ackRetry, c.process(context.Background(), envelope(t, tenantA, map[string]any{"instance_id": runA})))
}

func TestApprovalCancelConsumer_DropsWhatNeverCan(t *testing.T) {
	for name, msg := range map[string][]byte{
		"not json":     []byte("{"),
		"no tenant":    envelope(t, "", map[string]any{"instance_id": runA}),
		"bad tenant":   envelope(t, "acme", map[string]any{"instance_id": runA}),
		"no run named": envelope(t, tenantA, map[string]any{"document_id": "d"}),
	} {
		t.Run(name, func(t *testing.T) {
			ender := &fakeRunEnder{}
			c := &ApprovalCancelConsumer{ender: ender}
			require.Equal(t, ackDone, c.process(context.Background(), msg))
			require.Empty(t, ender.calls)
		})
	}
	ender := &fakeRunEnder{err: ErrNotFound}
	c := &ApprovalCancelConsumer{ender: ender}
	require.Equal(t, ackDone, c.process(context.Background(), envelope(t, tenantA, map[string]any{"instance_id": runA})),
		"a run this service has no row for is nothing to end")
}
