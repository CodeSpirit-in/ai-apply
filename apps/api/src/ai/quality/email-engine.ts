/**
 * Outreach engine v2 (email + LinkedIn): intent-aware drafts that use the candidate's own facts and voice, and a
 * template mode that keeps the user's wording and only makes it clearer and more specific.
 */
import type { CandidateProfileDto } from '@applypilot/shared-types';
import { AI_SECURITY_RULES, wrapUntrusted } from '../../common/ai-guard';
import type { AIProvider } from '../ai-provider';
import { type Fact, type FactBank, type FactType, bankHasSkill, rankFacts, tokenize } from './fact-bank';
import { checkGrounding, removeInvented } from './grounding';
import { autoClean, checkStyle, openerOf, styleCritique, styleGuide } from './humanizer';
import { digestContext, firstContactIssues, voiceForTone } from './outreach-context';
import { isLinkedInNote, linkedinLimit, roleSubject, separateOutreachPoints, toClause } from './outreach-template';
import { TASK_CONFIG, parseJsonLoose, runQualityLoop, words } from './pipeline';
import { extractSkills, extractTechSkills, sameSkill } from './skills';

export type EmailIntent = 'COLD' | 'REFERRAL' | 'FOLLOW_UP' | 'THANK_YOU' | 'REPLY';

export interface OutreachInput {
  channel: 'EMAIL' | 'LINKEDIN';
  intent: EmailIntent;
  /** Tone picked for this one message. Anything but the default wins over the saved writing voice. */
  tone?: 'professional' | 'friendly' | 'concise';
  recruiterName?: string;
  recipientRole?: string;
  applicationUrl?: string;
  company?: string;
  roleTitle?: string;
  /** Untrusted JD / post text, already sanitized by the caller or sanitized here. */
  context?: string;
  contextKind: 'JD' | 'POST' | 'NONE';
  senderNote?: string;
  attachResume?: boolean;
  conversation?: Array<{ from: 'me' | 'them'; text: string }>;
  variant?: 'dm' | 'note';
  maxChars?: number;
  /** The user's own wording. `asis` only fills variables; `improve` rewrites for clarity and specificity. */
  template?: { subject?: string; body: string; mode: 'asis' | 'improve' };
  /** Bodies of recent messages, to avoid repeating the same opener. */
  recentMessages?: string[];
}

export interface OutreachOutput {
  subject: string;
  subjectOptions: string[];
  body: string;
  mode: 'generated' | 'template-filled' | 'template-improved';
  /** Template improve mode: what changed, sentence by sentence. */
  changes?: Array<{ type: 'added' | 'removed'; text: string }>;
  /** Claims in the user's own template that are not in their profile/resume (kept, but flagged). */
  userClaimWarnings?: string[];
  quality: { attempts: number; passed: boolean; issues: string[]; score?: number };
}

export interface OutreachEngineContext {
  provider: AIProvider;
  bank: FactBank;
  profile: CandidateProfileDto;
}

const INTENT_GUIDE: Record<EmailIntent, string> = {
  COLD: 'First contact. Name the role and connect one specific detail of the work to the strongest relevant project or result. End with a single low-pressure question. Skip generic praise, a biography, and unsupported claims about the company.',
  REFERRAL: 'Name the exact posting and company. Give one or two specific, separate examples tied to a hiring requirement. Use the recipient’s confirmed role only to explain why you chose to contact them. Ask if referrals are open and whether they would be comfortable passing the candidate along. Make the request quick to answer and easy to decline.',
  FOLLOW_UP: 'Follow-up to an earlier message or application with no reply yet. Short and polite, add ONE new useful detail (a relevant real achievement), restate the ask lightly. No guilt-tripping.',
  THANK_YOU: 'Thank-you after an interview or call. Thank them for something specific ONLY if the context or chat provides it (never invent details of the conversation), reinforce fit in one sentence, and say you are keen to continue.',
  REPLY: 'Reply to the latest message in RecentChat. Answer what they asked first, then add at most one relevant fact. If they ask for something the data does not contain (salary, dates, availability), say you will confirm it; never guess. Keep it short and natural.',
};

const SUBJECT_ANGLES: Record<EmailIntent, string> = {
  COLD: 'three distinct subject angles: (1) proof-led (project or metric + role), (2) direct role and company-led, (3) short question or referral-led',
  REFERRAL: 'three distinct subject angles: (1) referral question naming the role, (2) proof-led (project or metric + role), (3) direct role and company-led',
  FOLLOW_UP: 'three distinct follow-up subjects: (1) following up + role, (2) one new proof point + role, (3) short question about the role',
  THANK_YOU: 'three distinct short thank-you subjects that name the role or company',
  REPLY: 'three distinct short subjects that continue this conversation',
};

/** Accepted range. The prompt asks for a narrower one, so a draft slightly off target does not cost a second call. */
const EMAIL_WORDS: Record<EmailIntent, [number, number]> = {
  COLD: [35, 120],
  REFERRAL: [60, 135],
  FOLLOW_UP: [30, 85],
  THANK_YOU: [40, 100],
  REPLY: [25, 120],
};
const EMAIL_TARGET: Record<EmailIntent, [number, number]> = {
  COLD: [50, 95],
  REFERRAL: [70, 110],
  FOLLOW_UP: [40, 70],
  THANK_YOU: [45, 80],
  REPLY: [30, 90],
};

/** One draft plus one repair. After that the caller shows the no-AI draft instead of making the user wait. */
const MAX_ATTEMPTS = 2;

const firstNameOf = (name?: string) =>
  (name || '').trim().split(/\s+/).find((part) => !/^(?:mr|mrs|ms|mx|miss|dr|prof)\.?$/i.test(part)) || '';

// ---- templates ----------------------------------------------------------------------------------------------------

export interface TemplateVars {
  recruiter_name?: string;
  recruiter_first_name?: string;
  recipient_role?: string;
  application_url?: string;
  company?: string;
  role?: string;
  target?: string;
  opportunity?: string;
  my_name?: string;
  my_first_name?: string;
  signature?: string;
  top_experience?: string;
  top_project?: string;
  top_skills?: string;
  top_match?: string;
  role_subject?: string;
  relevant_examples?: string;
  linkedin_evidence?: string;
  resume_note?: string;
  years_experience?: string;
  location?: string;
  linkedin_url?: string;
  github_url?: string;
  portfolio_url?: string;
  email?: string;
  phone?: string;
}

