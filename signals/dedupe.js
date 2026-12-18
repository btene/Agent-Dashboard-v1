// Near-duplicate detection with MinHash + LSH banding over word 3-grams.
// A duplicate is *flagged* (duplicateOf) rather than deleted, so audits can
// see it. Two short, generic complaints from different users ("it's slow")
// are independent evidence, not duplicates — so different known users are
// never merged, and very short texts are only merged on exact match.
import crypto from 'node:crypto';

export const NEAR_DUP_THRESHOLD = 0.8;
const MIN_WORDS_FOR_FUZZY = 6;
const PERMS = 64;
const BANDS = 16; // 16 bands x 4 rows ≈ 50% catch at J=0.5, >99% at J=0.8
const ROWS = PERMS / BANDS;

const normalize = (t) => String(t).toLowerCase().replace(/\[[a-z]+\]/g, ' ').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

function shingles(text) {
  const w = normalize(text).split(' ').filter(Boolean);
  if (w.length < 3) return new Set(w.length ? [w.join(' ')] : []);
  const out = new Set();
  for (let i = 0; i + 2 < w.length; i++) out.add(`${w[i]} ${w[i + 1]} ${w[i + 2]}`);
  return out;
}

// One base hash per shingle (FNV-1a), then PERMS cheap universal hashes
// h_p(x) = (a_p * x + b_p) mod 2^31-1. Fixed coefficients keep results stable across runs.
const PRIME = 2147483647;
const COEF = Array.from({ length: PERMS }, (_, i) => [((i + 1) * 2654435761) % PRIME || 1, ((i + 7) * 40503) % PRIME]);
function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h % PRIME;
}
const mulmod = (a, b) => Number((BigInt(a) * BigInt(b)) % BigInt(PRIME));

function minhash(sh) {
  const sig = new Array(PERMS).fill(PRIME);
  for (const s of sh) {
    const x = fnv1a(s);
    for (let p = 0; p < PERMS; p++) {
      const v = (mulmod(COEF[p][0], x) + COEF[p][1]) % PRIME;
      if (v < sig[p]) sig[p] = v;
    }
  }
  return sig;
}

export function jaccard(a, b) {
  if (!a.size && !b.size) return 1;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

export function exactKey(text) {
  return crypto.createHash('sha256').update(normalize(text)).digest('hex').slice(0, 16);
}

/**
 * Build an index over already-stored signals, then call check() for each new
 * one in arrival order. Returns { duplicateOf, similarity, reason } or null.
 */
export function createDeduper(existing = []) {
  const exact = new Map();
  const buckets = new Map();
  const shingleById = new Map();
  const userById = new Map();

  function add(sig) {
    const key = exactKey(sig.text);
    if (!exact.has(key)) exact.set(key, []);
    exact.get(key).push(sig.id);
    userById.set(sig.id, sig.userKey || null);
    const sh = shingles(sig.text);
    if (normalize(sig.text).split(' ').length < MIN_WORDS_FOR_FUZZY) return;
    shingleById.set(sig.id, sh);
    const mh = minhash(sh);
    for (let b = 0; b < BANDS; b++) {
      const bk = b + ':' + mh.slice(b * ROWS, (b + 1) * ROWS).join(',');
      if (!buckets.has(bk)) buckets.set(bk, []);
      buckets.get(bk).push(sig.id);
    }
  }
  existing.forEach((s) => { if (!s.duplicateOf) add(s); });

  const sameUserOrUnknown = (a, b) => !a || !b || a === b;

  function check(sig) {
    const ex = (exact.get(exactKey(sig.text)) || []).find((id) => id !== sig.id && sameUserOrUnknown(userById.get(id), sig.userKey));
    if (ex) return { duplicateOf: ex, similarity: 1, reason: 'exact_text' };
    const words = normalize(sig.text).split(' ').length;
    if (words >= MIN_WORDS_FOR_FUZZY) {
      const sh = shingles(sig.text);
      const mh = minhash(sh);
      const cands = new Set();
      for (let b = 0; b < BANDS; b++) {
        for (const id of buckets.get(b + ':' + mh.slice(b * ROWS, (b + 1) * ROWS).join(',')) || []) cands.add(id);
      }
      let best = null;
      for (const id of cands) {
        if (id === sig.id || !sameUserOrUnknown(userById.get(id), sig.userKey)) continue;
        const j = jaccard(sh, shingleById.get(id));
        if (j >= NEAR_DUP_THRESHOLD && (!best || j > best.similarity)) best = { duplicateOf: id, similarity: Number(j.toFixed(3)), reason: 'near_text' };
      }
      if (best) return best;
    }
    add(sig);
    return null;
  }

  return { check };
}
