# signature

E-signature requests + signer tracking + internal PDF signing + external
provider adapters (DocuSign, Adobe Sign).

## Responsibilities

- Create signature request (signers + order); generate per-signer
  signing URL with a random token. Every signer's address must be one mail
  can reach (`pkg/validation.IsEmailAddress`), else 400.
- Signing order: each signer's `order`. Signers sharing an order sign in
  parallel; a higher order waits until every lower one has signed (409
  otherwise). Everyone but a cc takes a place in the order; signers and
  witnesses gate completion.
- Track signer status: `pending → signed | declined`. A signer signs with
  the link's token, or, without one, signed in to the account whose address
  is theirs (in-app requests only). The magic link, that session, the
  in-person ceremony and the QES return all record through one path.
- On all signers complete: mark request `completed`, publish outbox
  event `dms.signature.completed.v1` (the seal consumer seals the version).
- Invite the signers whose turn it is (`dms.notify.signature_requested.v1`):
  the first group at creation, the next as each turn ends. A signer with an
  active tenant account is addressed by user id (in-app, linked to the
  request, plus mail); others by address (mail only). No signing token is
  ever put in an event. Vendor and in-person requests get no invitation.
- Cancel: the status, `dms.signature.cancelled.v1` and the notice to the
  requester and to the asked, unsigned signers commit in one transaction.
- Verify the PAdES signatures in a PDF (`internal/pades`, ADR 0072): the
  caller posts the file's bytes and gets a per-signature report.

## API surface

REST:

- `POST /api/v1/signatures/requests` — create
- `GET /api/v1/signatures/requests/{id}`
- `GET /api/v1/signatures/document/{documentId}` — list by doc
- `POST /api/v1/signatures/requests/{id}/sign/{signerId}`
- `POST /api/v1/signatures/requests/{id}/cancel`
- `POST /api/v1/signatures/verify-bytes` — validate a PDF (raw bytes, 64 MiB max)

Outbox publishes:

- `dms.signature.requested.v1`, `dms.signature.signed.v1` (one per signer),
  `dms.signature.completed.v1`, `dms.signature.cancelled.v1`,
  `dms.signature.applied.v1`, `dms.audit.qes.started.v1`,
  `dms.audit.qes.signed.v1`: the audit record, filed under the document
- `dms.notify.signature_requested.v1` (to the signers whose turn it is),
  `dms.notify.signature_completed.v1` (to the requester),
  `dms.notify.signature_cancelled.v1` (to the requester and the waiting
  signers)

## Dependencies

- **Postgres** tables: `signature_requests`, `outbox`.
- **S3**: stores signed PDFs (internal provider).
- **NATS** stream `WORKFLOWS` for published events.

## Configuration

Standard DB/Redis/NATS. No signature-specific env.

## Running locally

```bash
make up
( cd services/signature && SEDOC_HTTP_PORT=8087 go run ./cmd/server )
```

## Testing

```bash
make test-signature
```

## Deployment

`deploy/helm/sedoc/templates/signature/` — full 6-resource set.
HPA disabled by default (low-volume service).

## Metrics

- `http_requests_total{path=/api/v1/signatures*}`
- `event_bus_published_total{topic=dms.signature.*}`

## Troubleshooting

**Request stuck in pending, no notification sent** — outbox publisher
is the delivery mechanism. Check `SELECT * FROM outbox WHERE
event_type='dms.notify.signature_requested.v1' AND published=false`.

**SigningURL leaks** — URLs contain a 16-byte hex token. If leaked,
anyone with the URL can sign. To revoke, cancel the request via
`POST /…/cancel` which marks the row `cancelled`; the sign endpoint
rejects any subsequent POST.
