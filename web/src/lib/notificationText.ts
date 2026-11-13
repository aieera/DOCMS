// What a notification says, in the reader's language.
//
// The notification service stores finished English sentences: a row is a `type`, a `title` and a
// `body`, with no parameters (services/document: documents.go, sharing_tags.go, comments.go;
// services/policy: grant.go; services/task; services/workflow; services/signature; the intelligence
// tasks through dms.notification.send.v1; digests: decide.go). So the render side recognises the
// sentences those services write, takes the values out of them and says them again from the
// catalogue. A sentence that is not here (a newer service, a user's own words) is shown as the
// server wrote it.
//
// The proper fix is on the server: a row that carries a template key and its parameters. Until
// then a changed sentence in a service falls back to its English here, it does not break.
import i18n from '@/i18n'
import { isolate, isolateLtr } from '@/lib/bidi'
import { formatDate, formatDateTime, formatNumber, notificationTypeLabel } from '@/lib/formatters'
import type { Notification } from '@/types/api'

const T = (key: string, options?: Record<string, unknown>) => i18n.t(key, { ns: 'common', ...options })

// Every key is written out, so the unused-key check can read it.
const TITLE_KEYS: Record<string, string> = {
  'Document uploaded': 'notif_text.title.document_uploaded',
  'Document shared': 'notif_text.title.document_shared',
  'Secure share sent': 'notif_text.title.secure_share',
  'A document was shared with you': 'notif_text.title.shared_document',
  'A folder was shared with you': 'notif_text.title.shared_folder',
  'A workspace was shared with you': 'notif_text.title.shared_workspace',
  'You were mentioned in a comment': 'notif_text.title.mention_comment',
  'You were mentioned on a task': 'notif_text.title.mention_task',
  'A task was assigned to you': 'notif_text.title.task_assigned',
  'Task due within 24 hours': 'notif_text.title.task_due_soon',
  'Task is overdue': 'notif_text.title.task_overdue',
  'Task completed': 'notif_text.title.task_completed',
  'Signature Requested': 'notif_text.title.signature_requested',
  'Signature request cancelled': 'notif_text.title.signature_cancelled',
  'Workflow task assigned': 'notif_text.title.workflow_assigned',
  'Approval cancelled': 'notif_text.title.approval_cancelled',
  'OCR quality is poor': 'notif_text.title.ocr_poor',
  'Compliance scan flagged a document': 'notif_text.title.compliance_flagged',
  'Redaction failed': 'notif_text.title.redaction_failed',
}

const PERMISSION_ACTION: Record<string, string> = {
  view: 'notif_text.action.view',
  edit: 'notif_text.action.edit',
  share: 'notif_text.action.share',
  delete: 'notif_text.action.delete',
  administer: 'notif_text.action.administer',
}

const PERMISSION_NOUN: Record<string, string> = {
  document: 'notif_text.noun.document',
  folder: 'notif_text.noun.folder',
  workspace: 'notif_text.noun.workspace',
}

const RISK: Record<string, string> = {
  high: 'notif_text.risk.high',
  critical: 'notif_text.risk.critical',
}

