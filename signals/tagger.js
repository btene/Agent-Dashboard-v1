// Rule-based tagger (baseline). Transparent and deterministic so the eval set
// has something stable to measure against; an LLM tagger can later implement
// the same `tag(signal) -> tags` interface and be compared on the same eval.
//
// Every tag carries the rule ids that fired (`evidence`) so a reviewer can see
// why an item landed where it did.

export const TAGGER_VERSION = 'rules-v1';

// [category, ruleId, regex]. A signal can have several pain categories.
const PAIN_RULES = [
  ['accuracy', 'acc.words', /\b(mis(?:-|\s)?(?:hear|heard|transcrib\w*|spell\w*)|wrong words?|inaccura\w*|accuracy|transcription (?:is|was) (?:wrong|bad|off)|gets? (?:it|words?) wrong|garbled|hallucinat\w*|made[- ]up words|doesn'?t understand)\b/i],
  ['accuracy', 'acc.accent', /\b(accent|mumbl\w*|noisy|background noise|soft[- ]spoken|stutter\w*)\b/i],
  ['latency', 'lat.slow', /\b(slow|lag\w*|latency|delay\w*|takes (?:forever|ages|too long|\d+ ?(?:s|sec|seconds))|wait(?:ing)? (?:for|forever)|spinn\w*|hangs?|stuck (?:on|at) (?:processing|transcribing))\b/i],
  ['formatting', 'fmt.punct', /\b(punctuat\w*|capitali[sz]\w*|formatting|format(?:s|ted)?|bullet(?: point)?s?|line breaks?|new ?lines?|paragraphs?|numbered list|markdown|emoji)\b/i],
  ['personalization', 'per.dict', /\b(dictionary|vocabulary|custom words?|jargon|acronyms?|(?:my|our|their|people'?s|customers?'?|clients?'?|coworkers?'?|colleagues?'?|team'?s?) names|names? (?:wrong|misspelled)|proper nouns?|spells? (?:my|our) (?:name|company)|technical terms?|learn(?:s|ing)? (?:my|from)|my (?:writing )?style|tone|snippets?)\b/i],
  ['app_compatibility', 'app.compat', /\b(doesn'?t (?:work|paste|type) in|not working in|won'?t (?:paste|type|insert)|compatib\w*|(?:in|into|with) (?:slack|gmail|outlook|notion|vs ?code|cursor|terminal|word|google docs|excel|teams|chrome|safari|figma|linear|jira|obsidian|discord|whatsapp|imessage)|text field|cursor position|paste(?:s|d)? (?:in the wrong|twice|nothing))\b/i],
  ['privacy', 'priv', /\b(privacy|private|data (?:retention|storage)|stor(?:e|es|ing) my (?:audio|voice|data)|on[- ]device|offline|local(?:ly)? (?:model|processing)|hipaa|gdpr|soc ?2|security review|confidential|it (?:team|department) (?:won'?t|blocked)|compliance|encrypt\w*)\b/i],
  ['pricing', 'price', /\b(pric\w*|too expensive|expensive|subscription|cost|per month|\$\d+|refund|billing|charged|free (?:tier|plan|version)|word limit|paywall|discount)\b/i],
  ['onboarding', 'onb', /\b(onboarding|set ?up|setup|install\w*|permissions?|accessibility permission|microphone access|getting started|couldn'?t figure out|confus\w*|how do i|tutorial|first (?:time|day)|sign(?:ing)? in|log(?:ging)? in|activation)\b/i],
  ['platform_gaps', 'plat', /\b((?:no|need|want|wish|when will|please (?:add|make|build)|waiting for)\b.{0,30}\b(?:linux|android|ipad|chromebook|web (?:app|version)|browser extension|windows arm|apple watch|vision pro)|(?:linux|android|chromebook) (?:version|app|support))\b/i],
  ['editing_commands', 'edit.cmd', /\b(voice commands?|command mode|edit(?:ing)? by voice|(?:delete|undo|select|rewrite|replace|scratch) (?:that|the last|this)|make (?:it|this) (?:shorter|longer|more formal|friendlier)|rephrase|rewrite|(?:select|replace|fix|change) (?:and replace )?(?:the )?words? by voice|by voice|navigate|control my (?:computer|mac)|hands[- ]free)\b/i],
  ['long_form', 'long', /\b(long[- ]form|long (?:dictation|recording|document|email)s?|essay|chapter|book|article|minutes? long|cuts? off|time ?limit|stops? after|max(?:imum)? length|(?:\d+|several|multiple) paragraphs)\b/i],
  ['meetings', 'meet', /\b(meetings?|notetaker|note[- ]taker|zoom|google meet|teams call|(?:sales|client|team|video|customer) calls?|transcribe (?:a |the )?(?:call|meeting|conversation)|speaker (?:labels?|diari\w*)|action items|recap)\b/i],
  ['accessibility', 'a11y', /\b(rsi|carpal tunnel|tendonitis|disabilit\w*|injur\w*|can'?t type|unable to type|dyslexi\w*|adhd|chronic pain|arthritis|motor impair\w*|blind|low vision|screen reader|accessib(?:le|ility) needs?)\b/i],
  ['multilingual', 'lang', /\b(multilingual|bilingual|language(?:s)?|switch(?:ing)? between (?:languages|english)|code[- ]switch\w*|translat\w*|español|espanol|inglés|idioma|langue|sprache|spanish|french|german|portuguese|hindi|mandarin|chinese|japanese|korean|arabic|hebrew|russian|italian|dutch|polish|turkish|tagalog|non[- ]english)\b/i],
];

const KIND_RULES = [
  ['bug', 'kind.bug', /\b(bug|crash\w*|broken|stopped working|doesn'?t work|not working|error|fails?|failed|freez\w*|glitch\w*|regress\w*|nothing happens|cuts? off|since (?:the )?(?:last |latest )?update|after (?:the )?update|used to work|keeps? (?:\w+ing)|randomly)\b/i],
  ['missing_capability', 'kind.missing', /\b(please add|feature request|would love|wish (?:it|there|you)|it would be (?:great|nice|amazing)|can you add|any plans|support for|ability to|option to|let me|allow (?:me|us)|need(?:s)? (?:a|an|to be able)|until there(?:'s| is)|(?:won'?t|can'?t) (?:approve|adopt|roll it out) until)\b/i],
  ['unsupported_workflow', 'kind.workflow', /\b(i (?:use|need) (?:it|flow|wispr) (?:for|to)|my workflow|workaround|have to (?:copy|switch|retype|re-?type|go back)|instead i|end up|so i can'?t use it for|whole (?:email|document|meeting)|end[- ]to[- ]end|across apps)\b/i],
  ['praise', 'kind.praise', /\b(love (?:it|flow|wispr|this)|amazing|game ?changer|life ?saver|best (?:app|tool|dictation)|thank you so much|works (?:great|perfectly))\b/i],
];

const SEVERITY_RULES = [
  ['blocker', 'sev.blocker', /\b(can'?t use|cannot use|unusable|doesn'?t work at all|nothing happens|won'?t (?:start|open|launch|record)|crash\w*|stopped working|completely broken|no output|lost (?:my|the|all)|deleted my|blocked|cancel(?:l?ing|led)? (?:my )?subscription|uninstall\w*|switching to|refund|stopped using|stop using|gave up|give up|won'?t approve|can'?t roll (?:it )?out)\b/i],
  ['heavy', 'sev.heavy', /\b(every time|always|constantly|have to (?:fix|edit|correct|retype|re-?type)|spend (?:more )?time (?:fixing|editing|correcting)|faster to type|half (?:the|of)|most of|keeps? (?:\w+ing)|so many (?:errors|mistakes)|frustra\w*|unreliable)\b/i],
];

// Order matters: the first match wins, most specific job first.
const JTBD_RULES = [
  ['hands_free_access', /\b(rsi|injur\w*|can'?t type|disabilit\w*|hands[- ]free|carpal tunnel)\b/i],
  ['capture_meetings', /\b(meetings?|zoom|notetaker|note[- ]taker)\b/i],
  ['write_code_prompts', /\b(code|coding|cursor|vs ?code|terminal|prompts?|claude|chatgpt|copilot|ide)\b/i],
  ['write_email', /\b(e-?mails?|gmail|outlook|inbox|repl(?:y|ies))\b/i],
  ['write_messages', /\b(slack|teams|messages?|chat|text(?:ing)?|imessage|whatsapp|discord)\b/i],
  ['write_documents', /\b(docs?|documents?|notion|word|essays?|articles?|reports?|books?|notes)\b/i],
];

const firstMatch = (rules, text) => rules.find(([, , re]) => re.test(text));

export function tag(signal) {
  const text = `${signal.title ? signal.title + '. ' : ''}${signal.text}`;
  const evidence = [];

  const pain = [];
  for (const [cat, id, re] of PAIN_RULES) {
    if (re.test(text) && !pain.includes(cat)) { pain.push(cat); evidence.push(id); }
  }
  if (!pain.length) pain.push('other');

  let kind = 'unclear';
  const k = firstMatch(KIND_RULES, text);
  if (k) { kind = k[0]; evidence.push(k[1]); }

  let severity = 'annoyance';
  const s = firstMatch(SEVERITY_RULES, text);
  if (s) { severity = s[0]; evidence.push(s[1]); }
  if (kind === 'praise' && severity !== 'annoyance') severity = 'annoyance';

  const jtbd = (JTBD_RULES.find(([, re]) => re.test(text)) || ['general_dictation'])[0];

  return { pain, kind, severity, jtbd, evidence, taggerVersion: TAGGER_VERSION };
}
