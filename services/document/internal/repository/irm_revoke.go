package repository

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/aieera/sedoc/services/document/internal/model"
)

// Why a document's protected exports were cut off, as dms.irm.revoked.v1 and
// the revoked licence event record it.
const (
	IRMRevokedByPurge    = "document_purged"
	IRMRevokedByDisposal = "document_disposed"
)

// RevokeDocumentIRMTx cuts off every protected export (IRM container) of a
// document inside the caller's transaction, which must hold the document's row
// lock and must already have passed the hold, record and WORM gates. It
// revokes the containers and wipes their wrapped keys, so the copies stop
// opening at commit; for each container this revoked it records a 'revoked'
// licence event ("<reason>_by:<actor>") and a dms.irm.revoked.v1 outbox row.
// It returns every container of the document, revoked now or before.
//
// A purge (the document row goes) and a disposal (the document is destroyed
// as a record, its row kept as `disposed`) both come here, from the document
// service and from the records disposition.
func RevokeDocumentIRMTx(ctx context.Context, tx pgx.Tx, tenantID, docID, actor uuid.UUID, reason string) ([]uuid.UUID, error) {
	irm := &irmRepo{}
	containers, err := irm.RevokeDocumentContainers(ctx, tx, tenantID, docID)
	if err != nil {
		return nil, err
	}
	all := make([]uuid.UUID, 0, len(containers))
	outbox := &outboxRepo{}
	for _, c := range containers {
		all = append(all, c.ID)
		if !c.WasLive {
			continue
		}
		if err := irm.InsertEvent(ctx, tx, model.IRMLicenseEvent{
			TenantID: tenantID, ContainerID: c.ID, EventType: "revoked",
			Detail: reason + "_by:" + actor.String(),
		}); err != nil {
			return nil, err
		}
		evt, err := model.NewOutboxEvent(tenantID, "dms.irm.revoked.v1", "irm_container", c.ID, map[string]any{
			"tenant_id": tenantID.String(), "container_id": c.ID.String(), "document_id": docID.String(),
			"scope": "container", "reason": reason, "revoked_by": actor.String(),
			"revoked_at": time.Now().UTC().Format(time.RFC3339),
		})
		if err != nil {
			return nil, err
		}
		if err := outbox.Insert(ctx, tx, evt); err != nil {
			return nil, err
		}
	}
	return all, nil
}
