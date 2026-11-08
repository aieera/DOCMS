"""Persistence helpers for ADR 0080 — rag_query_log + workspace_ai_settings.

The /rag/query endpoint uses these to:
  - resolve workspace_ai_settings (toggle, model, per-day quota),
  - count today's queries for the user (rate-limit check),
  - compute the allowed doc-id set for permission-filtered retrieval,
  - persist the query + result snapshot for audit + thumbs feedback.

Same set_config('app.current_tenant', $1) pattern as qa_persist.py.
"""
from __future__ import annotations

import json
import logging
import uuid
from typing import Any

from app.db.pool import get_pool

log = logging.getLogger(__name__)

# Tenant default when no workspace_ai_settings row exists for the
# workspace (or the call is tenant-wide). Mirrors the column defaults
# in migrations/000025_rag_pipeline.up.sql so behavior is the same
# whether or not an admin has touched the settings UI yet.
DEFAULT_RAG_QUERIES_PER_DAY = 200
DEFAULT_ANSWER_MODEL = "anthropic/claude-haiku-4-5"


async def get_workspace_ai_settings(
    *, tenant_id: str, workspace_id: str | None,
) -> dict[str, Any]:
    """Return {rag_enabled, answer_model, rag_queries_per_day} for the
    workspace.

    answer_model is None on the fallback paths (no row / tenant-wide
    query): None means "defer to the tenant's ADR-0081 LLM routing".
    Forcing DEFAULT_ANSWER_MODEL here overrode the tenant's configured
    provider on every /rag/query — an OpenAI tenant was pushed onto an
    anthropic model. Only an explicitly stored row pins a model."""
    if not workspace_id:
        return {
            "rag_enabled": True,
            "answer_model": None,
            "rag_queries_per_day": DEFAULT_RAG_QUERIES_PER_DAY,
        }
    pool = await get_pool()
    async with pool.acquire() as conn:
        async with conn.transaction():
            await conn.execute(
                "SELECT set_config('app.current_tenant', $1, true)", tenant_id
            )
            row = await conn.fetchrow(
                """
                SELECT rag_enabled, answer_model, rag_queries_per_day
                  FROM workspace_ai_settings
                 WHERE tenant_id = $1 AND workspace_id = $2
                """,
                tenant_id, workspace_id,
            )
    if not row:
        return {
            "rag_enabled": True,
            "answer_model": None,  # defer to tenant LLM routing
            "rag_queries_per_day": DEFAULT_RAG_QUERIES_PER_DAY,
        }
    # A stored answer_model equal to the schema default is NOT an
    # explicit choice — the upsert COALESCEs it in whenever an admin
    # saves without touching the model field. Deferring it to tenant
    # routing is identical for anthropic-configured tenants and fixes
    # the provider mismatch for everyone else.
    stored_model = row["answer_model"]
    if stored_model == DEFAULT_ANSWER_MODEL:
        stored_model = None
    return {
        "rag_enabled": bool(row["rag_enabled"]),
        "answer_model": stored_model,
        "rag_queries_per_day": int(row["rag_queries_per_day"]),
    }


async def count_user_queries_24h(*, tenant_id: str, user_id: str) -> int:
    """Rolling-24h count for the per-user quota check. Uses the
    idx_rag_query_log_user_window index — the predicate orders by
    created_at DESC so the planner can stop scanning as soon as it
    crosses the 24h boundary on a busy tenant."""
    pool = await get_pool()
    async with pool.acquire() as conn:
        async with conn.transaction():
            await conn.execute(
                "SELECT set_config('app.current_tenant', $1, true)", tenant_id
            )
            row = await conn.fetchrow(
                """
                SELECT count(*) AS n
                  FROM rag_query_log
                 WHERE tenant_id = $1
                   AND user_id   = $2
                   AND created_at >= now() - interval '24 hours'
                """,
                tenant_id, user_id,
            )
    return int(row["n"]) if row else 0


# Organisation roles that may still see disposed documents. Mirrors the
# document service's view rule: policy.rego denies `view` on a document in
# lifecycle_state 'disposed' unless input.context.user_role is owner/admin.
DISPOSED_VISIBLE_ROLES = frozenset({"owner", "admin"})


