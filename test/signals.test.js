import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseCsv } from '../signals/csv.js';
import { buildColumnMap, normalizeStage, normalizePlatform, normalizeDate } from '../signals/columns.js';
import { anonymizeText, hashUserKey, MAX_TEXT_CHARS } from '../signals/anonymize.js';
import { detectLanguage } from '../signals/language.js';
import { createDeduper } from '../signals/dedupe.js';
import { tag } from '../signals/tagger.js';
import { processRows, runIngest } from '../signals/pipeline.js';

const FIXTURE = new URL('./fixtures/signals-synthetic.csv', import.meta.url).pathname;
const NOW = Date.parse('2026-12-18T00:00:00Z');
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'signals-test-'));

test('csv: quotes, escaped quotes, embedded newlines, CRLF, BOM', () => {
  const { header, records } = parseCsv('\ufeffid,text\r\n1,"a, ""quoted""\nline"\r\n2,plain\r\n');
  assert.deepEqual(header, ['id', 'text']);
  assert.equal(records.length, 2);
  assert.equal(records[0].text, 'a, "quoted"\nline');
  assert.equal(records[1].__line, 3);
  assert.throws(() => parseCsv('id,text\n1,"unclosed'), /unbalanced/);
});

test('csv: sniffs tab and semicolon delimiters', () => {
  assert.equal(parseCsv('id\ttext\n1\thello').records[0].text, 'hello');
  assert.equal(parseCsv('id;text\n1;hello').records[0].text, 'hello');
});

test('columns: aliases map, unknown columns ignored, required reported', () => {
  const m = buildColumnMap(['Ticket ID', 'Created At', 'Body', 'Customer Email']);
  assert.equal(m.map.sourceId, 'Ticket ID');
  assert.equal(m.map.text, 'Body');
  assert.deepEqual(m.ignored, ['Customer Email']);
  assert.deepEqual(buildColumnMap(['foo']).missingRequired, ['sourceId', 'createdAt', 'text']);
  assert.equal(buildColumnMap(['id', 'date', 'x'], { text: 'x' }).map.text, 'x');
});

test('columns: stage, platform and date normalization', () => {
  assert.equal(normalizeStage('Won\'t fix'), 'wont_fix');
  assert.equal(normalizeStage('In Progress'), 'in_progress');
  assert.equal(normalizeStage('in_progress'), 'in_progress');
  assert.equal(normalizeStage('wont_fix'), 'wont_fix');
  assert.equal(normalizeStage('in-review'), 'in_progress');
  assert.equal(normalizeStage('Released'), 'shipped');
  assert.equal(normalizeStage('closed'), 'new'); // a closed support chat is not a shipped fix
  assert.equal(normalizeStage(''), 'new');
  assert.equal(normalizePlatform('macOS 15.1'), 'mac');
  assert.equal(normalizePlatform('iPhone 16'), 'ios');
  assert.equal(normalizePlatform('toaster'), null);
  assert.equal(normalizeDate('1767225600'), '2026-01-01T00:00:00.000Z');
  assert.equal(normalizeDate('garbage'), null);
});

test('anonymize: removes emails, phones, urls, handles, names; keeps meaning', () => {
  const r = anonymizeText('Hi Sarah,\nMy name is Priya Shah from Acme. Mail priya@acme.example, call +1 (415) 555-0134, see https://x.example/a?token=1 or ping @priya_s.\nThanks,\nJordan Lee');
  for (const leaked of ['Sarah', 'Priya', 'Shah', 'priya@', '555-0134', 'token=1', '@priya_s', 'Jordan', 'Lee']) {
    assert.ok(!r.text.includes(leaked), `leaked ${leaked}: ${r.text}`);
  }
  assert.deepEqual(r.redactions, ['email', 'handle', 'name', 'phone', 'url']);
  assert.match(r.text, /from Acme/);
});

