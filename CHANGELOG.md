# Changelog

All notable changes to SeDoc are listed here.

Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versioning: [SemVer 2.0](https://semver.org/spec/v2.0.0.html).
Policy: [docs/release/release-policy.md](docs/release/release-policy.md).

## [Unreleased]

### Added
- Wave 14.6: release workflow now signs every image via Sigstore
  cosign (keyless OIDC), generates SPDX SBOMs via Syft, attests the
  SBOM to each image, and attaches the SBOMs + air-gap bundle to the
  GitHub Release.
- Wave 14.5: `scripts/airgap/build-bundle.sh` builds an offline-
  installable tarball (services + third-party images + chart +
  load.sh). Documented in `docs/deploy/airgap-install.md`.
- Wave 14.4: STRIDE threat model across 8 trust boundaries,
  known-issues register (KI-01…KI-05), pentest scope + remediation
  SLA.
- Wave 14.3: consolidated disaster-recovery runbook with RTO/RPO
  targets, recovery procedures, quarterly rehearsal schedule.
- Wave 14.2: OpenAPI drift detector (`scripts/openapi/check-drift.sh`),
  spectral lint in CI. Per-service spec backfill in progress.
- Wave 13.6: multi-window SLO burn-rate alert rules for five SLOs;
  error-budget policy; pause runbook.
- Wave 13.5: go-mutesting mutation-test runner + CI job against
  auth/policy/storage packages with 70% threshold.
- Wave 13.4: Playwright e2e scaffolding with first journey, Vitest
  coverage gate (50% statements).
- Wave 13.3: chaos scenario suite (pod-kill, network-partition,
  clock-skew, disk-full, nats-disconnect, kms-outage) with
  post-mortem template.
- Wave 13.2: k6 load-test scenarios + runbook + baseline template.
- Wave 13.1: shared integration-test harness in `pkg/testharness/`
  with a dedicated integration-tests CI job.

### Changed
- Release workflow image matrix now covers all 16 services (added
  audit, collaboration, intelligence, preview, signature-signer,
  web).
- **Event contract (ADR 0124):** `dms.version.ocr_completed.v1` and
  `dms.document.reindexed.v1` now carry a reference to the OCR text,
  not the text.
  - `ocr_completed` has `text_in_store: true` and `text_length` next to
    the tenant, document and version ids.
  - `reindexed` has `content_in_store: true` and the current
    `version_id`.
  - Webhook and event-stream receivers fetch the text with
    `GET /api/v1/documents/{id}/versions/{vid}/ocr`, using a session or
    an API key with `documents:read`, authorised per document (see
    Security).
  - Why: documents over about 340k characters (fewer for non-Latin
    text) exceeded the NATS 1 MiB `max_payload`. Their OCR-completed
    event was rejected, so language detection, NER, embeddings, the
    search index and OCR quality never ran, and the search reindex
    dead-lettered them.
  - Operators can put small texts back on `ocr_completed` with
    `SEDOC_OCR_EVENT_INLINE_TEXT_MAX_BYTES` (default 0, never).
  - Deploy the search service first. To roll back, stop the OCR
    publisher and drain the `intelligence` / `intelligence-embed` Celery
    queues, `intel-ocr-done` and the search durables before swapping any
    image back (ADR 0124, Consequences).

### Deprecated
- (none)

### Removed
- `content`, `full_text` and `text` on `dms.version.ocr_completed.v1`,
  and `content` / `content_snippet` on `dms.document.reindexed.v1`
  (ADR 0124; see Changed).

### Security
- DEF-15: `GET /api/v1/documents/{id}/versions/{vid}/ocr` returned a
  version's full OCR text to any authenticated tenant user who knew the
  version id.
  - It had no per-document permission check and no check that the
    version belongs to the document.
  - It is now authorised like a raw version download: view on the
    document, plus `view_unredacted` for a redaction source's original.
  - It fails closed (404) when policy is unavailable, and a version of
    another document is 404.
    - That binding now comes before the redaction-source check on the
      raw download, decrypt-stream and this read, so a version of another
      document is 404 even when it is a redaction source. It used to be
      403 for a caller without `view_unredacted`, which revealed whether
      that version id was a redaction source.
  - It also accepts `documents:read` API keys, as `GET /documents/{id}`
    does.
- The two OCR write routes on the same handler now check the document,
  on top of their owner / admin / compliance_officer role gate.
  - `POST /api/v1/documents/{id}/versions/{vid}/ocr/rerun` used to
    re-OCR any version by id, including through another document's URL.
    It now requires edit on the document (the action
    `POST /documents/{id}/reprocess` checks) and a version that belongs
    to the document (404 otherwise).
  - `PATCH /api/v1/documents/{id}/versions/{vid}/ocr/{page}` (the web's
    page correction) was never mounted, so it fell through to the
    gRPC-gateway catch-all. It is now mounted: edit on the document; the
    version must belong to it; and a document under legal hold is
    refused (423).
    - Session only in practice. The route's authentication chain accepts
      a `documents:write` API key, but the handler's reviewer-role gate
      (owner, admin or compliance_officer) always refuses role
      `api_key` with 403, so integrations cannot correct pages with a key.
- A legal hold now also freezes OCR re-runs. `POST …/ocr/rerun` and
  `POST /api/v1/documents/{id}/reprocess` replace a version's OCR text,
  reviewed corrections included.
  - They are refused under legal hold with the same 423 / `LEGAL_HOLD`
    ("document is under legal hold") as the page correction, using one
    rule: the `legal_hold` state or an active hold binding.
  - Nothing is queued, and the processing status is not touched.
- Pentest engagement pre-GA pending.

## Earlier waves

Per-wave details live in `docs/audit/remediation/*.md`. This changelog
starts at Wave 13 because the project was pre-release through Wave 12.
First semver-tagged release is targeted v1.0.0-rc.1 after Wave 14.6.
