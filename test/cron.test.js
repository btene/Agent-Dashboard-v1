import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCron, cronMatches, nextRun } from '../server/cron.js';

const at = (iso) => new Date(iso);

test('parses common expressions', () => {
  assert.deepEqual([...parseCron('*/15 * * * *').minute], [0, 15, 30, 45]);
  assert.deepEqual([...parseCron('0 8 * * 1-5').dow], [1, 2, 3, 4, 5]);
  assert.deepEqual([...parseCron('0 9 * * 7').dow], [0]);
  assert.throws(() => parseCron('61 * * * *'));
  assert.throws(() => parseCron('* * *'));
  assert.throws(() => parseCron('abc * * * *'));
});

test('matches in a given time zone', () => {
  // 2026-12-21 is a Monday. 13:00 UTC = 08:00 in New York.
  assert.equal(cronMatches('0 8 * * 1-5', at('2026-12-21T13:00:00Z'), 'America/New_York'), true);
  assert.equal(cronMatches('0 8 * * 1-5', at('2026-12-21T13:00:00Z'), 'UTC'), false);
  assert.equal(cronMatches('0 8 * * 1-5', at('2026-12-20T13:00:00Z'), 'America/New_York'), false); // Sunday
});

test('day-of-month and day-of-week use OR when both are set', () => {
  // 1st of month OR Friday
  assert.equal(cronMatches('0 0 1 * 5', at('2026-12-01T00:00:00Z'), 'UTC'), true); // Tuesday the 1st
  assert.equal(cronMatches('0 0 1 * 5', at('2026-12-04T00:00:00Z'), 'UTC'), true); // Friday
  assert.equal(cronMatches('0 0 1 * 5', at('2026-12-03T00:00:00Z'), 'UTC'), false);
});

test('nextRun finds the next matching minute', () => {
  assert.equal(nextRun('*/15 * * * *', at('2026-12-21T10:07:30Z'), 'UTC').toISOString(), '2026-12-21T10:15:00.000Z');
  assert.equal(nextRun('0 8 * * 1-5', at('2026-12-19T09:00:00Z'), 'UTC').toISOString(), '2026-12-21T08:00:00.000Z');
});
