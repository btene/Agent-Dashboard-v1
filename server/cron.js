// Minimal 5-field cron: "minute hour day-of-month month day-of-week".
// Supports *, numbers, ranges (1-5), lists (1,15), and steps (*/15, 0-30/5).
const FIELDS = [
  { name: 'minute', min: 0, max: 59 },
  { name: 'hour', min: 0, max: 23 },
  { name: 'day of month', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12 },
  { name: 'day of week', min: 0, max: 7 }, // 0 and 7 are both Sunday
];

function parseField(expr, { name, min, max }) {
  const values = new Set();
  for (const part of expr.split(',')) {
    const m = part.match(/^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/);
    if (!m) throw new Error(`Invalid ${name} "${part}"`);
    let [lo, hi] = m[1] === '*' ? [min, max] : m[1].split('-').map(Number);
    if (hi === undefined) hi = m[2] ? max : lo;
    const step = m[2] ? Number(m[2]) : 1;
    if (lo < min || hi > max || lo > hi || step < 1) throw new Error(`${name} out of range in "${part}"`);
    for (let v = lo; v <= hi; v += step) values.add(name === 'day of week' && v === 7 ? 0 : v);
  }
  return values;
}

export function parseCron(expr) {
  const parts = String(expr || '').trim().split(/\s+/);
  if (parts.length !== 5) throw new Error('Cron needs 5 fields: minute hour day-of-month month day-of-week');
  const [minute, hour, dom, month, dow] = parts.map((p, i) => parseField(p, FIELDS[i]));
  return { minute, hour, dom, month, dow, domAny: parts[2] === '*', dowAny: parts[4] === '*' };
}

/** Calendar fields of `date` in `timeZone` (default: the server's zone). */
export function zonedParts(date, timeZone) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', minute: 'numeric', hour: 'numeric', day: 'numeric', month: 'numeric', weekday: 'short',
  });
  const p = Object.fromEntries(fmt.formatToParts(date).map((x) => [x.type, x.value]));
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  return { minute: Number(p.minute), hour: Number(p.hour), dom: Number(p.day), month: Number(p.month), dow };
}

export function cronMatches(cron, date, timeZone) {
  const c = typeof cron === 'string' ? parseCron(cron) : cron;
  const t = zonedParts(date, timeZone);
  if (!c.minute.has(t.minute) || !c.hour.has(t.hour) || !c.month.has(t.month)) return false;
  // Standard cron: if both day fields are restricted, either may match.
  if (!c.domAny && !c.dowAny) return c.dom.has(t.dom) || c.dow.has(t.dow);
  return c.dom.has(t.dom) && c.dow.has(t.dow);
}

/** Next matching minute strictly after `from`, or null within ~1 year. */
export function nextRun(cron, from = new Date(), timeZone) {
  const c = parseCron(cron);
  const d = new Date(from);
  d.setSeconds(0, 0);
  for (let i = 0; i < 366 * 24 * 60; i++) {
    d.setTime(d.getTime() + 60_000);
    if (cronMatches(c, d, timeZone)) return d;
  }
  return null;
}
