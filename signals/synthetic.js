// SYNTHETIC data generator for demos and tests. Nothing here is real user
// feedback, and none of it says anything about what Wispr Flow users want.
// The scenarios exist to exercise the pipeline: a big quiet cluster, a small
// loud one, a release regression, a reopened "shipped" fix, a churn-survey
// source, non-English text, praise, and miscellaneous noise.

function prng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const SCENARIOS = [
  { name: 'dictionary', users: 140, days: [0, 120], plans: { pro: 6, team: 3, free: 1 }, platforms: { mac: 6, windows: 4 }, segments: { 'power user': 2, '': 8 }, stages: { new: 6, acknowledged: 4 }, consent: 0.3,
    core: ['it keeps misspelling my coworkers\' names', 'our product acronyms come out wrong every time', 'technical terms get mangled and I have to fix them by hand', 'customer names are always wrong', 'jargon from my field never comes out right'],
    asks: ['please add a custom dictionary that actually learns', 'I want to teach it my vocabulary once', 'can it learn from my corrections?', ''] },
  { name: 'latency-regression', users: 90, days: [0, 24], plans: { pro: 7, free: 3 }, platforms: { windows: 8, mac: 2 }, versions: ['1.43.0'], stages: { new: 1 }, consent: 0.1,
    core: ['dictation is slow since the latest update', 'it takes 5 seconds before text appears after the update', 'since the last update there is a long delay before anything shows up', 'after the update it lags so much I stopped using it'],
    asks: ['it used to be instant', 'please fix this', 'faster to type now', ''] },
  { name: 'formatting-lists', users: 300, days: [0, 120], plans: { free: 6, pro: 4 }, platforms: { mac: 5, windows: 4, ios: 1 }, stages: { new: 9, acknowledged: 1 }, consent: 0.05,
    core: ['bullet points come out as one long sentence', 'numbered lists are not formatted', 'I wish lists were formatted as bullets', 'it would be nice if line breaks were kept for lists'],
    asks: ['minor thing', 'not a big deal but', 'small request', ''] },
  { name: 'on-device', users: 4, days: [0, 60], plans: { team: 1 }, platforms: { mac: 1 }, segments: { 'team admin': 1 }, stages: { new: 1 }, consent: 1,
    core: ['our IT department won\'t approve it until there is an on-device option', 'we can\'t roll it out until audio is processed locally for compliance', 'security review blocked us, we need offline mode for HIPAA'],
    asks: ['we would buy 200 seats', 'this blocks our whole team', ''] },
  { name: 'voice-edit', users: 60, days: [0, 120], skewRecent: 2.5, plans: { pro: 6, team: 2, free: 2 }, platforms: { mac: 7, windows: 3 }, segments: { 'power user': 5, '': 5 }, stages: { new: 7, acknowledged: 3 }, consent: 0.4,
    core: ['would love voice commands to edit what I just said', 'I want to say "delete that" instead of retyping', 'let me rewrite the last sentence by voice, like "make it more formal"', 'it would be great to select and replace words by voice'],
    asks: ['I have to go back to the keyboard to fix things', 'that would make it fully hands-free', ''] },
  { name: 'vscode-paste', users: 45, days: [0, 110], plans: { pro: 8, team: 2 }, platforms: { mac: 6, windows: 4 }, segments: { 'power user': 6, '': 4 }, stages: { shipped: 5, new: 5 }, reopen: true, consent: 0.3,
    core: ['it doesn\'t paste in the VS Code terminal, nothing happens', 'text doesn\'t paste in VS Code', 'not working in VS Code chat, the text disappears', 'nothing happens when I dictate into VS Code'],
    asks: ['I can\'t use it for coding prompts at all', 'I have to copy it from the history every time', ''] },
  { name: 'spanish', users: 35, days: [0, 120], plans: { free: 6, pro: 4 }, platforms: { android: 4, ios: 3, windows: 3 }, stages: { new: 1 }, consent: 0.2, spanishShare: 0.5,
    core: ['when I switch between English and Spanish it gets confused', 'it mangles Spanish words in the middle of English sentences', 'code-switching between languages breaks the transcription'],
    es: ['cuando cambio entre inglés y español no entiende nada y es muy frustrante', 'necesito que funcione mejor en español, siempre tengo que corregir todo', 'no reconoce las palabras en español cuando mezclo idiomas'],
    asks: ['I have to fix it every time', ''] },
  { name: 'linux', users: 25, days: [0, 120], plans: { pro: 5, free: 5 }, platforms: { mac: 5, windows: 5 }, stages: { wont_fix: 1 }, consent: 0.2,
    core: ['please add a Linux version', 'when will there be a Linux app?', 'I need Linux support for my work machine'],
    asks: ['I use it on Mac at home', ''] },
  { name: 'onboarding', users: 40, days: [0, 90], plans: { trial: 1 }, platforms: { mac: 8, windows: 2 }, segments: { 'never activated': 1 }, stages: { new: 1 }, consent: 0.1,
    core: ['setup was confusing, I couldn\'t figure out the accessibility permission and gave up', 'I couldn\'t get microphone access working during setup', 'the permissions step during install was confusing and I gave up'],
    asks: ['', 'maybe I will try again later'] },
  { name: 'cancel-price', users: 30, days: [0, 90], source: 'cancel_survey', plans: { pro: 1 }, platforms: { mac: 5, windows: 5 }, segments: { churned: 1 }, stages: { new: 1 }, consent: 0.2,
    core: ['too expensive for how often I use it', 'the subscription cost is too high for me', 'I don\'t dictate enough to justify the price'],
    asks: ['', 'would come back for a cheaper plan'] },
  { name: 'long-form', users: 20, days: [0, 120], plans: { pro: 1 }, platforms: { windows: 1, mac: 1 }, stages: { acknowledged: 1 }, consent: 0.5,
    core: ['it cuts off after a few minutes when I dictate long documents', 'long dictation stops after a time limit and I lose the end', 'I have RSI and can\'t type, but long recordings cut off'],
    asks: ['I have to restart every few paragraphs', ''] },
  { name: 'praise', users: 50, days: [0, 120], plans: { pro: 1 }, platforms: { mac: 1 }, stages: { new: 1 }, consent: 0.1,
    core: ['love it, works great for emails', 'game changer for my Slack messages', 'best dictation tool I have used, thank you so much'], asks: [''] },
  { name: 'misc', users: 15, days: [0, 120], plans: { free: 1, pro: 1 }, platforms: { mac: 1, windows: 1 }, stages: { new: 1 }, consent: 0.1,
    core: ['the hotkey conflicts with my screenshot shortcut', 'hotkey clashes with another shortcut on my keyboard', 'please add a dark theme to the hub', 'the hub window should support a dark theme', 'the history panel is hard to search', 'searching my history is painful'], asks: [''] },
];