export const TEMPLATE_VARIABLES = [
  'recruiter_first_name',
  'recruiter_name',
  'recipient_role',
  'application_url',
  'company',
  'role',
  'target',
  'opportunity',
  'my_name',
  'my_first_name',
  'signature',
  'top_experience',
  'top_project',
  'top_skills',
  'top_match',
  'role_subject',
  'relevant_examples',
  'linkedin_evidence',
  'resume_note',
  'years_experience',
  'location',
  'linkedin_url',
  'github_url',
  'portfolio_url',
  'email',
  'phone',
] as const;

const OPTIONAL_TEMPLATE_VARS = new Set<string>([
  'relevant_examples',
  'recruiter_first_name',
  'recruiter_name',
  'recipient_role',
  'application_url',
  'top_experience',
  'top_project',
  'top_skills',
  'top_match',
  'linkedin_evidence',
  'resume_note',
  'years_experience',
  'location',
  'linkedin_url',
  'github_url',
  'portfolio_url',
  'email',
  'phone',
]);

export interface StarterOutreachTemplate {
  id: string;
  name: string;
  channel: 'EMAIL' | 'LINKEDIN';
  intent: EmailIntent;
  variant?: 'note';
  subject: string;
  body: string;
}

export const STARTER_OUTREACH_TEMPLATES: StarterOutreachTemplate[] = [
  {
    id: 'starter-cold-direct',
    name: 'Recruiter · role and strongest match',
    channel: 'EMAIL',
    intent: 'COLD',
    subject: '{{role_subject}}',
    body: "Hi {{recruiter_first_name}},\n\nI'm interested in {{opportunity}}.\n\n{{top_match}}\n\n{{resume_note}}\n\nWould you be open to a short call about the role?\n\nBest,\n{{signature}}",
  },
  {
    id: 'starter-cold-proof',
    name: 'Hiring manager introduction',
    channel: 'EMAIL',
    intent: 'COLD',
    subject: '{{role_subject}}',
    body: "Hi {{recruiter_first_name}},\n\nI'm interested in {{opportunity}}.\n\n{{relevant_examples}}\n\n{{resume_note}}\n\nWhat would you want the next person on your team to tackle first?\n\nThanks,\n{{signature}}",
  },
  {
    id: 'starter-cold-founder',
    name: 'Founder or owner · lead with a result',
    channel: 'EMAIL',
    intent: 'COLD',
    subject: '{{role_subject}}',
    body: "Hi {{recruiter_first_name}},\n\n{{top_match}}\n\nI'd like to explore {{opportunity}}.\n\n{{resume_note}}\n\nWhat problem would you most like a new hire to solve?\n\nBest,\n{{signature}}",
  },
  {
    id: 'starter-cold-fresher',
    name: 'Intern or early-career introduction',
    channel: 'EMAIL',
    intent: 'COLD',
    subject: '{{role_subject}}',
    body: "Hi {{recruiter_first_name}},\n\nI'm interested in {{opportunity}}.\n\n• {{top_project}}\n• {{top_experience}}\n\nPortfolio: {{portfolio_url}}\n{{resume_note}}\n\nWould you consider an early-career candidate for the team?\n\nBest,\n{{signature}}",
  },
  {
    id: 'starter-referral-email',
    name: 'Referral request · Role & JD fit',
    channel: 'EMAIL',
    intent: 'REFERRAL',
    subject: 'Quick referral question — {{target}}',
    body: "Hi {{recruiter_first_name}},\n\nI'm applying for {{opportunity}} and wanted to reach out directly because of your perspective as {{recipient_role}}.\n\n• {{top_experience}}\n• {{top_project}}\n\n{{application_url}}\n{{resume_note}}\n\nIf referrals are open and my background looks like a fit, would you feel comfortable referring me? No worries at all if not — I can also send a 2-line summary you can forward.\n\nThanks,\n{{signature}}",
  },
  {
    id: 'starter-cold-cto-ceo',
    name: 'CTO / CEO / Founder · Startup application',
    channel: 'EMAIL',
    intent: 'COLD',
    subject: '{{role_subject}}',
    body: "Hi {{recruiter_first_name}},\n\nI'm applying for {{opportunity}} and wanted to share a brief note directly.\n\n{{relevant_examples}}\n\n{{application_url}}\n{{resume_note}}\n\nIf this aligns with what you're hiring for right now, would you be open to a quick 10-minute chat?\n\nBest,\n{{signature}}",
  },
  {
    id: 'starter-referral-product',
    name: 'Referral · Product & Analytics roles',
    channel: 'EMAIL',
    intent: 'REFERRAL',
    subject: 'Referral for {{target}} — metrics & product work',
    body: "Hi {{recruiter_first_name}},\n\nI'm applying for {{opportunity}} and reached out because of your work as {{recipient_role}}.\n\n• {{top_experience}}\n• {{top_project}}\n\n{{top_skills}}\n{{application_url}}\n{{resume_note}}\n\nIf referrals are open, would you feel comfortable putting my profile forward? Happy to share a crisp 2-line blurb so it takes under a minute.\n\nThanks,\n{{signature}}",
  },
  {
    id: 'starter-referral-engineering',
    name: 'Referral · Software / Full-Stack / Backend',
    channel: 'EMAIL',
    intent: 'REFERRAL',
    subject: 'Referral request: {{target}}',
    body: "Hi {{recruiter_first_name}},\n\nI'm applying for {{opportunity}} and noticed your role as {{recipient_role}}.\n\n• {{top_project}}\n• {{top_experience}}\n\n{{top_skills}}\n{{application_url}}\n{{resume_note}}\n\nIf you're comfortable referring someone based on this work, I'd really appreciate it — totally understand if not.\n\nBest,\n{{signature}}",
  },
  {
    id: 'starter-referral-ai-data',
    name: 'Referral · AI / ML / Data roles',
    channel: 'EMAIL',
    intent: 'REFERRAL',
    subject: 'Referral for {{target}}',
    body: "Hi {{recruiter_first_name}},\n\nI'm applying for {{opportunity}} and reached out because of your background as {{recipient_role}}.\n\n• {{top_project}}\n• {{top_experience}}\n\n{{top_skills}}\n{{application_url}}\n{{resume_note}}\n\nIf referrals are open for this opening, would you feel comfortable passing my profile along? Happy to keep it effortless with a short blurb.\n\nThanks,\n{{signature}}",
  },
  {
    id: 'starter-cold-speculative',
    name: 'Future opportunities',
    channel: 'EMAIL',
    intent: 'COLD',
    subject: 'Future opportunities | {{target}}',
    body: "Hi {{recruiter_first_name}},\n\nI'm exploring {{opportunity}}.\n\n{{top_match}}\n\n{{resume_note}}\n\nDo you expect to hire for this kind of work in the coming months?\n\nThanks,\n{{signature}}",
  },
  {
    id: 'starter-followup-email',
    name: 'Follow up on an earlier message',
    channel: 'EMAIL',
    intent: 'FOLLOW_UP',
    subject: 'Following up on {{target}}',
    body: "Hi {{recruiter_first_name}},\n\nI'm following up on my earlier message about {{opportunity}}.\n\n• {{top_match}}\n\nIs there anything else I can share to help with your review?\n\nBest,\n{{signature}}",
  },
  {
    id: 'starter-thankyou-email',
    name: 'Post-interview thank-you',
    channel: 'EMAIL',
    intent: 'THANK_YOU',
    subject: 'Thank you for speaking with me about {{target}}',
    body: "Hi {{recruiter_first_name}},\n\nThank you for taking the time to speak with me about {{opportunity}}. I'm still interested and appreciate hearing more about the position.\n\nPlease let me know if I can send anything else as you decide on next steps.\n\nBest,\n{{signature}}",
  },
  {
    id: 'starter-reply-email',
    name: 'Acknowledge a recruiter reply',
    channel: 'EMAIL',
    intent: 'REPLY',
    subject: 'Thanks for your reply about {{target}}',
    body: "Hi {{recruiter_first_name}},\n\nThanks for getting back to me about {{opportunity}}.\n\n{{resume_note}}\n\nI'm happy to share any other details you need for your review.\n\nBest,\n{{signature}}",
  },
  {
    id: 'starter-linkedin-note',
    name: 'LinkedIn connection note',
    channel: 'LINKEDIN',
    intent: 'COLD',
    variant: 'note',
    subject: '',
    body: "Hi {{recruiter_first_name}}, applying for {{opportunity}} ({{top_skills}}). Would love to connect!",
  },
  {
    id: 'starter-linkedin-referral-note',
    name: 'LinkedIn connection note · Referral',
    channel: 'LINKEDIN',
    intent: 'REFERRAL',
    variant: 'note',
    subject: '',
    body: "Hi {{recruiter_first_name}}, exploring {{opportunity}} — {{top_skills}}. Open to connecting?",
  },
  {
    id: 'starter-linkedin-dm',
    name: 'LinkedIn recruiter introduction',
    channel: 'LINKEDIN',
    intent: 'COLD',
    subject: '',
    body: "Hi {{recruiter_first_name}},\n\nI'm interested in {{opportunity}}.\n\n{{linkedin_evidence}}\n\nWould it help if I sent my resume?\n\n{{my_first_name}}",
  },
  {
    id: 'starter-linkedin-founder',
    name: 'LinkedIn founder or owner',
    channel: 'LINKEDIN',
    intent: 'COLD',
    subject: '',
    body: "Hi {{recruiter_first_name}},\n\n{{linkedin_evidence}}\n\nI'm exploring {{opportunity}}.\n\nIs your team hiring for this kind of work?\n\n{{my_first_name}}",
  },
  {
    id: 'starter-linkedin-manager',
    name: 'LinkedIn hiring manager',
    channel: 'LINKEDIN',
    intent: 'COLD',
    subject: '',
    body: "Hi {{recruiter_first_name}},\n\nI'm interested in {{opportunity}}.\n\n{{linkedin_evidence}}\n\nWhat would you want a new hire to tackle first?\n\n{{my_first_name}}",
  },
  {
    id: 'starter-linkedin-referral',
    name: 'LinkedIn referral request',
    channel: 'LINKEDIN',
    intent: 'REFERRAL',
    subject: '',
    body: "Hi {{recruiter_first_name}},\n\nI'm applying for {{opportunity}} and saw you work on the team as {{recipient_role}}.\n\n{{linkedin_evidence}}\n\nIf referrals are open, would you feel comfortable putting my profile forward? Happy to share my resume and a 2-line blurb.\n\n{{my_first_name}}",
  },
];

