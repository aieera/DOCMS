package storage

import (
	"context"
	"net/url"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

func presignedPutURL(t *testing.T, s *S3Client) *url.URL {
	t.Helper()
	raw, err := s.GeneratePresignedPutURL(context.Background(), "dms-us-east-1-hot", "t/a.pdf", time.Minute)
	require.NoError(t, err)
	u, err := url.Parse(raw)
	require.NoError(t, err)
	return u
}

// TLS usually ends at the proxy in front of the object store, so a public
// endpoint is https while the service talks plain http to MinIO. The one
// useSSL flag cannot say both, and clients got an http:// URL they could not
// use from an https page.
func TestPresign_PublicEndpointSchemeWins(t *testing.T) {
	cases := []struct {
		name   string
		public string
		useSSL bool
		scheme string
		host   string
	}{
		{"https public over a plain internal hop", "https://s3.example.com", false, "https", "s3.example.com"},
		{"http public over a TLS internal hop", "http://192.168.70.22:3000", true, "http", "192.168.70.22:3000"},
		{"bare host follows the flag", "192.168.70.22:3000", false, "http", "192.168.70.22:3000"},
		{"bare host follows the flag over TLS", "s3.example.com", true, "https", "s3.example.com"},
		{"same host, different scheme", "https://minio:9000", false, "https", "minio:9000"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			s, err := NewS3ClientWithRegion("minio:9000", tc.public, "AKIA", "secret", tc.useSSL, "us-east-1")
			require.NoError(t, err)
			u := presignedPutURL(t, s)
			require.Equal(t, tc.scheme, u.Scheme)
			require.Equal(t, tc.host, u.Host)
		})
	}
}

func TestPresign_NoPublicEndpointUsesTheInternalOne(t *testing.T) {
	s, err := NewS3ClientWithRegion("minio:9000", "", "AKIA", "secret", false, "us-east-1")
	require.NoError(t, err)
	u := presignedPutURL(t, s)
	require.Equal(t, "http", u.Scheme)
	require.Equal(t, "minio:9000", u.Host)
}
