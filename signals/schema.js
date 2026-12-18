// Normalized shape of one user signal, plus the controlled vocabularies the
// tagger and the (later) grading step use. Kept in one place so the eval set,
// the dashboard and the pipeline all agree on the same labels.

export const PAIN_CATEGORIES = [
  'accuracy',
  'latency',
  'formatting',
  'personalization',   // custom dictionary, names, jargon, style
  'app_compatibility',
  'privacy',
  'pricing',
  'onboarding',
  'platform_gaps',
  'editing_commands',
  'long_form',
  'meetings',
  'accessibility',
  'multilingual',
  'other',
];

export const KINDS = ['bug', 'missing_capability', 'unsupported_workflow', 'praise', 'unclear'];

// blocker: dictation can't be used at all; heavy: output needs substantial
// fixing or the task takes longer than typing; annoyance: everything else.
export const SEVERITIES = ['blocker', 'heavy', 'annoyance'];

export const STAGES = ['new', 'acknowledged', 'in_progress', 'shipped', 'wont_fix'];

export const PLATFORMS = ['mac', 'windows', 'ios', 'android', 'web', 'linux'];

/**
 * @typedef {Object} Signal
 * @property {string} id              stable: sha256(source + ':' + sourceId), first 20 hex chars
 * @property {string} source          e.g. intercom, zendesk, in_app, cancel_survey, linear
 * @property {string} sourceId        the record id in the source system
 * @property {string|null} url        link back to the source record
 * @property {string} createdAt       ISO 8601
 * @property {string|null} platform   one of PLATFORMS or null
 * @property {string|null} plan
 * @property {string|null} segment
 * @property {string|null} appVersion
 * @property {string} stage           one of STAGES (defaults to 'new')
 * @property {boolean} researchConsent
 * @property {string|null} userKey    salted hash, never a raw id/email
 * @property {string} text            anonymized text
 * @property {string[]} redactions    kinds of PII removed, e.g. ['email','phone']
 * @property {string} lang            ISO 639-1 or 'und'
 * @property {string|null} duplicateOf id of the earlier near-identical signal
 * @property {Object} tags            { pain: string[], kind, severity, jtbd, taggerVersion }
 * @property {boolean} synthetic      true for test fixtures; never mixed into real reports
 * @property {string} ingestedAt
 */