const TEMPLATE_TOKEN = /\{\{([^{}\r\n]*)\}\}/g;

export function hasTemplatePlaceholders(text: string): boolean {
  return /\{\{|\}\}/.test(text);
}

export function mentionsResumeAttachment(text: string): boolean {
  return /\b(?:I(?:['’]ve| have)? attached (?:my |the )?(?:r[ée]sum[ée]|CV)(?!\p{L})|(?:r[ée]sum[ée]|CV) (?:is )?attached\b|attached (?:is|you(?:['’]ll| will) find) (?:my |the )?(?:r[ée]sum[ée]|CV)(?!\p{L}))/iu.test(text);
}

export function unknownTemplateVariables(text: string): string[] {
  const used = [...text.matchAll(TEMPLATE_TOKEN)].map((match) => match[1].trim().toLowerCase());
  const unknown = used.filter((key) => !(TEMPLATE_VARIABLES as readonly string[]).includes(key));
  if (hasTemplatePlaceholders(text.replace(TEMPLATE_TOKEN, ''))) unknown.push('unclosed placeholder');
  return [...new Set(unknown.map((key) => key || 'empty placeholder'))];
}

export function fillTemplate(text: string, vars: TemplateVars): { text: string; unresolved: string[] } {
  const unresolved = unknownTemplateVariables(text);
  let out = text.replace(TEMPLATE_TOKEN, (match, key: string) => {
    const k = key.trim().toLowerCase() as keyof TemplateVars;
    if (!(TEMPLATE_VARIABLES as readonly string[]).includes(k)) {
      return match;
    }
    const v = vars[k]?.trim();
    if (v) return v;
    if (!OPTIONAL_TEMPLATE_VARS.has(k)) unresolved.push(k);
    return '';
  });
  if (!unresolved.length && hasTemplatePlaceholders(out)) unresolved.push('placeholder in filled details');
  out = out
    .replace(/\r\n/g, '\n')
    .replace(/\b(Hi|Hello|Dear|Hey)[ \t]+,/g, '$1,')
    .replace(/\b(Hi|Hello|Dear|Hey)[ \t]+$/gm, '$1,')
    .replace(/^[ \t]*[•*-][ \t]*(?:[A-Za-z ]+:[ \t]*)?$\n?/gm, '')
    .replace(/^[ \t]*(?:GitHub|Portfolio|LinkedIn):[ \t]*$\n?/gim, '')
    .replace(/\s*\(\s*(?:GitHub|Portfolio|LinkedIn):\s*\)/gi, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { text: out, unresolved: [...new Set(unresolved)] };
}

const sentenceList = (t: string): string[] =>
  t
    .replace(/\n+/g, ' \n ')
    .split(/(?<=[.!?])\s+|\s*\n\s*/)
    .map((s) => s.trim())
    .filter((s) => s.length > 2);

const jacc = (a: string, b: string): number => {
  const x = new Set(tokenize(a));
  const y = new Set(tokenize(b));
  if (!x.size || !y.size) return a.trim().toLowerCase() === b.trim().toLowerCase() ? 1 : 0;
  let i = 0;
  for (const t of x) if (y.has(t)) i++;
  return i / (x.size + y.size - i);
};

export function sentenceDiff(before: string, after: string): Array<{ type: 'added' | 'removed'; text: string }> {
  const b = sentenceList(before);
  const a = sentenceList(after);
  const out: Array<{ type: 'added' | 'removed'; text: string }> = [];
  for (const s of a) if (!b.some((x) => jacc(x, s) >= 0.7)) out.push({ type: 'added', text: s });
  for (const s of b) if (!a.some((x) => jacc(x, s) >= 0.7)) out.push({ type: 'removed', text: s });
  return out;
}

// ---- relevance: what reaches the prompt -----------------------------------------------------------------------------

/** Cuts at a sentence (or word) boundary, never in the middle of a word. */
export function clipText(text: string, max: number): string {
  const t = (text || '').trim();
  if (t.length <= max) return t;
  const head = t.slice(0, max + 1);
  const end = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '), head.lastIndexOf('\n'));
  if (end > max * 0.4) return head.slice(0, end + 1).trim();
  return head.slice(0, Math.max(head.lastIndexOf(' '), 1)).trim();
}

const SENSITIVE_SENTENCE =
  /\b(salary|ctc|lpa|compensation|notice period|date of birth|d\.?o\.?b|born (?:on|in)|aadhaar|passport|pan (?:card|number)|gender|religion|caste|marital|disabilit(?:y|ies)|veteran|ethnicity|race)\b/i;

/** Free text from the profile, without contact details and without sentences about money, notice or personal data. */
export function safeProfileText(text: string | undefined, max: number): string {
  const kept = (text || '')
    .split(/(?<=[.!?])\s+|\n+/)
    .filter((s) => s.trim() && !SENSITIVE_SENTENCE.test(s))
    .join(' ')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '')
    .replace(/\+?\d[\d\s()-]{8,}\d/g, '')
    .replace(/ {2,}/g, ' ');
  return clipText(kept, max);
}