test('anonymize: no false positives on ordinary sentences', () => {
  const r = anonymizeText('Version 1.43.0 since 2026-11-03 on build 20261103, about 6 seconds.');
  assert.equal(r.text, 'Version 1.43.0 since 2026-11-03 on build 20261103, about 6 seconds.');
  const plain = anonymizeText("I'm cancelling my subscription, it's too expensive.");
  assert.equal(plain.text, "I'm cancelling my subscription, it's too expensive.");
  assert.deepEqual(plain.redactions, []);
});

test('anonymize: long text is truncated (data minimization)', () => {
  const r = anonymizeText('word '.repeat(2000));
  assert.ok(r.truncated);
  assert.ok(r.text.length <= MAX_TEXT_CHARS + 4);
});

test('hashUserKey: stable per salt, different across salts, never raw', () => {
  const a = hashUserKey('User@Example.com', 's1');
  assert.equal(a, hashUserKey(' user@example.com ', 's1'));
  assert.notEqual(a, hashUserKey('user@example.com', 's2'));
  assert.ok(!a.includes('example'));
  assert.equal(hashUserKey('', 's1'), null);
  assert.throws(() => hashUserKey('x'));
});

test('language detection', () => {
  assert.equal(detectLanguage('The dictation is slow and it does not work in my terminal'), 'en');
  assert.equal(detectLanguage('Necesito que funcione mejor en español, cuando cambio de idioma no entiende'), 'es');
  assert.equal(detectLanguage("Je ne peux pas utiliser l'application dans le navigateur et c'est pas normal"), 'fr');
  assert.equal(detectLanguage('音声入力がとても遅いです。改善してください。'), 'ja');
  assert.equal(detectLanguage('slow'), 'und');
});

test('dedupe: near-identical from same user flagged; short generic texts from different users are not', () => {
  const d = createDeduper([]);
  const base = { text: 'Dictation is slow since the latest update, it takes six seconds in Slack', userKey: 'u1', id: 'a' };
  assert.equal(d.check(base), null);
  const near = d.check({ ...base, id: 'b', text: base.text + '!!' });
  assert.equal(near.duplicateOf, 'a');
  assert.equal(d.check({ ...base, id: 'c', userKey: 'u2' }), null, 'different user = independent report');
  assert.equal(d.check({ id: 'd', text: 'it is slow', userKey: 'u3' }), null);
  assert.equal(d.check({ id: 'e', text: 'it is slow', userKey: 'u4' }), null);
  assert.equal(d.check({ id: 'f', text: 'It is slow!', userKey: 'u4' }).reason, 'exact_text');
});

test('tagger: categories, kind and severity on representative cases', () => {
  const cases = [
    ['Doesn\'t paste in VS Code terminal, nothing happens. Can\'t use it for coding.', { pain: 'app_compatibility', kind: 'bug', severity: 'blocker', jtbd: 'write_code_prompts' }],
    ['Please add a custom dictionary, it misspells my coworkers\' names every time', { pain: 'personalization', severity: 'heavy' }],
    ['Would love voice commands like "delete that" or "make it more formal"', { pain: 'editing_commands', kind: 'missing_capability' }],
    ['Our IT team won\'t approve it until there is an on-device option', { pain: 'privacy', kind: 'missing_capability', severity: 'blocker' }],
    ['Love it, works great', { pain: 'other', kind: 'praise', severity: 'annoyance' }],
  ];
  for (const [text, want] of cases) {
    const t = tag({ text });
    if (want.pain) assert.ok(t.pain.includes(want.pain), `${text} -> ${t.pain}`);
    for (const k of ['kind', 'severity', 'jtbd']) if (want[k]) assert.equal(t[k], want[k], `${k} for: ${text}`);
    assert.ok(t.evidence.length || t.pain[0] === 'other');
  }
});

