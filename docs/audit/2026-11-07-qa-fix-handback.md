# QA report of 2026-11-07: fix hand-back

**Deployed to the live server on 2026-11-08 between 04:45 and 04:53 UTC** (new-ui `c30e53f0`): document migrations 000115 to 000121, `:3000` rebuilt, all 18 services replaced and healthy, `SEDOC_S3_PUBLIC_BASE=192.168.70.22:3000`, search reindexed. A live re-test then passed 26 of 26 checks (below). Backup and rollback: `~/sedoc-backups/qa2-20261108/` (database dump, old `.env`) and image tags `:pre-qa2-20261108`.

"Report's cause" means the code showed something different from what the report assumed. The symptom was still real unless it says otherwise.

## Fix first

| Finding | Result | What was actually wrong |
|---|---|---|
| E-signatures don't verify | Fixed | **Report's cause differs.** The sealed file does verify. The verifier's JSON had no field names, so the UI read every result as Tampered, and "Unsigned" was the label shown before anything had been checked. Real verifier bugs were found and fixed too: a flipped byte stayed tamper-evident, object-stream PDFs returned no signatures, and several attacks read as intact. A non-PDF now shows a neutral "No seal". |
| CSRF not enforced | Fixed | The check existed only on auth routes. It now runs inside the shared session middleware, so every service gets it and a new service can't forget it. |
| Plain HTTP | Built, **not switched on** | HTTPS is available through two settings, with a certificate script and a runbook. Switching the live box over is your decision. Uploads already work without browser hashing. Only the duplicate warning is lost on HTTP. |
| Protect & share fails | Fixed | The container row never stored its own ID, so the first licence failed. Export, open and revoke now pass on real Postgres and MinIO, for email and user recipients. |
| Workflow approvers lost | Fixed | The editor sent `assignee`, and the server only reads `assignee_id`. Saving a step with no approver is now refused. Approvers already lost can't be recovered, so those templates need their approver picked again. |
| New note fails | Fixed | `updated_by` was never set. Notes also reopened as empty files, which is fixed. **See the note decision below.** |

## Important

| Finding | Result | What was actually wrong |
|---|---|---|
| "None" leaves a document stuck | Fixed, your decision | "None" is removed: a workflow is now required. A document in review with nothing running offers Start a workflow or Withdraw. |
| Workflow stays In progress | Fixed | Temporal finished the run, but nothing wrote that back. An hourly reconcile closes old rows from Temporal's real state. |
| New version on Approved stays Approved | Fixed, your decision | It now goes back to Draft, on every route a version can arrive by. Exempt: a signed copy of the current version, and identical bytes. |
| Audit gaps | Fixed | **Report's cause differs for restore and approval.** Those rows existed but were filed off the document's trail. Signature request and per-signer rows were genuinely missing. Past rows are not rewritten, because the log is hash-chained. |
| Upload URLs point at localhost | Fixed | Needs one setting at deployment, then every client can use the URL as given. |
| ERP Documents stuck | Fixed, **needs a service** | **Report's cause differs.** The request was sent, but no ERP service runs on this box, so it waited and then wrongly said "No customers". It now shows an honest error with Retry, and stays that way until the ERP service runs. |
| Reports says all drafts | Fixed | Search never received lifecycle changes. It now reads the true state from Postgres. |
| Watermark view | Partly | **Report's cause differs.** Watermarks are off for this tenant, so nothing was drawn. The viewer now follows that setting and shows a spinner at once. The 6-second delay did not reproduce: pages rendered in under 0.4 s. |
| Entity extraction | Fixed | Validators now remove currency codes, labels and fake dates, and the flat 90% is gone (no number is shown where there is no real score). |
| PII scan misses phone, IBAN, TRN | Fixed | The phone was a real miss. **The tester's IBAN and TRN are invalid values**, so they are flagged at low confidence, and real ones score high. |
| Search and underscores | Fixed | File names now split on `_ . -` and camelCase. The index migrates itself on start. |
| Midnight Library duplicate | Not changed | This is data, not a bug. Delete one copy if you don't want both. |
| Orphan Root in Trash | Fixed | Root folders of deleted workspaces are no longer listed, and the API refuses to restore them. |
| Two root levels | Fixed | The top level and Root are now one level across the explorer, the tree, breadcrumbs and pickers. |
| Ask took 69 seconds | Fixed | **Report's cause differs.** That was a cold start: models loaded on the first question, and the next took 3.9 s. Models now load at start-up, and the page shows progress. |
| Translation sends text to OpenAI | Report only | **Wider than reported.** See the decision below. |