interface Relevance {
  facts: Fact[];
  context: string;
  /** Skills the job asks for that the candidate has. */
  matched: string[];
  /** Tech the job names that the candidate never listed: the usual cause of a rejected draft. */
  missing: string[];
}

/** Picks the facts and the job text for THIS message. Runs locally, no model involved. */
function selectRelevant(input: OutreachInput, ctx: Pick<OutreachEngineContext, 'bank' | 'profile'>): Relevance {
  const { bank, profile } = ctx;
  const lastTheirs = [...(input.conversation ?? [])].reverse().find((m) => m.from === 'them')?.text ?? '';
  const context = input.context ? digestContext(input.context, 2600, input.roleTitle) : '';
  const jobText = [input.roleTitle, input.context].filter(Boolean).join('\n');
  const target = [input.roleTitle, input.company, context, lastTheirs, input.senderNote].filter(Boolean).join(' ');

  const early = (profile.experienceYears ?? 0) < 1 || (profile.experiences?.length ?? 0) <= 1;
  const short = input.intent === 'FOLLOW_UP' || input.intent === 'THANK_YOU' || input.intent === 'REPLY';
  const caps: Record<FactType, number> = early
    ? { experience: 2, project: 3, achievement: 2, education: 1, certification: 1, summary: 0 }
    : { experience: 3, project: 2, achievement: 1, education: 0, certification: 1, summary: 0 };
  const limit = short ? 4 : early ? 7 : 6;
  // Profile and resume often describe the same work in different words. Keep one, and prefer the (tailored) resume's.
  const facts: Fact[] = [];
  const used: Partial<Record<FactType, number>> = {};
  for (const f of rankFacts(bank, target || 'engineer', { limit: limit * 4 })) {
    const twin = facts.findIndex((x) => x.type === f.type && jacc(x.text, f.text) >= 0.6);
    if (twin >= 0) {
      if (f.source === 'resume' && facts[twin].source !== 'resume') facts[twin] = f;
      continue;
    }
    if (facts.length >= limit || (used[f.type] ?? 0) >= caps[f.type]) continue;
    facts.push(f);
    used[f.type] = (used[f.type] ?? 0) + 1;
  }

  const jobSkills = extractSkills(jobText);
  return {
    facts,
    context,
    matched: jobSkills.filter((k) => bankHasSkill(bank, k)).slice(0, 8),
    missing: extractTechSkills(jobText)
      .filter((k) => !bankHasSkill(bank, k) && k.toLowerCase() !== input.company?.toLowerCase())
      .slice(0, 12),
  };
}

// ---- prompt -------------------------------------------------------------------------------------------------------

function lengthRule(input: OutreachInput): string {
  if (input.channel === 'LINKEDIN') {
    const limit = linkedinLimit(input);
    if (isLinkedInNote(input)) {
      return `LinkedIn connection note of AT MOST ${limit} characters in one paragraph. Keep the ask intact. No subject or sign-off.`;
    }
    return `LinkedIn direct message under ${limit} characters. Give the role, one relevant example and one clear ask their own short paragraphs. No bullets or subject. End with the candidate's first name.`;
  }
  const [lo, hi] = EMAIL_TARGET[input.intent];
  return `Email body of ${lo}-${hi} words. Give the opening, evidence, optional attachment and one closing question separate paragraphs. Each project or result gets its own line. Use bullets only for multiple examples. Stop after the last sentence. The signature is added automatically. Lead the subject with the role and a verified detail, under 70 characters.`;
}

