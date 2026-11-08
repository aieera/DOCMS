package service

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/rs/zerolog"
)

// PAdES exists only for PDFs. The sidecar refuses anything else, and the
// consumer used to spend eight redeliveries over about seven minutes learning
// that again on every non-PDF ceremony (seen live on a JPEG, 2026-11-07).
func TestSeal_NonPDFIsNotSealable(t *testing.T) {
	docSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("\xff\xd8\xff\xe0 a jpeg"))
	}))
	t.Cleanup(docSrv.Close)
	sign := &fakeSigner{}
	svc := &Service{log: zerolog.Nop()}
	svc.sealer = &Sealer{
		signer: sign,
		ingest: &ingestPipeline{client: &fakeIngestClient{}, regionFn: func(context.Context, string, string) (string, error) {
			return "us-east-1", nil
		}},
		docHTTPBase: docSrv.URL, httpClient: docSrv.Client(),
	}
	const tenant = "11111111-1111-1111-1111-111111111111"

	for name, seal := range map[string]func() (*SealResult, error){
		"organizational seal": func() (*SealResult, error) {
			return svc.SealVersion(context.Background(), tenant, "doc", "ver", "user", "", "")
		},
		"ceremony": func() (*SealResult, error) {
			return svc.SealCeremony(context.Background(), tenant, "doc", "ver", "user", []CeremonySigner{{Name: "Ada"}})
		},
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := seal(); !errors.Is(err, ErrNotSealable) {
				t.Fatalf("err = %v, want ErrNotSealable", err)
			}
			if len(sign.calls) != 0 {
				t.Fatalf("a non-PDF reached the signer: %d calls", len(sign.calls))
			}
		})
	}
}
