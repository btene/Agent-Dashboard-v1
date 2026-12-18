// Maps whatever column names an export uses onto the normalized fields.
// Matching is case/space/punctuation-insensitive. Unknown columns are ignored
// (and reported), so a raw export with extra PII columns never leaks through.

const ALIASES = {
  sourceId: ['id', 'ticket_id', 'conversation_id', 'record_id', 'feedback_id', 'issue_id', 'review_id', 'response_id'],
  createdAt: ['created_at', 'created', 'date', 'timestamp', 'submitted_at', 'created_time', 'opened_at'],
  text: ['text', 'body', 'message', 'description', 'feedback', 'comment', 'content', 'review', 'response', 'summary'],
  title: ['title', 'subject'],
  source: ['source', 'channel'],
  url: ['url', 'link', 'source_url', 'permalink'],
  platform: ['platform', 'os', 'device_os', 'device'],
  plan: ['plan', 'tier', 'subscription', 'pricing_plan'],
  segment: ['segment', 'cohort', 'user_segment'],
  appVersion: ['app_version', 'version', 'build', 'client_version'],
  status: ['status', 'state', 'stage'],
  researchConsent: ['research_consent', 'consent', 'contact_ok', 'ok_to_contact'],
  userKey: ['user_key', 'user_id', 'customer_id', 'account_id', 'userid'],
};

const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

export function buildColumnMap(header, overrides = {}) {
  const byNorm = new Map(header.map((h) => [norm(h), h]));
  const map = {};
  for (const [field, aliases] of Object.entries(ALIASES)) {
    if (overrides[field]) { map[field] = overrides[field]; continue; }
    const hit = aliases.map(norm).find((a) => byNorm.has(a));
    if (hit) map[field] = byNorm.get(hit);
  }
  const used = new Set(Object.values(map));
  const ignored = header.filter((h) => !used.has(h));
  const missingRequired = ['sourceId', 'createdAt', 'text'].filter((f) => !map[f]);
  return { map, ignored, missingRequired };
}

export function applyColumnMap(record, map) {
  const out = {};
  for (const [field, col] of Object.entries(map)) out[field] = (record[col] ?? '').trim();
  return out;
}

const PLATFORM_WORDS = [
  ['mac', /\b(mac|macos|os ?x|darwin)\b/i],
  ['windows', /\b(win|windows|win32|win64)\b/i],
  ['ios', /\b(ios|iphone|ipad)\b/i],
  ['android', /\bandroid\b/i],
  ['web', /\b(web|browser|chrome extension)\b/i],
  ['linux', /\blinux\b/i],
];
export function normalizePlatform(v) {
  if (!v) return null;
  const hit = PLATFORM_WORDS.find(([, re]) => re.test(v));
  return hit ? hit[0] : null;
}

const STAGE_WORDS = [
  ['shipped', /\b(shipped|done|released|fixed|resolved|completed|closed[ -]?fixed)\b/i],
  ['wont_fix', /\b(won'?t ?fix|wontfix|declined|rejected|not planned|duplicate)\b/i],
  ['in_progress', /\b(in ?progress|started|building|in development|in review)\b/i],
  ['acknowledged', /\b(acknowledged|triaged|planned|backlog|under review|todo|to do|accepted)\b/i],
  ['new', /\b(new|open|unread|untriaged|pending|snoozed)\b/i],
];
export function normalizeStage(v) {
  if (!v) return 'new';
  const text = String(v).replace(/[_-]+/g, ' '); // "wont_fix", "in-progress"
  const hit = STAGE_WORDS.find(([, re]) => re.test(text));
  return hit ? hit[0] : 'new';
}

export function normalizeBool(v) {
  return /^(true|yes|y|1|opted[ _-]?in)$/i.test(String(v || '').trim());
}

export function normalizeDate(v) {
  if (!v) return null;
  const s = String(v).trim();
  const n = /^\d{10}(\d{3})?$/.test(s) ? Number(s.length === 10 ? s + '000' : s) : Date.parse(s);
  return Number.isFinite(n) ? new Date(n).toISOString() : null;
}
