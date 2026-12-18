// Research call list: for each top open opportunity, which user segment to
// interview and five questions designed to validate or kill it.
//
// Recruitment rule: only users who consented to research contact, reached
// through that consented channel. This list names segments and counts — never
// individuals — and it is the research team's job to contact people through
// the consent system, not this tool's.

// Per category: the job phrase, the problem phrase, a category-specific probe,
// and what evidence would kill the opportunity.
const FRAMES = {
  accuracy: { job: 'dictate something important', problem: 'the words came out wrong', probe: 'Which words or situations go wrong most: names, jargon, accents, noise?', kill: 'errors are rare or cheap to fix and nobody changed their behavior because of them' },
  latency: { job: 'dictate a quick message', problem: 'you waited for the text to appear', probe: 'At what delay do you give up and type instead?', kill: 'delays are tolerated and do not change how often people dictate' },
  formatting: { job: 'dictate something with structure (a list, steps, paragraphs)', problem: 'the formatting came out wrong', probe: 'Show me something you reformatted by hand this week.', kill: 'people fix formatting in seconds and do not mind' },
  personalization: { job: 'dictate names, product terms or jargon', problem: 'it got those words wrong', probe: 'Which words would you teach it first, and how many are there?', kill: 'the problem words are few and a simple word list already solves it' },
  app_compatibility: { job: 'dictate into the app you use most', problem: 'the text did not land where you expected', probe: 'Which apps do you avoid dictating into, and what do you do instead?', kill: 'the failing app is rarely used for dictation or there is an easy workaround people are happy with' },
  privacy: { job: 'get Wispr approved for your team', problem: 'privacy or compliance blocked it', probe: 'What exactly would your security review need to see to approve it?', kill: 'the requirement is a paperwork answer (documentation, DPA) rather than a product change' },
  pricing: { job: 'decide whether Wispr is worth paying for', problem: 'the price did not feel worth it', probe: 'How many times a day do you dictate, and what would make that number go up?', kill: 'low usage, not price, is the real reason, so a cheaper plan would not change retention' },
  onboarding: { job: 'get Wispr working for the first time', problem: 'setup got in the way', probe: 'Walk me through setup again while I watch; where do you hesitate?', kill: 'people who get stuck would not have kept using it anyway' },
  platform_gaps: { job: 'dictate on the device you work on', problem: 'Wispr is not available there', probe: 'What share of your writing happens on that device?', kill: 'the device accounts for little of their writing or another tool already covers it' },
  editing_commands: { job: 'fix or change something you just dictated', problem: 'you had to go back to the keyboard', probe: 'Show me the last edit you made to dictated text. Could you have said it?', kill: 'edits are rare or faster by keyboard, so voice editing would go unused' },
  long_form: { job: 'dictate something long (a document, a long email)', problem: 'the dictation was cut off or hard to manage', probe: 'How long are your longest dictations, and what do you do when one fails?', kill: 'long dictations are rare for this segment' },
  meetings: { job: 'capture what was said in a meeting', problem: 'Wispr did not cover it', probe: 'What do you use for meeting notes today, and what is missing?', kill: 'their current meeting tool is good enough and they would not switch' },
  accessibility: { job: 'use your computer without typing', problem: 'Wispr fell short for your needs', probe: 'What tasks still force you to use a keyboard or mouse?', kill: 'needs are met by OS accessibility tools they already use' },
  multilingual: { job: 'dictate in your language or mix languages', problem: 'it got the language wrong', probe: 'How often do you switch languages within one message?', kill: 'mixed-language dictation is rare and single-language mode already works' },
  other: { job: 'use Wispr in your normal day', problem: 'this issue came up', probe: 'How often does this happen, and what does it stop you from doing?', kill: 'the issue is rare and does not change how much they use Wispr' },
};

const top = (counts, exclude = ['unknown', '']) => Object.entries(counts || {}).filter(([k]) => !exclude.includes(k)).sort((a, b) => b[1] - a[1]);

export function segmentFor(o) {
  const parts = [];
  const seg = top(o.segments)[0];
  const plan = top(o.plans)[0];
  const platform = top(o.platforms)[0];
  if (seg && seg[1] / o.evidence.reports >= 0.3) parts.push(seg[0]);
  if (plan && plan[1] / o.evidence.reports >= 0.4) parts.push(`${plan[0]} plan`);
  if (platform && platform[1] / o.evidence.reports >= 0.5) parts.push(`on ${platform[0]}`);
  const lang = top(o.languages, ['und', 'en'])[0];
  if (lang) parts.push(`including ${lang[0]} speakers`);
  return parts.length ? `Users who reported this — ${parts.join(', ')}` : 'Users who reported this (no dominant segment in the data)';
}

export function buildResearchList(result, { limit = 5 } = {}) {
  const open = result.opportunities.filter((o) => o.open).slice(0, limit);
  return open.map((o) => {
    const f = FRAMES[o.category] || FRAMES.other;
    const consented = o.consentedForResearch;
    return {
      opportunityId: o.id,
      rank: o.rank,
      label: o.label,
      grade: `${o.grade.letter} ${o.grade.total}`,
      segment: segmentFor(o),
      recruit: consented
        ? `${consented} of ${o.evidence.reports} reporters consented to research contact. Recruit only through that consented channel; aim for 5–8 interviews.`
        : 'No reporter consented to research contact. Do not contact them. Recruit look-alike users through the in-app research opt-in.',
      hypothesis: `"${o.label}" is a real, recurring obstacle when these users try to ${f.job.replace(/\byour\b/g, 'their').replace(/\byou\b/g, 'they')}, and fixing it would make them dictate more or stay.`,
      validateIf: 'Most interviewees describe a recent, specific instance unprompted, it costs them real time or makes them avoid dictation, and their workaround is clearly worse than a fix.',
      killIf: `Interviews show ${f.kill}.`,
      questions: [
        `Tell me about the last time you tried to ${f.job} and ${f.problem}. What happened, step by step?`,
        'How often does that happen in a normal week, and what did it cost you that time (time, a redo, giving up)?',
        'What did you do instead, and how well does that workaround work for you?',
        f.probe,
        'If this were fixed tomorrow, what would you do differently? Would you dictate more, and where?',
      ],
    };
  });
}
