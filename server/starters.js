// Ready-made, real agents. Installed on first launch and available any time
// from the "Add starter agents" button (POST /api/v1/starter-agents).
// Monitor and feed agents work immediately with no keys. Claude agents need
// ANTHROPIC_API_KEY; until it's set the scheduler skips them instead of
// recording a failure every time.

export const STARTERS = [
  {
    starterId: 'website-monitor',
    name: 'Website Monitor',
    icon: '🩺',
    description: 'Checks your sites and APIs every 15 minutes and fails the run if any is down or slow. Edit the URL list to point at your own.',
    tags: ['ops'],
    runner: 'monitor',
    config: { urls: 'https://www.google.com\nhttps://api.github.com\nhttps://www.cloudflare.com', maxLatencyMs: 5000, timeoutMs: 10000 },
    inputPlaceholder: 'Optional: URLs to check just this once (one per line)',
    schedule: () => ({ enabled: true, cron: '*/15 * * * *', input: '' }),
  },
  {
    starterId: 'tech-news',
    name: 'Tech News Digest',
    icon: '📰',
    description: 'Pulls the top Hacker News stories every hour. Point it at any RSS feed: industry news, competitors\' blogs, job boards.',
    tags: ['research'],
    runner: 'feed',
    config: { url: 'https://hnrss.org/frontpage', maxItems: 10 },
    inputPlaceholder: 'Optional: a different feed URL for this run',
    schedule: () => ({ enabled: true, cron: '0 * * * *', input: '' }),
  },
  {
    starterId: 'research-assistant',
    name: 'Research Assistant',
    icon: '🔎',
    description: 'Researches any question on the live web with Claude and returns a sourced summary.',
    tags: ['research'],
    runner: 'claude',
    config: {
      model: 'claude-opus-5-5',
      effort: 'medium',
      webSearch: 'yes',
      maxTokens: 16000,
      systemPrompt: 'You are a research assistant. Search the web, then answer with a short summary, key findings as bullets, and a list of the sources you used (title + URL). Be specific and say when sources disagree.',
    },
    inputPlaceholder: 'e.g. What are the main competitors to Acme Corp and how do they price?',
    schedule: () => null,
  },
  {
    starterId: 'morning-briefing',
    name: 'Morning Briefing',
    icon: '☀️',
    description: 'Every weekday at 8:00 writes a short briefing on the news you care about. Edit the input to change the topics.',
    tags: ['research'],
    runner: 'claude',
    config: {
      model: 'claude-opus-5-5',
      effort: 'low',
      webSearch: 'yes',
      maxTokens: 8000,
      systemPrompt: 'You write a concise morning briefing. Search for news from the last 24 hours on the topics given. Output: 5–8 bullets, each one sentence with the source in brackets, then one line on what to watch today.',
    },
    defaultInput: 'AI and tech industry news, major product launches, and funding rounds.',
    inputPlaceholder: 'Topics to cover',
    schedule: () => ({ enabled: true, cron: '0 8 * * 1-5', input: '' }),
  },
  {
    starterId: 'email-drafter',
    name: 'Email Drafter',
    icon: '✉️',
    description: 'Turns rough notes into a clear, ready-to-send email.',
    tags: ['writing'],
    runner: 'claude',
    config: {
      model: 'claude-opus-5-5',
      effort: 'low',
      webSearch: 'no',
      maxTokens: 4000,
      systemPrompt: 'Turn the notes you are given into a professional, friendly email. Output a subject line, then the body. Keep it short and concrete; do not invent facts that are not in the notes.',
    },
    inputPlaceholder: 'Paste notes, e.g. "follow up w/ Sarah re: Q3 proposal, need answer by Fri"',
    schedule: () => null,
  },
  {
    starterId: 'external-example',
    name: 'My External Agent',
    icon: '🔗',
    description: 'Placeholder for an agent that runs elsewhere (n8n, Zapier, Make, a script). Rename it, then send each run to its report URL.',
    tags: ['external'],
    runner: 'external',
    config: {},
    schedule: () => null,
  },
];

/** Create any starter agents that don't exist yet. Returns the ones created. */
export function installStarters({ store, newToken, ids } = {}) {
  const existing = new Set(store.list('agents').map((a) => a.starterId).filter(Boolean));
  const now = new Date().toISOString();
  const created = [];
  for (const s of STARTERS) {
    if (existing.has(s.starterId) || (ids && !ids.includes(s.starterId))) continue;
    const { schedule, ...rest } = s;
    created.push(store.insert('agents', {
      id: store.newId('agt'),
      ...rest,
      config: { ...rest.config },
      schedule: schedule(),
      ingestToken: newToken(),
      createdAt: now,
      updatedAt: now,
    }));
  }
  return created;
}