const OPENERS = ['', 'Hi team, ', 'Hey, ', 'Quick feedback: ', 'Honestly ', 'FYI '];

function pick(r, weights) {
  const entries = Object.entries(weights);
  const total = entries.reduce((a, [, w]) => a + w, 0);
  let x = r() * total;
  for (const [k, w] of entries) { x -= w; if (x <= 0) return k; }
  return entries.at(-1)[0];
}
const choose = (r, arr) => arr[Math.floor(r() * arr.length)];
const csvField = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));

export function generateSyntheticCsv({ seed = 42, now = Date.parse('2026-12-18T00:00:00Z') } = {}) {
  const r = prng(seed);
  const rows = [];
  let n = 0;
  let userN = 0;
  const header = ['ticket_id', 'created_at', 'body', 'source', 'platform', 'plan', 'segment', 'app_version', 'status', 'research_consent', 'user_id', 'link'];
  for (const sc of SCENARIOS) {
    for (let u = 0; u < sc.users; u++) {
      const user = `syn-user-${++userN}`;
      let age = sc.days[0] + r() * (sc.days[1] - sc.days[0]);
      if (sc.skewRecent) age = sc.days[0] + Math.pow(r(), sc.skewRecent) * (sc.days[1] - sc.days[0]);
      const created = new Date(now - age * 86400_000 - 3600_000);
      let stage = pick(r, sc.stages);
      if (sc.reopen) stage = age > 40 ? 'shipped' : 'new';
      const es = sc.es && r() < (sc.spanishShare || 0);
      const core = es ? choose(r, sc.es) : choose(r, sc.core);
      const ask = es ? '' : choose(r, sc.asks);
      let text = `${es ? '' : choose(r, OPENERS)}${core}${ask ? '. ' + ask[0].toUpperCase() + ask.slice(1) : ''}.`;
      text = text[0].toUpperCase() + text.slice(1);
      const id = `SYN-${String(++n).padStart(4, '0')}`;
      const reports = r() < 0.04 ? 2 : 1; // a few users send the same report twice
      for (let k = 0; k < reports; k++) {
        const rid = k ? `${id}-b` : id;
        rows.push([rid, new Date(created.getTime() + k * 3600_000).toISOString(), k ? text + '!' : text, sc.source || 'support', pick(r, sc.platforms), pick(r, sc.plans),
          sc.segments ? pick(r, sc.segments) : '', sc.versions ? choose(r, sc.versions) : `1.${38 + Math.floor((120 - age) / 25)}.0`,
          stage, r() < sc.consent ? 'yes' : 'no', user, `https://support.example.com/t/${rid}`]);
      }
    }
  }
  rows.sort((a, b) => a[1].localeCompare(b[1]));
  return [header, ...rows].map((row) => row.map(csvField).join(',')).join('\n') + '\n';
}
