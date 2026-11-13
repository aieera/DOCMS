package handler

import (
	"context"
	"testing"

	"google.golang.org/grpc/metadata"

	"github.com/aieera/sedoc/pkg/middleware"
)

// The signed-copy marker lifts the tenant's size limit and, for a PDF, its
// type lists. Only the internal call's own incoming metadata carries it: no
// gateway fronts this gRPC service, the document service's storage proxy
// builds its metadata from scratch (TestStorageProxy_ClientCannotClaimTheSigningOrigin)
// and the gateway wrappers drop a client's Grpc-Metadata-X-Upload-Origin
// (TestGatewayWrappers_DropClientVersionOrigin).
func TestSignedCopyFromMetadata(t *testing.T) {
	in := func(kv ...string) context.Context {
		return metadata.NewIncomingContext(context.Background(), metadata.Pairs(kv...))
	}
	if !signedCopyFromMetadata(in(middleware.UploadOriginMetadataKey, middleware.UploadOriginSignature)) {
		t.Fatal("the signing pipeline's marker was not read")
	}
	for name, ctx := range map[string]context.Context{
		"no metadata":    context.Background(),
		"no marker":      in("x-tenant-id", "t"),
		"another origin": in(middleware.UploadOriginMetadataKey, "connector"),
		"letter case":    in(middleware.UploadOriginMetadataKey, "Signature"),
		// Outgoing metadata is what this service would send, not what it got.
		"outgoing only": metadata.NewOutgoingContext(context.Background(),
			metadata.Pairs(middleware.UploadOriginMetadataKey, middleware.UploadOriginSignature)),
	} {
		if signedCopyFromMetadata(ctx) {
			t.Errorf("%s: read as a signed copy", name)
		}
	}
}