## Smaller issues

| Finding | Result | Note |
|---|---|---|
| 400 instead of 401, `/connectors` 500 | Fixed | Audit and connector routes reached handlers with no session check. |
| WORM-blocked delete returns 400 | Fixed | Now 423, matching legal hold. |
| Compare shows "status code 422" | Fixed | It now names the document that has no text. All screens also stopped showing raw status messages. |
| Disguised `.exe` message | Fixed | A plain sentence replaces the internal text. |
| First click swallowed | Fixed | Cause: a closing dropdown left the page ignoring clicks for about 150 ms. Fixed in the shared dropdown (35 screens). |
| Workflows link, people picker | Fixed | |
| Long file names overflow | Fixed | |
| Arabic Notifications page | Fixed | Sentences are matched and re-rendered from the catalogue, because the server stores finished English text. |
| "+971" shown as "…971+" | Mostly | Fixed in the OCR view, code and tel fields. A phone inside an Arabic sentence is not covered. |
| Signature-complete notification | Fixed | In-app, to the requester. |
| No WORM indicator | Fixed | Badge, banner, list rows, and disabled Delete with the date. |
| Uploads panel stuck | Partly | **The stuck state did not reproduce.** The real issue was that skipped files left no trace; the header now says e.g. "1 uploaded · 1 skipped". |
| Upload policy | Fixed | **Report's cause differs.** Type and extension lists already existed but aren't set for this tenant. A size limit was missing and is added, empty until you pick a value. |

## Other defects found and fixed along the way

- Permanent purge did not check the WORM lock.
- Protect & share copies stayed readable after a purge. They are now revoked in the same transaction, and they're blocked while the document is in Trash.
- The new size limit could have lost a sealed PDF. Signed copies are exempt.
- A MIME-only allow-list could be bypassed by a ZIP with an Office-style name.
- Real Office files were detected as plain ZIP.
- `GET /documents/duplicates` returned 500 on every call.
- `GET /signatures/verify/{id}` always answered valid without reading the file. It is removed; nothing in this repo called it.
- Bulk import could add a version to a WORM-locked document.
- Spaced IBANs set off false "critical" credit-card alerts.
- Audit integrity and checkpoint routes had no admin check.

## Live re-test after deployment

All 26 checks passed against the real stack, as Owner through `:3000`. They covered:

- **CSRF:** a missing or fake token is refused with 403, and the real one works.
- **Status codes:** signed-out `/connectors` and `/audit/events` now give 401.
- **Uploads:** the upload URL is `http://192.168.70.22:3000/…` and a plain PUT to it works.
- **New note:** creates and reads back as a note.
- **Protect & share:** works for email and user recipients. An external recipient's licence opens. It is blocked (404) while the document is in Trash and revoked (410) after a purge.
- **Signatures:** the tester's sealed PDF verifies with 2 signatures and `tamper_evident: true`, and one flipped byte gives `false`.
- **Search:** "pricing" finds `erp_competitor_pricing_5_year_plan.xlsx`, and the lifecycle facets show real states.
- **Trash:** no orphan Root is listed.
- **ERP page:** answers in 5 s ("integration service unreachable") instead of hanging.
- **Other fields:** WORM-locked documents carry their lock date, the upload policy offers a size limit, and the duplicates check answers.

Everything the test created was removed. The tester's stuck approval run had already been closed, as cancelled, by a person at 19:43 UTC on 7 Nov. The one open run (suha's, waiting on an approver) is genuinely running in Temporal.

**Not visible until documents are reprocessed:** the better entity extraction and PII scan apply to new uploads. Existing documents keep their old entities, such as "AED" on the Quote PDF, until they're reprocessed. Reprocessing replaces manual entity corrections, so it was not done without asking.

## Verification

Run one suite at a time, on `fix/qa2-int`. Commits after `1fed4021` are a web-only merge of `new-ui` and two test-only fixes.

