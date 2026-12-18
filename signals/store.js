// Signal store: one JSON file, separate from the dashboard's db.json so user
// feedback never mixes with agent run data. Writes are atomic (tmp + rename).
// Lives under data/, which is git-ignored: raw signals are never committed.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export function signalsDir() {
  return path.resolve(process.env.SIGNALS_DIR || path.join(process.env.DATA_DIR || 'data', 'signals'));
}

export function loadStore(dir = signalsDir()) {
  const file = path.join(dir, 'signals.json');
  if (!fs.existsSync(file)) return { file, data: { version: 1, signals: [], runs: [] } };
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  data.signals ||= [];
  data.runs ||= [];
  return { file, data };
}

export function saveStore({ file, data }) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
  fs.renameSync(tmp, file);
}

/** Per-deployment salt for hashing user ids. SIGNALS_SALT wins; otherwise one is created once and kept. */
export function getSalt(dir = signalsDir(), { create = true } = {}) {
  if (process.env.SIGNALS_SALT) return process.env.SIGNALS_SALT;
  const file = path.join(dir, '.salt');
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  const salt = crypto.randomBytes(32).toString('hex');
  if (create) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, salt, { mode: 0o600 });
  }
  return salt;
}
