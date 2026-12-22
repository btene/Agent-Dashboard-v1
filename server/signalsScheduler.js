// Opt-in scheduler for the user-signal pipeline (separate from server/scheduler.js,
// which runs agents on cron), run inside the dashboard
// server. Off unless SIGNALS_SCHEDULE=on.
//
//   SIGNALS_REFRESH_HOUR=6   daily refresh (inbox -> ingest -> grade -> report) at/after this UTC hour
//   SIGNALS_DIGEST_DAY=1     weekly digest on this UTC weekday (0 = Sunday, 1 = Monday)
//   SIGNALS_DIGEST_WEBHOOK   optional; the digest is posted only when it alerts
//
// It checks every 10 minutes and records what it ran in data/signals/schedule.json,
// so a restart never runs a job twice on the same day. The same jobs can be run
// from cron instead: see signals/README.md.
import fs from 'node:fs';
import path from 'node:path';
import { runRefresh } from '../signals/refresh.js';
import { runDigest, notify } from '../signals/digest.js';
import { signalsDir } from '../signals/store.js';

export function createScheduler({ dir = signalsDir(), env = process.env, refresh = runRefresh, digest = runDigest, send = notify, log = console.log } = {}) {
  const stateFile = path.join(dir, 'schedule.json');
  const hour = Number(env.SIGNALS_REFRESH_HOUR ?? 6);
  const digestDay = Number(env.SIGNALS_DIGEST_DAY ?? 1);
  const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return {}; } };
  const writeState = (s) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(stateFile, JSON.stringify(s, null, 1)); };

  async function tick(now = Date.now()) {
    const d = new Date(now);
    const today = d.toISOString().slice(0, 10);
    const state = readState();
    const ran = [];
    if (d.getUTCHours() >= hour && state.lastRefresh !== today) {
      try {
        const r = refresh({ dir, now, log: (m) => log(`[signals] ${m}`) });
        state.lastRefresh = today; state.lastRefreshResult = r; ran.push('refresh');
      } catch (err) { state.lastRefreshError = { at: d.toISOString(), message: err.message }; log(`[signals] refresh failed: ${err.message}`); }
      writeState(state);
    }
    if (d.getUTCDay() === digestDay && d.getUTCHours() >= hour && state.lastRefresh === today && state.lastDigest !== today) {
      try {
        const out = digest({ dir, now });
        const sent = await send(out);
        state.lastDigest = today; state.lastDigestResult = { file: out.file, alert: out.digest.alert, notified: sent }; ran.push('digest');
        log(`[signals] digest ${out.file} (alert: ${out.digest.alert}; notified: ${sent.sent ? 'yes' : sent.reason})`);
      } catch (err) { state.lastDigestError = { at: d.toISOString(), message: err.message }; log(`[signals] digest failed: ${err.message}`); }
      writeState(state);
    }
    return ran;
  }

  let timer = null;
  return {
    tick,
    start(intervalMs = 10 * 60_000) {
      if (timer) return;
      log(`[signals] scheduler on: refresh daily from ${hour}:00 UTC, digest on weekday ${digestDay}`);
      tick().catch((e) => log(`[signals] ${e.message}`));
      timer = setInterval(() => tick().catch((e) => log(`[signals] ${e.message}`)), intervalMs);
      timer.unref?.();
    },
    stop() { clearInterval(timer); timer = null; },
  };
}
