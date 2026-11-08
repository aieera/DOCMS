package storage

import (
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

// NewPresignedPUTClientFromEnv is NewPresignedPUTClient over the settings the
// storage service signs with.
func NewPresignedPUTClientFromEnv() *http.Client {
	useSSL, _ := strconv.ParseBool(os.Getenv("SEDOC_S3_USE_SSL"))
	return NewPresignedPUTClient(os.Getenv("SEDOC_S3_PUBLIC_BASE"), os.Getenv("SEDOC_S3_ENDPOINT"), useSSL)
}

// NewPresignedPUTClient returns the HTTP client an in-cluster service uses to
// PUT to a presigned URL. Storage signs those URLs for publicBase, the address
// browsers reach (bare host:port or a full URL), which an in-cluster caller often
// cannot reach. A request for that address goes to internalEndpoint instead, over
// the internal hop's own scheme, because TLS usually ends at the proxy in front of
// the public address. The Host header stays the signed one: SigV4 covers the
// host, not the socket or the scheme. internalTLS applies when internalEndpoint
// names no scheme, as it does for the S3 client itself.
func NewPresignedPUTClient(publicBase, internalEndpoint string, internalTLS bool) *http.Client {
	dialer := &net.Dialer{Timeout: 10 * time.Second}
	var transport http.RoundTripper = &http.Transport{DialContext: dialer.DialContext}
	if publicBase != "" && internalEndpoint != "" {
		scheme := "http"
		if endpointUsesTLS(internalEndpoint, internalTLS) {
			scheme = "https"
		}
		if public, err := url.Parse("//" + stripScheme(publicBase)); err == nil {
			public.Scheme = endpointScheme(publicBase)
			transport = &presignedRewrite{next: transport, public: public, scheme: scheme, host: stripScheme(internalEndpoint)}
		}
	}
	return &http.Client{Timeout: 60 * time.Second, Transport: transport}
}

// endpointScheme is the scheme an endpoint spells out, "" for a bare host.
func endpointScheme(endpoint string) string {
	if scheme, _, ok := strings.Cut(endpoint, "://"); ok {
		return scheme
	}
	return ""
}

// presignedRewrite sends requests for the public address to the internal one.
type presignedRewrite struct {
	next   http.RoundTripper
	public *url.URL // Scheme is empty for a bare host
	scheme string
	host   string
}

func (t *presignedRewrite) RoundTrip(r *http.Request) (*http.Response, error) {
	if !t.isPublic(r.URL) {
		return t.next.RoundTrip(r)
	}
	out := r.Clone(r.Context())
	out.Host = r.URL.Host
	out.URL.Scheme, out.URL.Host = t.scheme, t.host
	return t.next.RoundTrip(out)
}

// isPublic compares host and port, filling in the default port on each side: a
// presigned URL drops :443 or :80 even where the setting spells it, and the
// scheme of a bare setting follows the URL signed from it.
func (t *presignedRewrite) isPublic(u *url.URL) bool {
	scheme := t.public.Scheme
	if scheme == "" {
		scheme = u.Scheme
	}
	return strings.EqualFold(u.Hostname(), t.public.Hostname()) &&
		portOrDefault(u, u.Scheme) == portOrDefault(t.public, scheme)
}

func portOrDefault(u *url.URL, scheme string) string {
	if port := u.Port(); port != "" {
		return port
	}
	if scheme == "https" {
		return "443"
	}
	return "80"
}