def can_see_disposed(user_role: str | None) -> bool:
    """True for the org roles the document service lets view disposed
    documents. Unknown / empty role -> False (fail closed)."""
    return (user_role or "").strip().lower() in DISPOSED_VISIBLE_ROLES


async def list_allowed_doc_ids(
    *, tenant_id: str, user_id: str, workspace_id: str | None,
    document_id: str | None = None, version_id: str | None = None,
    user_role: str | None = None,
) -> list[str]:
    """Compute the set of document ids the user can read. Used to
    pre-filter Qdrant retrieval (ADR 0080 §"Permission-filtered
    retrieval") and as the ONLY source of the Ask document catalogue.

    The rule (all of):
      * workspace membership — workspace-scoped: docs in that workspace,
        gated by membership; tenant-wide (workspace_id is None): docs
        across every workspace the user is a member of;
      * not soft-deleted (`deleted_at IS NULL`);
      * not disposed (`lifecycle_state <> 'disposed'`) unless `user_role`
        is an org owner/admin — the document service's view rule
        (policy.rego "Disposed documents are not accessible ..."). An
        empty / unknown role is treated as a plain member.

    TODO(backlog P1, QA-B2 review I1): the document service ALSO denies
    `view` when the tenant enables classification gating
    (classification_gate_config.enabled) and the caller's clearance is
    below the document's required clearance (policy.rego "CLASSIFICATION /
    CLEARANCE GATE", migration 000087, classGate.contextFor in
    services/document). This query does NOT apply that gate yet: retrieval
    and the Ask catalogue are membership-only on that axis. It must be
    mirrored here (or replaced by a policy BatchCheckPermission call)
    before any tenant turns classification gating on.
    test_rag_permissions.py pins the current rule.

    Returns an empty list when the user has no access — workspace_query
    short-circuits to an "I don't know." answer in that case.

    `document_id` / `version_id` (tenant-wide branch only) narrow the set
    to that one document — and to a document that owns that version — so
    document_readable() asks the very same membership question (M-20)."""
    see_disposed = can_see_disposed(user_role)
    pool = await get_pool()
    async with pool.acquire() as conn:
        async with conn.transaction():
            await conn.execute(
                "SELECT set_config('app.current_tenant', $1, true)", tenant_id
            )
            if workspace_id:
                # Membership gate: if the user isn't a member, return
                # zero doc-ids (denying retrieval rather than 403'ing —
                # the answer becomes "I don't know." which doesn't leak
                # whether the workspace exists).
                member = await conn.fetchrow(
                    """
                    SELECT 1 FROM workspace_members
                     WHERE tenant_id = $1 AND workspace_id = $2 AND user_id = $3
                    """,
                    tenant_id, workspace_id, user_id,
                )
                if not member:
                    return []
                rows = await conn.fetch(
                    """
                    SELECT id::text AS id FROM documents
                     WHERE tenant_id = $1 AND workspace_id = $2
                       AND deleted_at IS NULL
                       AND (lifecycle_state <> 'disposed' OR $3::boolean)
                    """,
                    tenant_id, workspace_id, see_disposed,
                )
            else:
                rows = await conn.fetch(
                    """
                    SELECT d.id::text AS id
                      FROM documents d
                      JOIN workspace_members wm
                        ON wm.tenant_id = d.tenant_id
                       AND wm.workspace_id = d.workspace_id
                     WHERE d.tenant_id = $1
                       AND wm.user_id  = $2
                       AND d.deleted_at IS NULL
                       AND (d.lifecycle_state <> 'disposed' OR $5::boolean)
                       AND ($3::uuid IS NULL OR d.id = $3::uuid)
                       AND ($4::uuid IS NULL OR EXISTS (
                             SELECT 1 FROM document_versions v
                              WHERE v.tenant_id = d.tenant_id
                                AND v.document_id = d.id
                                AND v.id = $4::uuid))
                    """,
                    tenant_id, user_id, document_id, version_id, see_disposed,
                )
    return [r["id"] for r in rows]