| Suite | Result |
|---|---|
| Go unit tests, race detector, all 15 modules | all pass, none cached (`1fed4021`) |
| Web build including `tsc` | passes (`382e1203`) |
| Vitest | 518 files, 9,818 passed, 0 failed (`382e1203`) |
| Playwright | 398 passed, 0 failed, 19 skipped (`382e1203`, CI-like: nothing behind the preview proxy) |
| Collaboration | 102 of 102 (`1fed4021`) |
| Python (intelligence) | 1,048 passed, 13 skipped (`1fed4021`) |
| Integration, real Postgres, NATS, OpenSearch and MinIO | storage, signature, workflow, audit, connector, auth and `pkg` all pass; search passes after a fixture fix |
| Document integration | 11 packages pass; one test, `TestUpdateFindingStatus_RemediatedByCastsToUUID`, fails because it needs a seeded "acme" tenant, and **it fails the same way on the baseline** |

Notes:

- Playwright run against this box's live stack fails about 60 tests: unmocked calls reach the real services, get a 401, and log the test user out. That is an artefact of the environment. With nothing behind the proxy, as in CI, every test passes.
- `56-customer-webhooks` failed twice in batch runs, and passed alone 3 of 3 on this branch and on the baseline. Its page is unchanged in this wave. It passed in the final run.
- Three independent reviews (security boundary; signatures and lifecycle; search, AI and web) ran on the merged tree. All their critical and important findings were fixed and are in this branch.

## Deployment order

Every step matters. `.env` changes and migrations touch the live server.

1. `make migrate-up SERVICE=document` (000115 to 000121) before any new binary.
2. Drain the old workflow workers.
3. Merge into `new-ui`, then `systemctl --user restart sedoc-web`, before the services roll. Open tabs must reload, or GraphQL returns 403.
4. Rebuild and roll, with **signature before or with document** (a new document service with the old signature service reopens every sealed approved document), and connector and collaboration before or with document. Pending a real build: audit, auth, billing, connector, document, graphql-gateway, intelligence and its workers, notification, policy, search, signature, storage, task, workflow, collaboration. Build collaboration from the main checkout so its uncommitted NATS changes are included.
5. Set `SEDOC_S3_PUBLIC_BASE=192.168.70.22:3000` in `.env` and recreate storage, connector and signature.
6. Once search has caught up, run the reindex in `docs/runbooks/search-reindex.md`.

Deploy before **2026-11-08 14:18 UTC** if you want the tester's run to close itself. After that, Temporal purges it and the row stays In progress.

## Not verified

- Anything on the live stack, or in a real browser against real services.
- Real Word or Acrobat PDFs. A PDF double-signed in Acrobat may read as failing, on purpose: when unsure, the verifier fails closed.
- Timestamped signatures: there is no timestamp server in dev.
- The mobile app, Office add-ins and the ERP against the new code. Mobile and the Gmail add-on need a new build.
- `golangci-lint` is not installed here.
- The pre-existing failing document integration test above.
- Akash's viewer permissions, Declare as record, and Arabic OCR, as in the original report.

## Decisions for the owner

1. **HTTPS.** When, and on an IP or a hostname? Passkeys need a hostname. Kong on `:8080` stays plain HTTP either way.
2. **AI data residency.** Automatic classification also sends document text to OpenAI, not just translation, so a translation-only switch wouldn't solve it. The options are a regional endpoint, a local model, or `air_gapped`. There's also no disclosure in the UI today.
3. **Workflow rules.** Keep "None" removed? Keep new content going back to Draft, including ERP pushes?
4. **Who can approve.** Any editor can still approve through the lifecycle API, bypassing a running workflow. A new version uploaded during review also gets approved unseen.
5. **Notes.** Note text lives only in the editor and is never saved as a version, so it isn't searchable or downloadable and can't be submitted for approval. Should a save create a version?
6. **Signature trust.** Without a configured trust root, the dev key can never read "valid". The same gap means a visible overlay added after signing can't be told from a real signature. Should non-PDF signature requests be blocked or warned about?
7. **Upload limits.** What size and types? A tenant list that excludes PDF would lose seals silently.
8. **Disposal.** Should disposing a document cut off its Protect & share copies? Today they open until they expire.
9. **ERP service.** Start `sedoc-integration` on this box, or set `SEDOC_INTEGRATION_BFF_URL`.
10. **Old workflow rows.** Rows for runs Temporal has already purged stay In progress. Closing them needs a rule.

## Test data

The tester's data listed in the report is untouched. Tell me if you want it removed. `qa_upload_test.png` is WORM-locked until 8 Nov.
