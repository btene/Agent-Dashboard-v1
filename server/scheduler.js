// Runs agents on their cron schedule. Each agent may have
//   schedule: { enabled: true, cron: '*/15 * * * *', input: '...' }
// Times are evaluated in SCHEDULE_TZ (e.g. "America/New_York") or the
// server's local time zone.
import { cronMatches, nextRun } from './cron.js';
import { commandRunnerEnabled } from './runners/command.js';

export const claudeConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

/** Why an agent can't run unattended right now, or null if it can. */
export function blockedReason(agent) {
  if (agent.runner === 'claude' && !claudeConfigured()) return 'Needs ANTHROPIC_API_KEY on the server';
  if (agent.runner === 'command' && !commandRunnerEnabled()) return 'Needs ALLOW_COMMAND_RUNNER=true on the server';
  if (agent.runner === 'external') return 'Runs outside the dashboard';
  return null;
}

export const scheduleTimeZone = () => process.env.SCHEDULE_TZ || Intl.DateTimeFormat().resolvedOptions().timeZone;

export function describeSchedule(agent, now = new Date()) {
  const s = agent.schedule;
  if (!s?.enabled || !s.cron) return null;
  try {
    return { ...s, timeZone: scheduleTimeZone(), blocked: blockedReason(agent), nextRunAt: nextRun(s.cron, now, scheduleTimeZone())?.toISOString() ?? null };
  } catch {
    return { ...s, timeZone: scheduleTimeZone(), nextRunAt: null };
  }
}

export function createScheduler({ store, runService, intervalMs = 15_000 }) {
  const lastFired = new Map(); // agentId -> minute key

  function tick(now = new Date()) {
    const minuteKey = Math.floor(now.getTime() / 60_000);
    const fired = [];
    for (const agent of store.list('agents')) {
      const s = agent.schedule;
      if (!s?.enabled || !s.cron || lastFired.get(agent.id) === minuteKey || blockedReason(agent)) continue;
      let due = false;
      try { due = cronMatches(s.cron, now, scheduleTimeZone()); } catch { continue; }
      if (!due) continue;
      lastFired.set(agent.id, minuteKey);
      // Don't pile up runs if the previous scheduled run is still going.
      const busy = store.list('runs').some((r) => r.agentId === agent.id && r.trigger === 'schedule' && runService.isActive(r.id));
      if (busy) continue;
      fired.push(runService.start(agent, { input: s.input || agent.defaultInput || '', trigger: 'schedule' }));
    }
    return fired;
  }

  let timer = null;
  return {
    tick,
    start() {
      timer ??= setInterval(() => tick(), intervalMs);
      timer.unref?.();
    },
    stop() { clearInterval(timer); timer = null; },
  };
}
