// Anonymize-by-default. Removes direct identifiers from free text and hashes
// user ids. This is a best-effort regex pass, not a guarantee: anything that
// reaches a dashboard is additionally limited to short excerpts, and exports
// should be stripped at the source where possible.
import crypto from 'node:crypto';

export const MAX_TEXT_CHARS = 2000; // data minimization: enough to cluster, not a full transcript

const RULES = [
  ['email', /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]'],
  ['url', /\bhttps?:\/\/[^\s)>\]]+/gi, '[url]'],
  ['ip', /\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[ip]'],
  ['card', /\b(?:\d[ -]?){13,19}\b/g, '[number]'],
  ['phone', /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\b\d{2,4}[\s.-])\d{3,4}[\s.-]\d{3,4}\b/g, '[phone]'],
  ['handle', /(^|\s)@[A-Za-z0-9_]{2,30}\b/g, '$1[handle]'],
];

const NAME = "[A-Z][a-z'’-]+(?:\\s+[A-Z][a-z'’-]+){0,2}";
const NAME_RULES = [
  // "Hi Sarah," / "Hello John Smith -"
  [new RegExp(`\\b([Hh]i|[Hh]ello|[Hh]ey|[Dd]ear)\\s+${NAME}(?=\\s*[,!:\\-\\n])`, 'g'), '$1 [name]'],
  // Case-sensitive on purpose: the name must be capitalized, so "I'm cancelling" is left alone.
  [new RegExp(`\\b([Mm]y name is|[Tt]his is|I am|I'm|I’m)\\s+${NAME}(?=\\s*(?:[,.!\\n]|from\\b|and\\b|$))`, 'g'), '$1 [name]'],
  // sign-offs: "Thanks,\nJohn" / "Best regards, Jane Doe"
  [new RegExp(`\\b([Tt]hanks|[Tt]hank you|[Cc]heers|[Bb]est|[Rr]egards|[Bb]est regards|[Kk]ind regards|[Ss]incerely)\\s*,?\\s*\\n?\\s*${NAME}\\s*$`, 'g'), '$1, [name]'],
];

const BOILERPLATE = [
  /\n?sent from my (iphone|ipad|android|phone|mobile)[^\n]*/gi,
  /\n?get outlook for (ios|android)[^\n]*/gi,
];

export function anonymizeText(input) {
  let text = String(input ?? '');
  const redactions = new Set();
  for (const re of BOILERPLATE) text = text.replace(re, '');
  for (const [kind, re, repl] of RULES) {
    text = text.replace(re, (...m) => { redactions.add(kind); return repl.replace('$1', m[1] ?? ''); });
  }
  for (const [re, repl] of NAME_RULES) {
    text = text.replace(re, (...m) => { redactions.add('name'); return repl.replace('$1', m[1]); });
  }
  text = text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  let truncated = false;
  if (text.length > MAX_TEXT_CHARS) { text = text.slice(0, MAX_TEXT_CHARS) + ' […]'; truncated = true; }
  return { text, redactions: [...redactions].sort(), truncated };
}

/** Salted, truncated hash: stable within one deployment, not reversible or joinable elsewhere. */
export function hashUserKey(raw, salt) {
  if (!raw) return null;
  if (!salt) throw new Error('hashUserKey needs a salt');
  return 'u_' + crypto.createHmac('sha256', salt).update(String(raw).trim().toLowerCase()).digest('hex').slice(0, 16);
}
