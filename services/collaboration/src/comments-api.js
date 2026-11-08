/**
 * Document-service comments REST client.
 *
 * WS comment mutations persist THROUGH the document service — the same
 * store the CommentsPanel REST path writes — never a parallel store.
 * That buys, for free: Postgres persistence (FORCE RLS), the policy ACL
 * check on the acting user, and the dms.comment.{created,updated,
 * deleted}.v1 outbox events every other consumer already relies on.
 *
 * Auth: the caller's own credentials ride along — either the request
 * headers of the /ws session (Bearer token, or the browser's dms_session
 * Cookie in cookie mode, CB-3) or a bare token string (Bearer). The document
 * service resolves + authorizes the real user — "validate session +
 * tenant + doc ACL" happens there, where the policy engine lives). A cookie
 * session must pass its CSRF double-submit check there like any browser
 * mutation, so mutations echo the upgrade's dms_csrf cookie as X-CSRF-Token.
 * X-Gateway-Signature is the in-cluster call convention (same as the
 * connector's ingest client); empty secret omits the header for dev
 * stacks that run without the gateway posture.
 *
 * Env is read per call (not module load) so the test harness can point
 * at a fixture server.
 */

import { documentServiceURL as baseURL } from './doc-permissions.js';
import { gatewayHeaders } from './gateway-sig.js';

const CSRF_COOKIE_RE = /(?:^|;\s*)dms_csrf=([^;]+)/;

function credentialHeaders(auth) {
  return typeof auth === 'string' ? { Authorization: `Bearer ${auth}` } : { ...auth };
}

function csrfHeaders(auth, method) {
  if (method === 'GET' || typeof auth === 'string') return {};
  const token = CSRF_COOKIE_RE.exec(auth.Cookie || '')?.[1];
  return token ? { 'X-CSRF-Token': token } : {};
}

async function call(auth, method, path, body) {
  const headers = { ...credentialHeaders(auth), ...csrfHeaders(auth, method), ...gatewayHeaders() };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const resp = await fetch(`${baseURL()}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    throw new Error(`document service ${method} ${path}: ${resp.status} ${text.slice(0, 200)}`);
  }
  if (resp.status === 204) return null;
  return resp.json().catch(() => null);
}

/** POST /documents/{id}/comments — or the replies endpoint for threads. */
export function createComment(token, docId, body, parentId) {
  if (parentId) {
    return call(token, 'POST', `/api/v1/comments/${encodeURIComponent(parentId)}/replies`, { body });
  }
  return call(token, 'POST', `/api/v1/documents/${encodeURIComponent(docId)}/comments`, { body });
}

/** PATCH /comments/{cid} */
export function updateComment(token, commentId, body) {
  return call(token, 'PATCH', `/api/v1/comments/${encodeURIComponent(commentId)}`, { body });
}

/** DELETE /comments/{cid} */
export function deleteComment(token, commentId) {
  return call(token, 'DELETE', `/api/v1/comments/${encodeURIComponent(commentId)}`);
}

/** GET /documents/{id}/comments — room-load hydration for late joiners. */
export function listComments(token, docId) {
  return call(token, 'GET', `/api/v1/documents/${encodeURIComponent(docId)}/comments?include_resolved=true`);
}
