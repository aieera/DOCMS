//go:build integration
// +build integration

// What the public endpoint is for, against a real MinIO: a client that can only
// reach a proxy in front of the object store uploads and downloads with the URL
// the service hands it, unchanged. This is the path of the web server's bucket
// route (web/devProxy.ts s3ProxyRoutes) on a box whose MinIO is not on the LAN.
package storage_test

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/pkg/storage"
	"github.com/aieera/sedoc/pkg/testutil"
)

// proxyTo stands in for a reverse proxy. keepHost is the bucket route: the
// client's Host reaches MinIO. Without it, as under changeOrigin, MinIO sees
// its own name.
func proxyTo(t *testing.T, endpoint string, keepHost bool) *httptest.Server {
	t.Helper()
	target := &url.URL{Scheme: "http", Host: endpoint}
	rp := httputil.NewSingleHostReverseProxy(target)
	base := rp.Director
	rp.Director = func(r *http.Request) {
		base(r)
		if !keepHost {
			r.Host = target.Host
		}
	}
	srv := httptest.NewServer(rp)
	t.Cleanup(srv.Close)
	return srv
}

func TestPresignedURLsWorkThroughAProxyThatKeepsTheHost(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	t.Cleanup(cancel)
	endpoint, access, secret, cleanup, err := testutil.NewMinIOContainer(ctx)
	require.NoError(t, err)
	t.Cleanup(cleanup)

	keeping := proxyTo(t, endpoint, true)
	public := keeping.Listener.Addr().String()
	s3c, err := storage.NewS3ClientWithPublicEndpoint(endpoint, public, access, secret, false)
	require.NoError(t, err)
	const bucket, key = "dms-us-east-1-hot", "tenant/2026/11/upload/large.bin"
	require.NoError(t, s3c.CreateBucket(ctx, bucket, "us-east-1"))

	// The size of the tester's large upload.
	payload := bytes.Repeat([]byte("0123456789abcdef"), 25*1024*1024/16)

	putURL, err := s3c.GeneratePresignedPutURL(ctx, bucket, key, time.Minute)
	require.NoError(t, err)
	parsed, err := url.Parse(putURL)
	require.NoError(t, err)
	require.Equal(t, public, parsed.Host, "the URL names the address the client can reach")

	put := func(rawURL string) int {
		req, err := http.NewRequestWithContext(ctx, http.MethodPut, rawURL, bytes.NewReader(payload))
		require.NoError(t, err)
		req.Header.Set("Content-Type", "application/pdf")
		resp, err := http.DefaultClient.Do(req)
		require.NoError(t, err)
		defer func() { _ = resp.Body.Close() }()
		return resp.StatusCode
	}
	require.Equal(t, http.StatusOK, put(putURL))
	info, err := s3c.GetObjectInfo(ctx, bucket, key)
	require.NoError(t, err)
	require.EqualValues(t, len(payload), info.Size)

	getURL, err := s3c.GeneratePresignedGetURL(ctx, bucket, key, time.Minute)
	require.NoError(t, err)
	resp, err := http.Get(getURL) //nolint:gosec // test-only presigned URL
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)
	got, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	require.True(t, bytes.Equal(payload, got), "the download returns the uploaded bytes")

	// The same URL through a proxy that renames the Host fails: SigV4 signed the
	// public name. This is why the bucket route must not use changeOrigin.
	rewriting := proxyTo(t, endpoint, false)
	rerouted := *parsed
	rerouted.Host = rewriting.Listener.Addr().String()
	require.Equal(t, http.StatusForbidden, put(rerouted.String()))
}