/** Who the candidate is. No contact details, salary, notice period or personal data. */
function renderCandidate(ctx: Pick<OutreachEngineContext, 'bank' | 'profile'>, matched: string[]): string {
  const { bank, profile } = ctx;
  const w = profile.preferences?.writing ?? {};
  const rest = [...bank.skills].filter((k) => !matched.some((m) => sameSkill(m, k)));
  const skills = [...matched, ...rest].slice(0, 14);
  return [
    bank.identity.name && `Name: ${bank.identity.name}`,
    bank.identity.headline && `Current/target title: ${bank.identity.headline}`,
    w.headline && `Headline: ${safeProfileText(w.headline, 160)}`,
    bank.identity.location && `Location: ${bank.identity.location}`,
    profile.experienceYears != null && `Total experience (years): ${profile.experienceYears}`,
    skills.length ? `Skills (most relevant first): ${skills.join(', ')}` : '',
    w.aboutMe && `About, in their own words: ${JSON.stringify(safeProfileText(w.aboutMe, 700))}`,
    w.careerGoal && `What they want next, in their own words: ${JSON.stringify(safeProfileText(w.careerGoal, 500))}`,
    w.industriesOfInterest?.length ? `Industries they like: ${w.industriesOfInterest.slice(0, 6).join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

const renderFactLines = (facts: Fact[]): string => facts.map((f) => (f.text === f.title ? `- (${f.type}) ${f.text}` : `- (${f.type}) ${f.title}: ${f.text}`)).join('\n');

function buildPrompt(input: OutreachInput, ctx: OutreachEngineContext, rel: Relevance, extra: { critique?: string; previous?: string }): string {
  const w = ctx.profile.preferences?.writing ?? {};
  const improving = input.template?.mode === 'improve';
  const first = firstNameOf(input.recruiterName);
  const voice = voiceForTone(w.voice, input.tone);
  const usedOpeners = [...new Set((input.recentMessages ?? []).map(openerOf).filter((o) => o.split(' ').length >= 3))].slice(0, 4);
  const chat = (input.conversation ?? []).slice(-5);
  // Order matters: the part that is the same for this user and message kind comes first, so providers can cache it.
  return [
    improving
      ? 'You improve a job seeker\'s OWN outreach message. Keep their structure, voice, greeting and sign-off. Make it clearer, more specific to this role/company, and tighter.'
      : 'You write a truthful, specific outreach message for a job seeker, in their voice.',
    `Intent: ${input.intent}. ${INTENT_GUIDE[input.intent]}`,
    improving && input.channel === 'EMAIL' ? '' : `Format: ${lengthRule(input)}`,
    improving
      ? "IMPROVE RULES: 1) Keep the user's meaning, tone, paragraph structure and signature phrases. 2) Fix grammar and remove filler or clichés. 3) Add AT MOST two concrete specifics taken from FACTS (the role/company, or one relevant achievement). 4) Never change facts the user wrote. 5) Keep the length within about 25% of the original. 6) Do not add a new ask if the user already has one."
      : '',
    'RULES: use ONLY the FACTS and CANDIDATE data. Never invent employers, projects, tools, numbers, outcomes, previous applications or conversations. No placeholders in brackets.',
    input.channel === 'LINKEDIN'
      ? 'Use at most one grounded example in prose. Keep one clear ask, with no bullets, skill lists or links.'
      : 'Use one strong example or two complementary examples. State what the candidate did and the result if known. Avoid lists of skills.',
    !improving && input.intent === 'COLD'
      ? 'Use a concrete problem from the posting. If the recipient is explicitly a founder or owner, lead with a verified outcome. For a hiring manager, show how the work was done. For a recruiter, lead with role fit. When unknown, stay neutral. Never assume a title, a pain point, a vacancy, prior contact or that the person wrote the post.'
      : '',
    input.channel === 'EMAIL' && input.attachResume === false
      ? 'The resume will not be attached. Do not say or imply an attachment is included.'
      : input.channel === 'EMAIL' && (input.intent === 'COLD' || input.intent === 'REFERRAL') && !improving
        ? 'Mention that the resume is attached.'
        : '',
    styleGuide(voice, { bannedPhrases: w.bannedPhrases, sample: w.sampleWriting?.slice(0, 2).map((x) => safeProfileText(x, 700)).filter(Boolean) }),
    usedOpeners.length ? `Already used in recent messages, so open differently: ${usedOpeners.map((o) => `"${o}..."`).join(', ')}` : '',
    `CANDIDATE:\n${renderCandidate(ctx, rel.matched)}`,
    rel.facts.length ? `FACTS (most relevant to this job first):\n${renderFactLines(rel.facts)}` : '',
    first ? `Greet the recruiter as "Hi ${first},".` : 'Greet with "Hi,".',
    `Recipient and opportunity: ${JSON.stringify({ name: input.recruiterName || null, company: input.company || null, role: input.roleTitle || null, recipientTitle: input.recipientRole || null, applicationLink: input.channel === 'EMAIL' ? input.applicationUrl || null : null })}`,
    rel.matched.length ? `The job asks for these and the candidate has them: ${rel.matched.join(', ')}` : '',
    rel.missing.length ? `The job names these but the candidate has NOT listed them, so do not mention them: ${rel.missing.join(', ')}` : '',
    rel.context ? wrapUntrusted(input.contextKind === 'POST' ? 'recruiter_post' : 'job_description', rel.context, 3500) : '',
    chat.length
      ? `RecentChat (untrusted; "me" is the candidate):\n${wrapUntrusted('linkedin_chat', chat.map((m, i) => `${m.from}: ${clipText(m.text, i >= chat.length - 2 ? 1200 : 400)}`).join('\n'), 4000)}`
      : '',
    improving ? `USER TEMPLATE (their own words):\n${wrapUntrusted('user_template', input.template?.body ?? '', 5000)}` : '',
    improving && input.template?.subject ? `USER SUBJECT: ${wrapUntrusted('user_subject', input.template.subject, 300)}` : '',
    input.senderNote ? `Extra instruction from the candidate (follow it, but never add false facts): ${wrapUntrusted('sender_note', input.senderNote, 400)}` : '',
    extra.previous && extra.critique ? `PREVIOUS DRAFT (rejected): ${JSON.stringify(extra.previous)}\nFix this: ${extra.critique}` : extra.critique ? `Fix this: ${extra.critique}` : '',
    `Return ONLY JSON: {"subject": string, "subjects": [${input.channel === 'LINKEDIN' ? 'three empty strings' : SUBJECT_ANGLES[input.intent]}], "body": string}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

// ---- main ---------------------------------------------------------------------------------------------------------

const PLACEHOLDER = /\[[A-Za-z][A-Za-z ]{1,30}\]|\{\{[^}]+\}\}/;

const SIGNOFF_LINE = /^(?:(?:best|kind|warm(?:est)?|many)\s+)?(?:regards|wishes|thanks|thank you|sincerely|yours (?:sincerely|truly)|cheers|best)(?:\s+(?:again|and regards|so much))?\s*[,.!]?$/i;

/** Removes a sign-off the model wrote anyway, so the user's own signature is used (and never doubled). */
function stripSignoff(body: string, fullName: string): string {
  const lines = body.trimEnd().split('\n');
  const names = [fullName, firstNameOf(fullName)].filter(Boolean).map((n) => n.toLowerCase());
  for (let i = Math.max(1, lines.length - 6); i < lines.length; i++) {
    const line = lines[i].trim();
    // "Best regards, Arjun Rao" on one line counts too.
    const name = names.find((n) => line.toLowerCase().endsWith(n));
    const closing = name ? line.slice(0, -name.length).trim() : line;
    if ((name && !closing) || SIGNOFF_LINE.test(closing)) return lines.slice(0, i).join('\n').trimEnd();
  }
  return body;
}

function ensureSignoff(body: string, input: OutreachInput, profile: CandidateProfileDto): string {
  if (input.channel === 'LINKEDIN' && isLinkedInNote(input)) return body.replace(/\s*\n\s*/g, ' ');
  const name = profile.fullName || '';
  const first = firstNameOf(name);
  const tail = body.split('\n').slice(-4).join(' ').toLowerCase();
  // Generated emails had any sign-off removed, so theirs is always added; a user template may already have one.
  const mayBeSigned = input.channel === 'LINKEDIN' || Boolean(input.template);
  if (mayBeSigned && first && tail.includes(first.toLowerCase())) return body;
  if (input.channel === 'LINKEDIN') {
    const signed = `${body}\n\n${first}`.trim();
    return signed.length <= linkedinLimit(input) ? signed : body; // the limit was checked before the name was added
  }
  const sig = profile.preferences?.writing?.signature?.trim();
  if (sig) return SIGNOFF_LINE.test(sig.split('\n')[0].trim()) ? `${body}\n\n${sig}` : `${body}\n\nBest regards,\n${sig}`;
  const contact = [profile.phone, profile.linkedinUrl].filter(Boolean).join(' | ');
  return `${body}\n\nBest regards,\n${name}${contact ? `\n${contact}` : ''}`.trim();
}

/** Text the user or recruiter supplied for this message; its numbers may be echoed. */
function echoableText(input: OutreachInput, profile: CandidateProfileDto): string {
  const w = profile.preferences?.writing ?? {};
  return [input.context, input.senderNote, ...(input.conversation ?? []).map((m) => m.text), w.aboutMe, w.careerGoal].filter(Boolean).join('\n');
}

const allowedNames = (input: OutreachInput, profile: CandidateProfileDto): string[] =>
  [input.company, input.roleTitle, input.recruiterName, firstNameOf(input.recruiterName), profile.fullName].filter(Boolean) as string[];

function templateVars(input: OutreachInput, { profile, bank }: Pick<OutreachEngineContext, 'profile' | 'bank'>, rel: Relevance): TemplateVars {
  const examples = rel.facts.filter((fact) => fact.type === 'experience' || fact.type === 'project');
  const targetTerms = new Set(tokenize([input.roleTitle, rel.context].filter(Boolean).join(' '))
    .filter((t) => !/^(engineer|analyst|manager|developer|associate|senior|junior|intern|specialist|support|have|about)$/.test(t)));
  const relevant = examples.filter((f) =>
    f.skills.some((s) => rel.matched.some((k) => sameSkill(s, k))) ||
    tokenize(`${f.title} ${f.text}`).some((t) => targetTerms.has(t)));
  // An unrelated job should not displace a relevant project for a career changer.
  const facts = relevant.length ? relevant : examples.slice(0, 1);
  const evidence = (fact?: Fact) => {
    if (!fact) return undefined;
    const title = fact.title === 'Resume' ? '' : fact.title;
    const sentence = fact.text.length <= 220 ? fact.text : fact.text.match(/^.{12,220}?[.!?](?=\s|$)/)?.[0];
    if (!sentence || sentence === title) return title || undefined;
    return title ? `${title}: ${sentence}` : sentence;
  };
  const role = input.roleTitle?.trim().replace(/\s+(?:roles?|positions?)$/i, '');
  const company = input.company?.trim();
  const location = company ? ` at ${company}` : '';
  const target = `${role || 'open roles'}${location}`;
  const opportunity = role ? `the ${role} role${location}` : `opportunities${location || ' on your team'}`;
  const noteOpportunity = [opportunity, role ? `the ${role} role` : '', company ? `roles at ${company}` : '']
    .find((text) => text && text.length <= linkedinLimit(input) - 78) || 'open roles';
  const personal = (fact?: Fact) => {
    if (!fact || fact.title === fact.text || fact.text.length > 180) return undefined;
    const clause = toClause(fact.text);
    if (!clause.verb) return undefined;
    const employer = fact.type === 'experience' ? fact.title.split(' at ').slice(1).join(' at ') : '';
    const project = fact.type === 'project' && fact.title !== 'Resume' && !fact.text.toLowerCase().includes(fact.title.toLowerCase()) ? fact.title : '';
    return `${employer ? `At ${employer}, ` : project ? `On ${project}, ` : ''}I ${clause.text}.`;
  };
  const best = facts.find((f) => f.title !== f.text) ?? facts[0];
  const skillProof = rel.matched.length ? `I work with ${rel.matched.slice(0, 2).join(' and ')}.` : undefined;
  const bestLine = personal(best) || (best?.type === 'project' && best.title !== 'Resume' ? `I worked on ${best.title}.` : undefined);
  const proofLines = [best, facts.find((f) => f.type !== best?.type)].map((f) => personal(f) || evidence(f)).filter(Boolean);
  return {
    recruiter_name: input.recruiterName,
    recruiter_first_name: firstNameOf(input.recruiterName),
    recipient_role: input.recipientRole,
    application_url: input.channel === 'EMAIL' ? input.applicationUrl : undefined,
    company: input.company,
    role: input.roleTitle,
    target: target.length > 150 ? role || 'open roles' : target,
    role_subject: roleSubject(target.length > 150 ? role || 'open roles' : target, rel.matched),
    opportunity: input.channel === 'LINKEDIN' && isLinkedInNote(input) ? noteOpportunity : opportunity,
    my_name: profile.fullName,
    my_first_name: firstNameOf(profile.fullName),
    signature: profile.preferences?.writing?.signature || profile.fullName,
    relevant_examples: proofLines.length > 1 ? proofLines.map((line) => `• ${line}`).join('\n') : proofLines[0] || skillProof,
    top_experience: evidence(examples.find((fact) => fact.type === 'experience')),
    top_project: evidence(examples.find((fact) => fact.type === 'project')),
    top_skills: (rel.matched.length ? rel.matched : [...bank.skills]).slice(0, 4).join(', '),
    top_match: personal(best) || evidence(best) || skillProof,
    linkedin_evidence: bestLine || skillProof || facts.map(personal).find(Boolean),
    resume_note: input.attachResume ? "I've attached my resume." : undefined,
    years_experience: profile.experienceYears != null ? String(profile.experienceYears) : undefined,
    location: profile.location || undefined,
    linkedin_url: profile.linkedinUrl || undefined,
    github_url: profile.githubUrl || undefined,
    portfolio_url: profile.portfolioUrl || undefined,
    email: profile.email || undefined,
    phone: profile.phone || undefined,
  };
}

type TemplateInput = OutreachInput & { template: NonNullable<OutreachInput['template']> };

/** Fills the template without a model and reports what needs to be fixed before it can be used. */
export function renderOutreachTemplate(input: TemplateInput, ctx: Pick<OutreachEngineContext, 'bank' | 'profile'>):
  { draft: OutreachOutput; error?: never } | { draft?: never; error: string } {
  const rel = selectRelevant(input, ctx);
  const vars = templateVars(input, ctx, rel);
  const body = fillTemplate(input.template.body, vars);
  const email = input.channel === 'EMAIL';
  const subj = fillTemplate(email ? input.template.subject ?? '' : '', vars);
  const unresolved = [...new Set([...body.unresolved, ...subj.unresolved])];
  if (unresolved.length) return { error: `Fill in or fix these template details: ${unresolved.join(', ')}.` };
  if (!body.text) return { error: 'The template needs a message after personalization.' };
  if (email && input.attachResume === false && mentionsResumeAttachment(body.text)) {
    return { error: 'This template says your resume is attached. Select a resume or use {{resume_note}} for the attachment line.' };
  }
  const max = email ? 4000 : linkedinLimit(input);
  if (body.text.length > max) return { error: `The personalized template exceeds ${max} characters. Shorten it or choose another template.` };
  const subject = email ? subj.text.replace(/\s+/g, ' ') || plainSubjects(input, rel, ctx.profile.fullName || 'Candidate')[0] || 'Job inquiry' : '';
  if (subject.length > 200) return { error: 'The personalized subject exceeds 200 characters. Shorten the subject in your template.' };
  const warnings = checkGrounding(input.template.body, ctx.bank, { allowNames: allowedNames(input, ctx.profile), contextText: input.context })
    .issues.filter((i) => i.severity === 'error')
    .map((i) => i.message);
  return { draft: {
    subject,
    subjectOptions: subject ? [subject] : [],
    body: body.text,
    mode: 'template-filled',
    userClaimWarnings: warnings,
    quality: { attempts: 0, passed: true, issues: [] },
  } };
}

/** Subjects made only of the inputs and the candidate's own skills. */
function plainSubjects(input: OutreachInput, rel: Relevance, name: string): string[] {
  const role = input.roleTitle?.trim();
  const company = input.company?.trim();
  const target = role ? `${role}${company ? ` at ${company}` : ''}` : company ? `roles at ${company}` : 'open roles on your team';
  const skills = rel.matched.slice(0, 2).join(' and ');
  const byIntent: Record<EmailIntent, string[]> = {
    COLD: [roleSubject(target, rel.matched), `${name}, applying for ${target}`, `Question about ${role ? `the ${role} role` : target}`],
    REFERRAL: [`Referral for ${target}?`, `Quick question about ${target}`, skills ? `${target}: ${skills} experience` : ''],
    FOLLOW_UP: [`Following up: ${target}`, `Is ${role ? `the ${role} role` : 'the role'} still open?`],
    THANK_YOU: [`Thank you: ${target}`, 'Thanks for your time'],
    REPLY: [`Re: ${target}`],
  };
  return byIntent[input.intent].filter((s) => s && s.length <= 90);
}

// ---- AI draft -----------------------------------------------------------------------------------------------------

const ASK = /\?|\b(let me know|happy to|glad to|open to|would love|could we|feel free|keen to)\b/i;

/**
 * The rubric an LLM judge used to score (names the job, cites real proof, clear ask), checked in code so a good first
 * draft costs exactly one model call.
 */
function relevanceIssues(input: OutreachInput, draft: { subject: string; body: string }, rel: Relevance): string[] {
  const out: string[] = [];
  const all = `${draft.subject}\n${draft.body}`.toLowerCase();
  if (input.company && !all.includes(input.company.toLowerCase())) out.push(`name the company (${input.company})`);
  const roleWords = tokenize(input.roleTitle ?? '');
  if (roleWords.length && !roleWords.some((t) => all.includes(t))) out.push(`name the role (${input.roleTitle})`);
  if (input.intent === 'COLD' || input.intent === 'REFERRAL' || input.intent === 'FOLLOW_UP') {
    const bodyTokens = new Set(tokenize(draft.body));
    const cites = rel.facts.some((f) => {
      const t = [...new Set(tokenize(f.text))];
      return f.title !== f.text && t.length > 1 && t.filter((x) => bodyTokens.has(x)).length >= Math.min(3, t.length);
    });
    if (rel.facts.some((fact) => fact.title !== fact.text && tokenize(fact.text).length > 1) && !cites) out.push('include one concrete achievement from FACTS');
  }
  if (input.intent !== 'THANK_YOU' && !ASK.test(draft.body)) out.push('end with one clear, low-pressure ask');
  return out;
}

export async function writeOutreach(input: OutreachInput, ctx: OutreachEngineContext): Promise<OutreachOutput | null> {
  const { profile, bank } = ctx;
  const allowNames = allowedNames(input, profile);

  // ---- template as-is: only fill variables, never call a model ------------------------------------------------
  if (input.template?.mode === 'asis') return renderOutreachTemplate({ ...input, template: input.template }, ctx).draft ?? null;

  if (!ctx.provider.isConfigured() || ctx.provider.providerName === 'mock') return null;

  // Fill the template first so the model works with the actual details.
  const personalized = input.template ? renderOutreachTemplate({ ...input, template: input.template }, ctx).draft : undefined;
  if (input.template && !personalized) return null;
  const improving = Boolean(personalized);
  const userSubject = personalized?.subject ?? '';
  const workInput: OutreachInput = personalized ? { ...input, template: { mode: 'improve', body: personalized.body, subject: userSubject } } : input;
  const originalBody = workInput.template?.body ?? '';
  const userClaimWarnings = improving ? checkGrounding(originalBody, bank, { allowNames, contextText: input.context }).issues.filter((i) => i.severity === 'error').map((i) => i.message) : undefined;

  const rel = selectRelevant(input, ctx);
  const grounding = { allowNames, contextText: echoableText(input, profile) };
  const [lo, hi] = EMAIL_WORDS[input.intent];
  const limit = input.channel === 'LINKEDIN' ? linkedinLimit(input) : 0;
  const backupSubjects = input.channel === 'EMAIL' ? [userSubject, ...plainSubjects(input, rel, profile.fullName || 'Candidate')].filter(Boolean) : [];
  // Every subject the user can pick is fact-checked, not only the first one.
  const usableSubject = (s: string) =>
    Boolean(s) && s.length <= 90 && !PLACEHOLDER.test(s) && (s === userSubject || !checkGrounding(s, bank, grounding).issues.some((i) => i.severity === 'error'));

  const loop = await runQualityLoop<{ subject: string; options: string[]; body: string; notes: string[] }>({
    maxAttempts: MAX_ATTEMPTS,
    generate: async (critique, previous) => {
      const prompt = buildPrompt(workInput, ctx, rel, { critique, previous: previous?.body });
      const out = await ctx.provider.generateJson({
        system: `You write honest, specific, natural-sounding outreach in the candidate's own voice. Use only the facts provided.\n${AI_SECURITY_RULES}`,
        prompt,
        ...TASK_CONFIG.email,
      });
      const parsed = parseJsonLoose<{ subject?: unknown; subjects?: unknown; body?: unknown }>(out.data);
      let body = typeof parsed.body === 'string' ? autoClean(parsed.body) : '';
      if (input.channel === 'EMAIL' && !improving) body = stripSignoff(body, profile.fullName || '');
      if (body && !improving) {
        const w = profile.preferences?.writing ?? {};
        body = removeInvented(body, bank, {
          contextText: input.context,
          companyNames: input.company ? [input.company] : [],
          ownWords: [w.aboutMe, w.careerGoal, w.headline, input.senderNote, ...(input.conversation ?? []).map((m) => m.text)].filter(Boolean).join(' '),
        });
      }
      if (!improving && (input.channel === 'EMAIL' || !isLinkedInNote(input))) body = separateOutreachPoints(body);
      // A bad subject is replaced by a good alternative here; it is never worth a second model call.
      const proposed = [parsed.subject, ...(Array.isArray(parsed.subjects) ? parsed.subjects : [])].map((x) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim() : ''));
      const good = input.channel === 'EMAIL' ? [...new Set(proposed)].filter(usableSubject) : [];
      const options = good.length ? good : backupSubjects.slice(0, 1);
      return { subject: options[0] ?? '', options, body, notes: [] };
    },
    evaluate: (draft) => {
      const hard: string[] = [];
      const soft: string[] = [];
      const body = draft.body;
      if (!body) return { hard: ['empty body'], soft: [], critique: 'Return a non-empty "body".' };
      if (PLACEHOLDER.test(body)) hard.push('contains a placeholder');
      if (input.channel === 'EMAIL' && input.attachResume === false && mentionsResumeAttachment(body)) hard.push('claims a resume is attached');
      if (input.channel === 'LINKEDIN') {
        if (body.length > limit) hard.push(`over ${limit} characters`);
      } else {
        const wc = words(body);
        // The user's own template sets its own length; the intent range only applies to generated drafts.
        if (!improving && wc < lo * 0.85) hard.push(`too short (${wc} words, need ${lo}-${hi})`);
        if (!improving && wc > hi * 1.1) hard.push(`too long (${wc} words, max ${hi})`);
        if (!draft.subject) hard.push('missing subject');
      }
      // Grounding: whole draft when generated; only the sentences the model ADDED when improving a user template.
      const toCheck = improving ? sentenceDiff(originalBody, body).filter((d) => d.type === 'added').map((d) => d.text).join(' ') : body;
      if (toCheck.trim()) {
        const g = checkGrounding(toCheck, bank, grounding);
        for (const i of g.issues.filter((x) => x.severity === 'error')) hard.push(i.message);
      }
      if (improving) {
        const wo = words(originalBody);
        const wn = words(body);
        // Short templates may grow by a couple of grounded specifics (+30 words) even if that is >40% of their length.
        if (wo && (wn > Math.max(wo * 1.4, wo + 30) || wn < wo * 0.6)) hard.push(`length changed too much (${wo} -> ${wn} words)`);
        const po = originalBody.split(/\n{2,}/).length;
        const pn = body.split(/\n{2,}/).length;
        if (Math.abs(po - pn) > 1) hard.push('paragraph structure changed');
      }
      const style = checkStyle(body, { bannedPhrases: profile.preferences?.writing?.bannedPhrases, recentMessages: input.recentMessages, checkRhythm: words(body) > 60 });
      // Clichés, banned phrases and reused openers are worth a rewrite; sentence rhythm alone is only noted.
      if (style.phrases.length || style.repeatedOpeners.length) soft.push(styleCritique(style));
      else if (style.structure.length) draft.notes.push(styleCritique(style));
      if (!improving && input.channel === 'EMAIL') {
        const issues = relevanceIssues(input, draft, rel);
        if (input.intent === 'COLD' || input.intent === 'REFERRAL') hard.push(...firstContactIssues([draft.subject, body].join('\n'), input));
        if (input.intent === 'COLD') {
          hard.push(...issues);
          if ((body.match(/\?/g) ?? []).length > 1) hard.push('Keep just one closing question.');
        } else soft.push(...issues);
      }
      const critique = [...hard.map((h) => `Problem: ${h}`), ...soft, ...draft.notes].filter(Boolean).join('. ');
      return { hard, soft, critique };
    },
  });

  if (!loop.result) return null;
  const body = ensureSignoff(loop.result.body, input, profile);
  return {
    subject: loop.result.subject,
    subjectOptions: loop.result.options.slice(0, 4),
    body,
    mode: improving ? 'template-improved' : 'generated',
    changes: improving ? sentenceDiff(originalBody, body) : undefined,
    userClaimWarnings: userClaimWarnings?.length ? userClaimWarnings : undefined,
    quality: { attempts: loop.trace.attempts, passed: true, issues: [...loop.trace.softIssues, ...loop.result.notes] },
  };
}
