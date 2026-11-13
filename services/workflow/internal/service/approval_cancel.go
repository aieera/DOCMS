package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/nats-io/nats.go"
	"github.com/rs/zerolog"
	"go.temporal.io/api/serviceerror"

	"github.com/aieera/sedoc/pkg/auth"
	"github.com/aieera/sedoc/pkg/events"
)

// SubjectApprovalCancelled is what the document service emits, from the
// version's own transaction, when new content arrives while an approval run is
// deciding the document (hand-back decision 4). By then the document service
// has closed the run's row and its open tasks and moved the document back to
// draft; this service ends the Temporal run.
const SubjectApprovalCancelled = "dms.document.approval_cancelled.v1"

// newContentActor is recorded as cancelled_by when this path closes a row the
// document service left open: no user cancelled it. The deterministic system
// id the services record system transitions under.
const newContentActor = "00000000-0000-0000-0000-000000000001"

// EndRunForNewContent is the cancel path for a run whose document took new
// content during review: CancelInstance's two writes without its caller gate
// (no user asked; the document service decided). The row is marked cancelled
// unless it is closed already, which it normally is, and the Temporal run is
// cancelled, so its timers stop and it cannot escalate to a new approver. A
// run Temporal no longer has is already over. Any other Temporal error is
// returned, for a redelivery. ErrNotFound when this service has no such row.
func (s *Service) EndRunForNewContent(ctx context.Context, tenantID, instanceID string) error {
	if _, err := uuid.Parse(instanceID); err != nil {
		return ErrNotFound
	}
	inst, err := s.repo.GetInstance(ctx, tenantID, instanceID)
	if err != nil {
		return err
	}
	if inst == nil {
		return ErrNotFound
	}
	if err := s.repo.MarkInstanceCancelled(ctx, tenantID, instanceID, newContentActor); err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return fmt.Errorf("mark cancelled: %w", err)
	}
	if inst.TemporalRunID == "" {
		return nil
	}
	err = s.temporal.CancelWorkflow(ctx, "wf-"+inst.ID, inst.TemporalRunID)
	var gone *serviceerror.NotFound
	if err == nil || errors.As(err, &gone) {
		return nil
	}
	return fmt.Errorf("cancel temporal run: %w", err)
}

// runEnder is what the consumer needs of Service.
type runEnder interface {
	EndRunForNewContent(ctx context.Context, tenantID, instanceID string) error
}

// ApprovalCancelConsumer ends the runs SubjectApprovalCancelled names. Durable
// push consumer on DOC_EVENTS with manual ack, like the signature service's
// seal consumer.
type ApprovalCancelConsumer struct {
	js    nats.JetStreamContext
	ender runEnder
	log   zerolog.Logger
	base  context.Context
}

// NewApprovalCancelConsumer builds the consumer over svc.
func NewApprovalCancelConsumer(js nats.JetStreamContext, svc *Service, log zerolog.Logger) *ApprovalCancelConsumer {
	return &ApprovalCancelConsumer{js: js, ender: svc, log: log}
}

const (
	approvalCancelDurable = "workflow-approval-cancelled"
	// approvalCancelAttempts bounds redelivery: about two hours at the cap.
	approvalCancelAttempts = 40
	approvalCancelBackoff  = 15 * time.Second
	approvalCancelMaxDelay = 5 * time.Minute
)

// Start binds the durable subscription.
func (c *ApprovalCancelConsumer) Start(ctx context.Context) error {
	c.base = ctx
	_, err := c.js.Subscribe(SubjectApprovalCancelled, c.handle,
		nats.Durable(approvalCancelDurable),
		nats.ManualAck(),
		nats.AckWait(time.Minute),
	)
	return err
}

type ackAction int

const (
	ackDone ackAction = iota
	ackRetry
)

func (c *ApprovalCancelConsumer) handle(msg *nats.Msg) {
	ctx, cancel := context.WithTimeout(c.base, 30*time.Second)
	defer cancel()
	if c.process(ctx, msg.Data) == ackDone {
		_ = msg.Ack()
		return
	}
	attempt := 1
	if md, err := msg.Metadata(); err == nil && md != nil {
		attempt = int(md.NumDelivered)
	}
	if attempt >= approvalCancelAttempts {
		c.log.Error().Int("attempts", attempt).
			Msg("approval cancel: giving up; the run's row is closed, its Temporal run is left to end on its own")
		_ = msg.Term()
		return
	}
	delay := time.Duration(attempt) * approvalCancelBackoff
	if delay > approvalCancelMaxDelay {
		delay = approvalCancelMaxDelay
	}
	_ = msg.NakWithDelay(delay)
}

// process ends the run one message names, under the tenant of its envelope,
// and says whether the message is done with or worth a redelivery. A message
// that cannot be read, or names a run this service has no row for, never will
// be: it is done with.
func (c *ApprovalCancelConsumer) process(ctx context.Context, raw []byte) ackAction {
	var env events.CloudEvent
	if err := json.Unmarshal(raw, &env); err != nil {
		c.log.Warn().Err(err).Msg("approval cancel: bad envelope; dropped")
		return ackDone
	}
	tenant, err := uuid.Parse(env.TenantID)
	if err != nil || tenant == uuid.Nil {
		c.log.Warn().Str("tenant", env.TenantID).Msg("approval cancel: no tenant on the envelope; dropped")
		return ackDone
	}
	var data struct {
		DocumentID string `json:"document_id"`
		InstanceID string `json:"instance_id"`
	}
	if err := json.Unmarshal(env.Data, &data); err != nil || data.InstanceID == "" {
		c.log.Warn().Msg("approval cancel: no run named; dropped")
		return ackDone
	}
	ctx = auth.SetTenantID(ctx, tenant)
	err = c.ender.EndRunForNewContent(ctx, tenant.String(), data.InstanceID)
	switch {
	case err == nil:
		c.log.Info().Str("instance", data.InstanceID).Str("document", data.DocumentID).
			Msg("approval run ended: new content arrived during review")
		return ackDone
	case errors.Is(err, ErrNotFound):
		c.log.Warn().Str("instance", data.InstanceID).Msg("approval cancel: no such run; dropped")
		return ackDone
	default:
		c.log.Warn().Err(err).Str("instance", data.InstanceID).Msg("approval cancel: will retry")
		return ackRetry
	}
}
