package service

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/aieera/sedoc/pkg/database"
	"github.com/aieera/sedoc/services/document/internal/model"
)

// A protected export is a copy of the document, so a purge has to reach it. The
// recipient's token otherwise keeps opening the bytes until the container
// expires, past the point the owner was told they were gone.
//
// The guards ran before any of this: a legal hold, a WORM lock or a retention
// window stops the purge, and with it the revoke, in one transaction.

const (
	// irmSealedSweepInterval and irmSealedSweepBatch match the storage blob
	// reaper's cycle: hourly, a bounded number of objects per cycle.
	irmSealedSweepInterval = time.Hour
	irmSealedSweepBatch    = 100
)

// purgeContainersTx revokes the document's containers and wipes their wrapped
// keys inside the purge transaction. It returns the containers whose sealed
// objects must go, for deleteSealedObjects after commit. Wiping the keys is what
// makes the purge final at commit: the object may outlive it, because the delete
// failed or because it sits in the region's WORM bucket (sealed objects share
// the source blob's bucket), where an unversioned delete only writes a marker.
func (s *DocumentService) purgeContainersTx(ctx context.Context, tx pgx.Tx, tenantID, docID, userID uuid.UUID) ([]uuid.UUID, error) {
	containers, err := s.repos.IRM.RevokeDocumentContainers(ctx, tx, tenantID, docID)
	if err != nil {
		return nil, err
	}
	sealed := make([]uuid.UUID, 0, len(containers))
	for _, c := range containers {
		sealed = append(sealed, c.ID)
		if !c.WasLive {
			continue
		}
		if err := s.repos.IRM.InsertEvent(ctx, tx, model.IRMLicenseEvent{
			TenantID: tenantID, ContainerID: c.ID, EventType: "revoked",
			Detail: "document_purged_by:" + userID.String(),
		}); err != nil {
			return nil, err
		}
		evt, err := model.NewOutboxEvent(tenantID, "dms.irm.revoked.v1", "irm_container", c.ID, map[string]any{
			"tenant_id": tenantID.String(), "container_id": c.ID.String(), "document_id": docID.String(),
			"scope": "container", "reason": "document_purged", "revoked_by": userID.String(),
			"revoked_at": time.Now().UTC().Format(time.RFC3339),
		})
		if err != nil {
			return nil, err
		}
		if err := s.repos.Outbox.Insert(ctx, tx, evt); err != nil {
			return nil, err
		}
	}
	return sealed, nil
}

// deleteSealedObjects is the fast path after a purge commits, under the same
// budget as deleteReleasedObjects. Whatever it does not finish stays in the
// queue (irm_containers.sealed_purged_at IS NULL with no document row) for
// RunIRMSealedSweep, so a failed delete is retried rather than forgotten.
func (s *DocumentService) deleteSealedObjects(ctx context.Context, tenantID uuid.UUID, containers []uuid.UUID) {
	start := time.Now()
	for i, id := range containers {
		if time.Since(start) >= purgeObjectDeleteBudget {
			s.log.Info().Int("remaining", len(containers)-i).
				Msg("purge: object cleanup budget spent; remaining sealed objects left queued for the sweep")
			return
		}
		if err := s.deleteSealedObject(ctx, tenantID, id); err != nil {
			s.log.Warn().Err(err).Str("container_id", id.String()).
				Msg("purge: sealed object delete deferred; the container stays queued for the sweep")
		}
	}
}

// deleteSealedObject is one queue entry, in its own tenant transaction: lock the
// row, mark it, delete the object, commit. An S3 error rolls the mark back, so
// the entry stays queued. A commit failure after the delete only repeats a
// delete that is already a no-op.
func (s *DocumentService) deleteSealedObject(ctx context.Context, tenantID, containerID uuid.UUID) error {
	octx, cancel := context.WithTimeout(context.WithoutCancel(ctx), purgeObjectDeleteOpTimeout)
	defer cancel()
	return s.withTenantTx(octx, tenantID, func(tx pgx.Tx) error {
		bucket, key, ok, err := s.repos.IRM.LockPurgedSealed(octx, tx, tenantID, containerID)
		if err != nil || !ok {
			return err
		}
		if err := s.repos.IRM.MarkSealedPurged(octx, tx, tenantID, containerID); err != nil {
			return err
		}
		return s.s3.DeleteObject(octx, bucket, key)
	})
}

// SweepPurgedIRMObjects runs one cycle over every tenant's queue. A tenant whose
// listing fails is logged and skipped, as the storage blob reaper does.
func (s *DocumentService) SweepPurgedIRMObjects(ctx context.Context) {
	if s.s3 == nil {
		return
	}
	tenants, err := database.ListTenantIDs(ctx, s.pool)
	if err != nil {
		s.log.Error().Err(err).Msg("irm sealed sweep: enumerate tenants")
		return
	}
	remaining := irmSealedSweepBatch
	for _, tenantID := range tenants {
		if remaining <= 0 {
			return
		}
		var containers []uuid.UUID
		err := s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
			var lerr error
			containers, lerr = s.repos.IRM.ListPurgedSealed(ctx, tx, tenantID, remaining)
			return lerr
		})
		if err != nil {
			s.log.Warn().Err(err).Str("tenant_id", tenantID.String()).
				Msg("irm sealed sweep: list failed for tenant; skipping it this cycle")
			continue
		}
		remaining -= len(containers)
		s.deleteSealedObjects(ctx, tenantID, containers)
	}
}

// RunIRMSealedSweep runs the sweep until ctx is cancelled. The first cycle runs
// at once, so a deploy reconciles containers of documents purged before it.
func (s *DocumentService) RunIRMSealedSweep(ctx context.Context) {
	t := time.NewTicker(irmSealedSweepInterval)
	defer t.Stop()
	for {
		s.SweepPurgedIRMObjects(ctx)
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}
