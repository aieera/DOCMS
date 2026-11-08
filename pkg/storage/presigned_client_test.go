package storage

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"
)

// recordingEndpoint keeps what reached it, as MinIO would see it.
type recordingEndpoint struct {
	*httptest.Server
	mu   sync.Mutex
	got  []*http.Request
	body []string
}

func newRecordingEndpoint(t *testing.T) *recordingEndpoint {
	t.Helper()
	e := &recordingEndpoint{}
	e.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		e.mu.Lock()
		defer e.mu.Unlock()
		e.got = append(e.got, r.Clone(context.Background()))
		e.body = append(e.body, string(body))
		w.WriteHeader(http.StatusOK)
	}))
	t.Cleanup(e.Close)
	return e
}

func put(t *testing.T, c *http.Client, url string) {
	t.Helper()
	req, err := http.NewRequestWithContext(context.Background(), http.MethodPut, url, strings.NewReader("bytes"))
	require.NoError(t, err)
	resp, err := c.Do(req)
	require.NoError(t, err)
	require.NoError(t, resp.Body.Close())
}

// Storage signs for the public address, which an in-cluster caller may not be
// able to reach, often over TLS that ends at a proxy. The PUT goes to the
// internal endpoint over its own scheme, and keeps the signed Host header: SigV4
// covers the host, never the socket or the scheme.
func TestPresignedPUTClient_PublicHostGoesToTheInternalEndpoint(t *testing.T) {
	cases := []struct{ name, public, url, host string }{
		{"https form", "https://s3.example.com", "https://s3.example.com/b/k?X-Amz-Signature=sig", "s3.example.com"},
		{"https form with a slash", "https://s3.example.com/", "https://s3.example.com/b/k?X-Amz-Signature=sig", "s3.example.com"},
		{"default port spelled out", "https://s3.example.com:443", "https://s3.example.com/b/k?X-Amz-Signature=sig", "s3.example.com"},
		{"http form", "http://192.168.70.22:3000", "http://192.168.70.22:3000/b/k?X-Amz-Signature=sig", "192.168.70.22:3000"},
		{"bare host and port", "192.168.70.22:9000", "http://192.168.70.22:9000/b/k?X-Amz-Signature=sig", "192.168.70.22:9000"},
		{"bare host over http", "s3.example.com", "http://s3.example.com/b/k?X-Amz-Signature=sig", "s3.example.com"},
		{"bare host over https", "s3.example.com", "https://s3.example.com/b/k?X-Amz-Signature=sig", "s3.example.com"},
		{"host in another case", "https://S3.Example.com", "https://s3.example.com/b/k?X-Amz-Signature=sig", "s3.example.com"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			internal := newRecordingEndpoint(t)
			put(t, NewPresignedPUTClient(tc.public, internal.URL, false), tc.url)

			require.Len(t, internal.got, 1)
			got := internal.got[0]
			require.Equal(t, tc.host, got.Host, "the signed Host header stays")
			require.Equal(t, "/b/k?X-Amz-Signature=sig", got.URL.RequestURI())
			require.Equal(t, "bytes", internal.body[0])
		})
	}
}

// A bare internal endpoint (minio:9000) is what the compose stack sets.
func TestPresignedPUTClient_BareInternalEndpoint(t *testing.T) {
	internal := newRecordingEndpoint(t)
	bare := strings.TrimPrefix(internal.URL, "http://")
	put(t, NewPresignedPUTClient("https://s3.example.com", bare, false), "https://s3.example.com/b/k")
	require.Len(t, internal.got, 1)
}

func TestPresignedPUTClient_OtherHostsAreLeftAlone(t *testing.T) {
	internal, other := newRecordingEndpoint(t), newRecordingEndpoint(t)

	put(t, NewPresignedPUTClient("https://s3.example.com", internal.URL, false), other.URL+"/b/k")
	require.Empty(t, internal.got)
	require.Len(t, other.got, 1)

	// Same name, another port: not the address storage signs for.
	host := strings.TrimPrefix(other.URL, "http://")
	put(t, NewPresignedPUTClient("http://"+strings.Split(host, ":")[0]+":1", internal.URL, false), other.URL+"/b/k")
	require.Empty(t, internal.got)
	require.Len(t, other.got, 2)
}

func TestPresignedPUTClient_NothingConfiguredNothingRewritten(t *testing.T) {
	other := newRecordingEndpoint(t)
	put(t, NewPresignedPUTClient("", "http://minio:9000", false), other.URL+"/b/k")
	put(t, NewPresignedPUTClient("https://s3.example.com", "", false), other.URL+"/b/k")
	require.Len(t, other.got, 2)
}

func TestPresignedPUTClient_InternalSchemeFollowsTheEndpointThenTheFlag(t *testing.T) {
	cases := []struct {
		endpoint string
		useSSL   bool
		want     string
	}{
		{"minio:9000", false, "http"},
		{"minio:9000", true, "https"},
		{"http://minio:9000", true, "http"},
		{"https://minio:9000", false, "https"},
	}
	for _, tc := range cases {
		c := NewPresignedPUTClient("s3.example.com", tc.endpoint, tc.useSSL)
		rt, ok := c.Transport.(*presignedRewrite)
		require.True(t, ok)
		require.Equal(t, tc.want, rt.scheme, tc.endpoint)
		require.Equal(t, "minio:9000", rt.host)
	}
}