test('pipeline: every row is accounted for at every step', () => {
  const { header, records } = parseCsv(fs.readFileSync(FIXTURE, 'utf8'));
  const r = processRows({ header, records, salt: 'test', source: 'zendesk', now: NOW, synthetic: true });
  for (const s of r.log) {
    const dropped = Object.values(s.dropped || {}).reduce((a, b) => a + b, 0);
    assert.equal(s.in, s.out + dropped, `step ${s.step} leaks rows`);
  }
  const byStep = Object.fromEntries(r.log.map((s) => [s.step, s]));
  assert.deepEqual(byStep.validate.dropped, { empty_text: 1, invalid_date: 1, future_date: 1, missing_id: 1 });
  assert.equal(byStep.dedupe_ids.dropped.duplicate_id_in_file, 1);
  assert.equal(r.signals.length, 15);
  assert.equal(r.signals.filter((s) => s.duplicateOf).length, 1);
  assert.match(byStep.map_columns.note, /customer_email/);
});

test('pipeline: output carries no raw identifiers', () => {
  const { header, records } = parseCsv(fs.readFileSync(FIXTURE, 'utf8'));
  const r = processRows({ header, records, salt: 'test', now: NOW });
  const blob = JSON.stringify(r.signals);
  for (const leaked of ['@example.com', 'acme.example', 'Jordan', 'Priya', 'Sarah', '555-0134', 'user-101', 'priyashah']) {
    assert.ok(!blob.includes(leaked), `leaked ${leaked}`);
  }
  const s1 = r.signals.find((s) => s.sourceId === 'S-001');
  assert.equal(s1.platform, 'mac');
  assert.equal(s1.researchConsent, true);
  assert.equal(s1.url, 'https://support.example.com/t/S-001');
  assert.match(s1.userKey, /^u_[0-9a-f]{16}$/);
});

test('runIngest: dry run writes nothing; real run is idempotent; changed rows update', () => {
  const dir = tmpDir();
  const dry = runIngest({ file: FIXTURE, source: 'zendesk', dryRun: true, dir, now: NOW });
  assert.equal(dry.run.inserted, 15);
  assert.equal(fs.existsSync(path.join(dir, 'signals.json')), false);
  assert.equal(fs.existsSync(path.join(dir, '.salt')), false);

  const first = runIngest({ file: FIXTURE, source: 'zendesk', dir, now: NOW });
  assert.equal(first.run.inserted, 15);
  assert.equal(first.run.synthetic, true);
  const second = runIngest({ file: FIXTURE, source: 'zendesk', dir, now: NOW + 1000 });
  assert.equal(second.run.inserted, 0);
  assert.equal(second.run.updated, 0);
  assert.equal(second.run.steps.find((s) => s.step === 'skip_unchanged').dropped.unchanged, 15);
  const stored = JSON.parse(fs.readFileSync(path.join(dir, 'signals.json'), 'utf8'));
  assert.equal(stored.signals.length, 15);
  assert.equal(stored.runs.length, 2);

  // a status change in the source updates the record in place
  const edited = path.join(dir, 'signals-synthetic-edited.csv');
  fs.writeFileSync(edited, fs.readFileSync(FIXTURE, 'utf8').replace('S-002,2026-11-03T11:00:00Z,,Dictation', 'S-002,2026-11-03T11:00:00Z,,Dictation').replace(/(S-002,[^\n]*),new,/, '$1,shipped,'));
  const third = runIngest({ file: edited, source: 'zendesk', dir, now: NOW + 2000 });
  assert.equal(third.run.updated, 1);
  const after = JSON.parse(fs.readFileSync(path.join(dir, 'signals.json'), 'utf8'));
  const s2 = after.signals.find((s) => s.sourceId === 'S-002');
  assert.equal(s2.stage, 'shipped');
  assert.equal(s2.firstIngestedAt, new Date(NOW).toISOString());
  assert.equal(after.signals.length, 15);
});

test('runIngest: missing required columns fails loudly with guidance', () => {
  const dir = tmpDir();
  const f = path.join(dir, 'bad.csv');
  fs.writeFileSync(f, 'foo,bar\n1,2\n');
  assert.throws(() => runIngest({ file: f, dir }), /Missing required column.*--map/);
});
