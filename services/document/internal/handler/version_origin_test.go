package handler

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"google.golang.org/grpc/metadata"

	"github.com/aieera/sedoc/pkg/middleware"
)

func TestSignedFromVersion(t *testing.T) {
	source := uuid.New()
	incoming := func(kv ...string) context.Context {
		return metadata.NewIncomingContext(context.Background(), metadata.Pairs(kv...))
	}
	const origin, from = middleware.VersionOriginMetadataKey, middleware.VersionSignedFromMetadataKey
	cases := []struct {
		name string
		ctx  context.Context
		want *uuid.UUID
	}{
		{"a call with no metadata", context.Background(), nil},
		{"an ordinary upload", incoming("x-user-id", "u"), nil},
		{"another origin naming a source", incoming(origin, "upload", from, source.String()), nil},
		{"the signing pipeline naming no source", incoming(origin, middleware.VersionOriginSignature), nil},
		{"the signing pipeline naming a bad source", incoming(origin, middleware.VersionOriginSignature, from, "v1"), nil},
		{"the signing pipeline", incoming(origin, middleware.VersionOriginSignature, from, source.String()), &source},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := signedFromVersion(tc.ctx)
			switch {
			case tc.want == nil && got != nil:
				t.Fatalf("signedFromVersion = %v, want nil", *got)
			case tc.want != nil && (got == nil || *got != *tc.want):
				t.Fatalf("signedFromVersion = %v, want %v", got, *tc.want)
			}
		})
	}
}