/** A title Go wrote with %q: its quotes and backslashes come back escaped. */
const unquote = (s: string) => s.replace(/\\(["\\])/g, '$1')

function titleText(type: string, raw: string): string {
  const key = TITLE_KEYS[raw]
  if (key) return T(key)
  const search = /^New match(es)? for "(.*)"$/.exec(raw)
  if (search) {
    const name = isolate(unquote(search[2]))
    return search[1] ? T('notif_text.title.saved_search_matches', { name }) : T('notif_text.title.saved_search_match', { name })
  }
  const report = /^Report "(.*)" is ready$/.exec(raw)
  if (report) return T('notif_text.title.report_ready', { name: isolate(unquote(report[1])) })
  const digest = type.startsWith('digest.') ? /^(\d+) new /.exec(raw) : null
  if (digest) return T('notif_text.title.digest', { count: Number(digest[1]), kind: notificationTypeLabel(type.slice('digest.'.length)) })
  return raw
}

type BodyRule = { type: RegExp; re: RegExp; text: (m: RegExpExecArray) => string }

// Scoped by type: a task's body is its title, and a task may be called anything.
const BODY_RULES: BodyRule[] = [
  {
    type: /^document\.uploaded$/,
    re: /^"(.*)" v(\d+) is ready\.$/,
    text: (m) => T('notif_text.body.document_ready', { file: isolate(unquote(m[1])), n: formatNumber(Number(m[2])) }),
  },
  {
    type: /^document\.shared$/,
    re: /^"(.*)" was shared via link\.$/,
    text: (m) => T('notif_text.body.shared_via_link', { file: isolate(unquote(m[1])) }),
  },
  {
    type: /^document\.shared$/,
    re: /^You sent a zero-trust view-only share to (.+)\.$/,
    text: (m) => T('notif_text.body.secure_share', { email: isolateLtr(m[1]) }),
  },
  {
    type: /\.shared$/,
    re: /^You now have permission to (\w+) this (\w+)\.$/,
    text: (m) => {
      const action = PERMISSION_ACTION[m[1]]
      const noun = PERMISSION_NOUN[m[2]]
      return action && noun ? T('notif_text.body.permission', { action: T(action), resource: T(noun) }) : m[0]
    },
  },
  {
    type: /^workflow\.step_assigned$/,
    re: /^You have a new workflow task: (.+)$/s,
    text: (m) => T('notif_text.body.workflow_task', { name: isolate(m[1]) }),
  },
  {
    type: /^workflow\.cancelled$/,
    re: /^"(.*)" v(\d+) was added during review, so its approval was cancelled\.$/,
    text: (m) => T('notif_text.body.approval_cancelled', { file: isolate(unquote(m[1])), n: formatNumber(Number(m[2])) }),
  },
  {
    type: /^task\.assigned$/,
    re: /^(.+) \(due (\d{4}-\d{2}-\d{2})\)$/s,
    text: (m) => T('notif_text.body.task_due', { title: isolate(m[1]), date: formatDate(m[2], { utc: true }) }),
  },
  {
    type: /^task\.due_soon$/,
    re: /^(.+) — due (\S+)$/s,
    text: (m) => T('notif_text.body.task_due_soon', { title: isolate(m[1]), date: formatDateTime(m[2]) }),
  },
  {
    type: /^signature\.requested$/,
    re: /^Please sign document (\S+)$/,
    text: (m) => T('notif_text.body.sign_document', { id: isolateLtr(m[1]) }),
  },
  {
    type: /^signature\.requested$/,
    re: /^Please sign "(.*)"\.$/,
    text: (m) => T('notif_text.body.sign_titled', { file: isolate(unquote(m[1])) }),
  },
  {
    type: /^signature\.cancelled$/,
    re: /^The signature request for "(.*)" was cancelled\.$/,
    text: (m) => T('notif_text.body.signature_cancelled', { file: isolate(unquote(m[1])) }),
  },
  {
    type: /^signature\.cancelled$/,
    re: /^A signature request was cancelled\.$/,
    text: () => T('notif_text.body.signature_cancelled_untitled'),
  },
  {
    type: /^saved_search_match$/,
    re: /^(\d+) new match(?:es)? in your saved search$/,
    text: (m) => T('notif_text.body.saved_search', { count: Number(m[1]) }),
  },
  {
    type: /^report_ready$/,
    re: /^(\d+) rows — open the report to view or export\.$/,
    text: (m) => T('notif_text.body.report_rows', { count: Number(m[1]) }),
  },
  {
    type: /^ocr_quality$/,
    re: /^Document (\S+) OCR scored ([\d.]+) \((\d+) pages need review\)\.$/,
    text: (m) => T('notif_text.body.ocr_poor', { id: isolateLtr(m[1]), score: isolateLtr(m[2]), count: Number(m[3]) }),
  },
  {
    type: /^compliance$/,
    re: /^Document (\S+) flagged with (\w+) compliance risk: (.*)$/s,
    text: (m) => {
      const risk = RISK[m[2]]
      return risk ? T('notif_text.body.compliance_flagged', { id: isolateLtr(m[1]), risk: T(risk), types: isolateLtr(m[3]) }) : m[0]
    },
  },
  {
    type: /^compliance$/,
    re: /^Redaction (\S+) on document (\S+) FAILED and was NOT applied — the document still contains the unredacted content\. Reason: (.*)$/s,
    text: (m) => T('notif_text.body.redaction_failed', { id: isolateLtr(m[2]), reason: isolateLtr(m[3]) }),
  },
]

function bodyText(type: string, raw: string): string {
  if (type.startsWith('digest.')) {
    // "• <title of each event>", then "…and 2 more" (summarizeDigest).
    const event = type.slice('digest.'.length)
    return raw
      .split('\n')
      .map((line) => {
        const more = /^…and (\d+) more$/.exec(line)
        if (more) return T('notif_text.body.digest_more', { count: Number(more[1]) })
        return line.startsWith('• ') ? `• ${titleText(event, line.slice(2))}` : line
      })
      .join('\n')
  }
  for (const rule of BODY_RULES) {
    if (!rule.type.test(type)) continue
    const m = rule.re.exec(raw)
    if (m) return rule.text(m)
  }
  return raw
}

/** The title and body of a notification in the reader's language, as far as they are known. */
export function notificationText(n: Pick<Notification, 'type' | 'title' | 'body'>): { title: string; body: string } {
  const type = n.type ?? ''
  return { title: titleText(type, n.title), body: n.body ? bodyText(type, n.body) : n.body }
}
