export const SCHEDULE_PRESETS = [
  { label: 'Every 5 minutes', cron: '*/5 * * * *' },
  { label: 'Every 15 minutes', cron: '*/15 * * * *' },
  { label: 'Every hour', cron: '0 * * * *' },
  { label: 'Every day at 8:00', cron: '0 8 * * *' },
  { label: 'Weekdays at 8:00', cron: '0 8 * * 1-5' },
  { label: 'Mondays at 9:00', cron: '0 9 * * 1' },
];

export function describeCron(cron) {
  return SCHEDULE_PRESETS.find((p) => p.cron === cron)?.label || `Cron: ${cron}`;
}