# Short, human labels for the file types users ask about. Keyed by MIME
# type; anything else falls back to the file extension, then to the raw
# MIME type. The label is what the model sees in the catalogue.
_MIME_LABELS = {
    "application/pdf": "PDF",
    "application/msword": "Word document (DOC)",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
        "Word document (DOCX)",
    "application/vnd.ms-excel": "Excel spreadsheet (XLS)",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
        "Excel spreadsheet (XLSX)",
    "application/vnd.ms-powerpoint": "PowerPoint presentation (PPT)",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation":
        "PowerPoint presentation (PPTX)",
    "application/vnd.oasis.opendocument.text": "OpenDocument text (ODT)",
    "application/vnd.oasis.opendocument.spreadsheet": "OpenDocument spreadsheet (ODS)",
    "application/rtf": "Rich text (RTF)",
    "text/plain": "Plain text (TXT)",
    "text/csv": "CSV",
    "text/markdown": "Markdown",
    "text/html": "HTML",
    "application/json": "JSON",
    "application/xml": "XML",
    "text/xml": "XML",
    "application/zip": "ZIP archive",
    "message/rfc822": "Email (EML)",
    "application/vnd.ms-outlook": "Outlook message (MSG)",
}


# Same labels by extension, for rows whose MIME type is missing or generic
# (application/octet-stream), so a PDF lands in the "PDF" bucket either way.
_EXT_LABELS = {
    "pdf": "PDF", "doc": _MIME_LABELS["application/msword"],
    "docx": _MIME_LABELS[
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    "xls": _MIME_LABELS["application/vnd.ms-excel"],
    "xlsx": _MIME_LABELS[
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
    "ppt": _MIME_LABELS["application/vnd.ms-powerpoint"],
    "pptx": _MIME_LABELS[
        "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
    "odt": "OpenDocument text (ODT)", "ods": "OpenDocument spreadsheet (ODS)",
    "rtf": "Rich text (RTF)", "txt": "Plain text (TXT)", "csv": "CSV",
    "md": "Markdown", "html": "HTML", "htm": "HTML", "json": "JSON",
    "xml": "XML", "zip": "ZIP archive", "eml": "Email (EML)",
    "msg": "Outlook message (MSG)",
    "png": "PNG image", "jpg": "JPEG image", "jpeg": "JPEG image",
    "gif": "GIF image", "tif": "TIFF image", "tiff": "TIFF image",
    "webp": "WEBP image", "bmp": "BMP image", "heic": "HEIC image",
}


def file_type_label(mime_type: str | None, title: str | None = None) -> str:
    """Human file-type label for the Ask catalogue: from the stored MIME
    type, else the title's extension, else the raw MIME type, else
    "unknown type"."""
    mime = (mime_type or "").split(";", 1)[0].strip().lower()
    if mime in _MIME_LABELS:
        return _MIME_LABELS[mime]
    if mime.startswith("image/"):
        sub = mime.split("/", 1)[1].split("+", 1)[0]
        if sub in ("jpeg", "jpg", "pjpeg"):
            return "JPEG image"
        return f"{sub.upper()} image"
    name = (title or "").strip()
    if "." in name:
        ext = name.rsplit(".", 1)[1].lower()
        if ext in _EXT_LABELS:
            return _EXT_LABELS[ext]
        if 0 < len(ext) <= 8 and ext.isalnum():
            return f"{ext.upper()} file"
    return mime or "unknown type"


async def list_document_catalogue(
    *, tenant_id: str, allowed_doc_ids: list[str] | None,
    limit: int | None = None,
) -> dict[str, Any]:
    """The Ask document catalogue (QA finding #2): metadata for the
    documents the caller may read in the asked scope, so questions about
    the documents themselves ("which are PDFs?", "how many?", "newest?")
    are answered from the database — including documents with no vectors
    yet, which vector retrieval cannot see.

    Permission filter: the catalogue is built ONLY from `allowed_doc_ids`,
    i.e. the output of `list_allowed_doc_ids` (or the single document that
    passed `document_readable`). It never widens that set: the SQL keys on
    `id = ANY(allowed)` inside the tenant RLS context, and rows outside the
    set are dropped again here. Soft-deleted documents are excluded.

    "Indexed" means the document has at least one row in
    `document_chunks`, which the embed task writes right after the Qdrant
    upsert — i.e. vector retrieval can reach it.

    Returns
      {"total": int,            # documents in scope
       "not_indexed": int,      # of those, with no indexed chunk
       "by_type": [(label, count), ...],  # whole scope, most common first
       "documents": [{"title", "file_type", "mime_type", "folder",
                      "workspace", "created_at" (YYYY-MM-DD), "indexed"}]}
    with `documents` newest first and capped at `limit` rows
    (settings.rag_catalogue_max_rows)."""
    from app.config import settings

    if limit is None:
        limit = settings.rag_catalogue_max_rows
    allowed = [d for d in dict.fromkeys(allowed_doc_ids or []) if _is_uuid(d)]
    empty: dict[str, Any] = {"total": 0, "not_indexed": 0, "by_type": [], "documents": []}
    if not allowed:
        return empty
    allowed_set = set(allowed)

    pool = await get_pool()
    async with pool.acquire() as conn:
        async with conn.transaction():
            await conn.execute(
                "SELECT set_config('app.current_tenant', $1, true)", tenant_id
            )
            # Whole-scope totals: per (mime, extension) so un-typed rows can
            # still be labelled from the title, plus the not-indexed count.
            agg = await conn.fetch(
                """
                WITH scope AS (
                    SELECT COALESCE(NULLIF(d.mime_type, ''), v.mime_type) AS mime_type,
                           lower(substring(d.title from '\\.([A-Za-z0-9]{1,8})$')) AS ext,
                           EXISTS (SELECT 1 FROM document_chunks c
                                    WHERE c.tenant_id = d.tenant_id
                                      AND c.document_id = d.id) AS indexed
                      FROM documents d
                      LEFT JOIN document_versions v
                        ON v.tenant_id = d.tenant_id AND v.id = d.current_version_id
                     WHERE d.tenant_id = $1
                       AND d.id = ANY($2::uuid[])
                       AND d.deleted_at IS NULL
                )
                SELECT mime_type, ext, count(*) AS n,
                       count(*) FILTER (WHERE NOT indexed) AS not_indexed
                  FROM scope
                 GROUP BY mime_type, ext
                """,
                tenant_id, allowed,
            )
            rows = await conn.fetch(
                """
                SELECT d.id::text AS id, d.title,
                       COALESCE(NULLIF(d.mime_type, ''), v.mime_type) AS mime_type,
                       d.created_at,
                       f.name AS folder,
                       w.name AS workspace,
                       EXISTS (SELECT 1 FROM document_chunks c
                                WHERE c.tenant_id = d.tenant_id
                                  AND c.document_id = d.id) AS indexed
                  FROM documents d
                  LEFT JOIN document_versions v
                    ON v.tenant_id = d.tenant_id AND v.id = d.current_version_id
                  LEFT JOIN folders f
                    ON f.tenant_id = d.tenant_id AND f.id = d.folder_id
                  LEFT JOIN workspaces w
                    ON w.tenant_id = d.tenant_id AND w.id = d.workspace_id
                 WHERE d.tenant_id = $1
                   AND d.id = ANY($2::uuid[])
                   AND d.deleted_at IS NULL
                 ORDER BY d.created_at DESC, d.id
                 LIMIT $3
                """,
                tenant_id, allowed, int(limit),
            )

    by_type: dict[str, int] = {}
    total = not_indexed = 0
    for r in agg:
        n = int(r["n"])
        total += n
        not_indexed += int(r["not_indexed"])
        ext = r["ext"]
        label = file_type_label(r["mime_type"], f"x.{ext}" if ext else None)
        by_type[label] = by_type.get(label, 0) + n

    documents = []
    for r in rows:
        if r["id"] not in allowed_set:  # never widen the permission set
            continue
        created = r["created_at"]
        documents.append({
            "title": r["title"] or "",
            "file_type": file_type_label(r["mime_type"], r["title"]),
            "mime_type": r["mime_type"],
            "folder": r["folder"],
            "workspace": r["workspace"],
            "created_at": created.date().isoformat() if created else None,
            "indexed": bool(r["indexed"]),
        })
    return {
        "total": total,
        "not_indexed": not_indexed,
        "by_type": sorted(by_type.items(), key=lambda kv: (-kv[1], kv[0])),
        "documents": documents,
    }


def _is_uuid(value: str | None) -> bool:
    try:
        uuid.UUID(str(value))
        return True
    except (ValueError, TypeError, AttributeError):
        return False


async def document_readable(
    *, tenant_id: str, user_id: str, document_id: str,
    version_id: str | None = None, user_role: str | None = None,
) -> bool:
    """M-20 — True when `document_id` (and, if given, its `version_id`) is
    in the caller's allowed-doc-ids set. Document-scope Q&A and translation
    use this: chunks are indexed readable_by ["everyone"], so without it a
    document UUID was enough to read the document's content. Same rule as
    `list_allowed_doc_ids` (membership, not deleted, not disposed unless
    owner/admin)."""
    if not user_id or not _is_uuid(document_id):
        return False
    if version_id is not None and not _is_uuid(version_id):
        return False
    allowed = await list_allowed_doc_ids(
        tenant_id=tenant_id, user_id=user_id, workspace_id=None,
        document_id=document_id, version_id=version_id, user_role=user_role,
    )
    return document_id in allowed


async def get_document_titles(
    *, tenant_id: str, doc_ids: list[str],
) -> dict[str, str]:
    """Map document id -> human-readable title for the given ids.

    Used by workspace_query to put titles (not bare UUIDs) into the LLM
    context and citations — without this the model can't answer
    "what documents are available?" and citations render as a bare
    "Page 1" with no source name (ADR 0080 §6.8). Looked up fresh at
    query time so it reflects renames and works for chunks embedded
    before titles were stored in the Qdrant payload.

    Returns {} on empty input or lookup failure; callers fall back to
    the doc id."""
    ids = [d for d in dict.fromkeys(doc_ids) if d]  # de-dupe, drop blanks
    if not ids:
        return {}
    pool = await get_pool()
    async with pool.acquire() as conn:
        async with conn.transaction():
            await conn.execute(
                "SELECT set_config('app.current_tenant', $1, true)", tenant_id
            )
            rows = await conn.fetch(
                """
                SELECT id::text AS id, title
                  FROM documents
                 WHERE tenant_id = $1 AND id = ANY($2::uuid[])
                """,
                tenant_id, ids,
            )
    return {r["id"]: r["title"] for r in rows if r["title"]}


def _truncate(text: str | None, limit: int = 4000) -> str:
    if not text:
        return ""
    if len(text) <= limit:
        return text
    return text[: limit - 1] + "…"  # ellipsis


async def insert_query_log(
    *,
    tenant_id: str,
    user_id: str,
    workspace_id: str | None,
    question: str,
    result: dict[str, Any],
    retrieval_mode: str = "hybrid",
) -> str:
    """Append the query + result snapshot to rag_query_log. Returns
    the new row id so the caller can echo it to the client for
    follow-up thumbs feedback."""
    qid = uuid.uuid4()
    pool = await get_pool()
    async with pool.acquire() as conn:
        async with conn.transaction():
            await conn.execute(
                "SELECT set_config('app.current_tenant', $1, true)", tenant_id
            )
            await conn.execute(
                """
                INSERT INTO rag_query_log
                    (tenant_id, id, user_id, workspace_id,
                     query, answer, citations,
                     model, retrieval_mode,
                     input_tokens, output_tokens, cost_usd, elapsed_ms)
                VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb,
                        $8, $9, $10, $11, $12, $13)
                """,
                tenant_id, qid, user_id,
                workspace_id if workspace_id else None,
                _truncate(question),
                _truncate(result.get("answer") or ""),
                json.dumps(result.get("citations") or []),
                result.get("model") or "",
                retrieval_mode,
                int(result.get("input_tokens") or 0),
                int(result.get("output_tokens") or 0),
                float(result.get("cost_usd") or 0.0),
                int(result.get("elapsed_ms") or 0),
            )
    return str(qid)


async def upsert_workspace_ai_settings(
    *,
    tenant_id: str,
    workspace_id: str,
    rag_enabled: bool | None = None,
    answer_model: str | None = None,
    embedding_model: str | None = None,
    rag_queries_per_day: int | None = None,
) -> dict[str, Any]:
    """Insert-or-update the workspace_ai_settings row. Only the
    supplied fields are written; the rest fall back to the existing
    row's values (or schema defaults on first write). Returns the
    row state after the upsert so the UI can re-render without a
    second GET."""
    pool = await get_pool()
    async with pool.acquire() as conn:
        async with conn.transaction():
            await conn.execute(
                "SELECT set_config('app.current_tenant', $1, true)", tenant_id
            )
            # Upsert in one statement so concurrent admins don't race.
            row = await conn.fetchrow(
                """
                INSERT INTO workspace_ai_settings
                    (tenant_id, workspace_id, rag_enabled, answer_model,
                     embedding_model, rag_queries_per_day, updated_at)
                VALUES ($1, $2,
                        COALESCE($3, TRUE),
                        COALESCE($4, 'anthropic/claude-haiku-4-5'),
                        COALESCE($5, 'bge-large-en-v1.5'),
                        COALESCE($6, 200),
                        now())
                ON CONFLICT (tenant_id, workspace_id) DO UPDATE
                   SET rag_enabled         = COALESCE($3, workspace_ai_settings.rag_enabled),
                       answer_model        = COALESCE($4, workspace_ai_settings.answer_model),
                       embedding_model     = COALESCE($5, workspace_ai_settings.embedding_model),
                       rag_queries_per_day = COALESCE($6, workspace_ai_settings.rag_queries_per_day),
                       updated_at          = now()
                RETURNING rag_enabled, answer_model, embedding_model,
                          rag_queries_per_day, updated_at
                """,
                tenant_id, workspace_id,
                rag_enabled, answer_model, embedding_model, rag_queries_per_day,
            )
    return {
        "rag_enabled": bool(row["rag_enabled"]),
        "answer_model": row["answer_model"],
        "embedding_model": row["embedding_model"],
        "rag_queries_per_day": int(row["rag_queries_per_day"]),
        "updated_at": row["updated_at"].isoformat() if row["updated_at"] else None,
    }


async def get_workspace_ai_settings_full(
    *, tenant_id: str, workspace_id: str,
) -> dict[str, Any]:
    """Same shape as upsert_workspace_ai_settings returns. When no row
    exists yet, returns the schema defaults so the UI can render a
    consistent form before the admin's first save."""
    pool = await get_pool()
    async with pool.acquire() as conn:
        async with conn.transaction():
            await conn.execute(
                "SELECT set_config('app.current_tenant', $1, true)", tenant_id
            )
            row = await conn.fetchrow(
                """
                SELECT rag_enabled, answer_model, embedding_model,
                       rag_queries_per_day, updated_at
                  FROM workspace_ai_settings
                 WHERE tenant_id = $1 AND workspace_id = $2
                """,
                tenant_id, workspace_id,
            )
    if not row:
        return {
            "rag_enabled": True,
            "answer_model": DEFAULT_ANSWER_MODEL,
            "embedding_model": "bge-large-en-v1.5",
            "rag_queries_per_day": DEFAULT_RAG_QUERIES_PER_DAY,
            "updated_at": None,
        }
    return {
        "rag_enabled": bool(row["rag_enabled"]),
        "answer_model": row["answer_model"],
        "embedding_model": row["embedding_model"],
        "rag_queries_per_day": int(row["rag_queries_per_day"]),
        "updated_at": row["updated_at"].isoformat() if row["updated_at"] else None,
    }


async def record_feedback(
    *,
    tenant_id: str,
    query_id: str,
    user_id: str,
    feedback: str,
    note: str | None = None,
) -> bool:
    """Set feedback on a query the user owns. Returns False when no
    matching row (wrong tenant, wrong owner, or unknown id) — caller
    should 404 in that case."""
    if feedback not in ("up", "down", "flag"):
        raise ValueError(f"feedback must be up|down|flag, got {feedback!r}")
    pool = await get_pool()
    async with pool.acquire() as conn:
        async with conn.transaction():
            await conn.execute(
                "SELECT set_config('app.current_tenant', $1, true)", tenant_id
            )
            row = await conn.fetchrow(
                """
                UPDATE rag_query_log
                   SET feedback = $4, feedback_note = $5
                 WHERE tenant_id = $1 AND id = $2 AND user_id = $3
                 RETURNING id
                """,
                tenant_id, query_id, user_id, feedback, note,
            )
    return row is not None
