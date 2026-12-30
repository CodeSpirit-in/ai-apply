/**
 * Instant outreach drafts: no model call, only the candidate's own facts. Used as the first draft on screen while the
 * AI version is being written, and as the fallback when no provider is available.
 *
 * Every sentence is either fixed wording or a whole clause from the profile / resume. When something does not fit, a
 * shorter variant is used; text is never sliced, so the ask always survives.
 */
import type { OutreachDraft, OutreachDraftParams } from '../ai-provider';
import { numberTokens } from './fact-bank';
import { checkStyle, simplifyWords } from './humanizer';
import { isPrivateLine, voiceForTone } from './outreach-context';
import { extractSkills, extractTechSkills, sameSkill } from './skills';

export const LINKEDIN_NOTE_MAX = 300;
export const LINKEDIN_DM_MAX = 900;
export const LINKEDIN_NOTE_DEFAULT = 200;

export function isLinkedInNote(params: Pick<OutreachDraftParams, 'variant' | 'maxChars'>): boolean {
  // Older clients identified notes by the composer limit alone.
  return params.variant === 'note' ||
    (params.variant === undefined && params.maxChars !== undefined && params.maxChars <= LINKEDIN_NOTE_MAX);
}

export function linkedinLimit(params: Pick<OutreachDraftParams, 'variant' | 'maxChars'>): number {
  const note = isLinkedInNote(params);
  if (params.maxChars !== undefined && params.maxChars >= 50) {
    return Math.min(params.maxChars, note ? LINKEDIN_NOTE_MAX : LINKEDIN_DM_MAX);
  }
  return note ? LINKEDIN_NOTE_DEFAULT : LINKEDIN_DM_MAX;
}

export function linkedinFirstName(name?: string | null): string {
  const value = name?.trim() || '';
  if (/^(?:linkedin member|recruiter|unknown)$/i.test(value)) return '';
  const first = value.split(/\s+/).find((part) => !/^(?:mr|mrs|ms|mx|miss|dr|prof)\.?$/i.test(part))?.replace(/[.,]$/, '');
  return first && /^\p{L}[\p{L}\p{M}'’-]*$/u.test(first) ? first : '';
}

const STOP = new Set(['the', 'and', 'for', 'with', 'you', 'our', 'are', 'will', 'have', 'this', 'that', 'from', 'your', 'role', 'work', 'team']);
function words(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9+#.]{2,}/g) ?? []).map((w) => w.replace(/\.+$/, '')).filter((w) => w.length > 1 && !STOP.has(w));
}

export interface OutreachFact {
  title: string;
  /** Employer; empty for projects. */
  company: string;
  role: string;
  detail: string;
  tech: string[];
  score: number;
  current: boolean;
  /** Bullets of this entry, best evidence for the target first. */
  points: string[];
}

const TECH_ROLE =
  /\b(engineer|developer|sde|swe|sre|backend|frontend|full[\s-]?stack|software|data|ml|ai|devops|mobile|android|ios|analyst|architect|qa|security)\b/i;

const pointsOf = (detail: string): string[] =>
  detail
    .split(/\r?\n|(?<=[.!?])\s+(?=[A-Z])|\s[•▪●]\s/)
    .map((l) => l.replace(/^[\s\-•*–·▪●]+/, '').replace(/\s+/g, ' ').trim())
    .filter((l) => l.length >= 8 && !isPrivateLine(l));

/** Pick profile + resume facts that are safe to cite (never invents anything), ranked by relevance to role/JD. */
export function pickOutreachFacts(params: OutreachDraftParams): {
  skills: string[];
  relevantSkills: string[];
  highlight: string | null;
  headline: string;
  experiences: OutreachFact[];
  projects: OutreachFact[];
} {
  const profile = params.profile;
  const rd = (params.resumeData ?? {}) as {
    skills?: unknown;
    experiences?: Array<{ company?: string; designation?: string; description?: string | null; isCurrent?: boolean; endDate?: string | null }>;
    projects?: Array<{ title?: string; description?: string | null; technologies?: string[] }>;
  };
  const roleText = `${params.roleTitle || ''} ${params.context || ''}`;
  const target = new Set(words(roleText));
  const targetSkills = extractSkills(roleText);
  const isTechRole = TECH_ROLE.test(roleText);
  const overlap = (text: string) => {
    const wordHits = new Set(words(text).filter((w) => target.has(w))).size;
    const textSkills = extractTechSkills(text);
    const skillHits = textSkills.filter((s) => targetSkills.some((t) => sameSkill(t, s))).length * 2;
    const techSignal = isTechRole ? (textSkills.length > 0 ? 0.5 : 0) + (TECH_ROLE.test(text) ? 0.5 : 0) : 0;
    return wordHits + skillHits + techSignal;
  };
  const rankPoints = (detail: string) =>
    pointsOf(detail)
      .map((p, i) => ({ p, s: overlap(p) + (numberTokens(p).length ? 1.5 : 0) - i * 0.05 }))
      .sort((a, b) => b.s - a.s)
      .map((x) => x.p);

  const resumeSkills = Array.isArray(rd.skills) ? (rd.skills.filter((x) => typeof x === 'string') as string[]) : [];
  const allSkills = Array.from(new Set([...(profile.skills ?? []).map((s) => s.name), ...resumeSkills].filter(Boolean)));
  // Alias-aware whole-word match: a plain substring test finds "Go" in "good" and "R" in everything.
  const lowerRole = roleText.toLowerCase();
  const mentioned = (s: string) => {
    if (targetSkills.some((t) => sameSkill(t, s))) return true;
    if (s.trim().length < 3 || extractSkills(s).length) return false;
    const esc = s.trim().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![a-z0-9])${esc}(?![a-z0-9])`).test(lowerRole);
  };
  const relevantSkills = allSkills.filter(mentioned);
  const skills = (relevantSkills.length ? relevantSkills : allSkills).slice(0, 5);

  // The same job can be in the profile and in the resume: keep one entry with the evidence from both.
  const merged = new Map<string, { company: string; role: string; details: string[]; current: boolean }>();
  for (const e of [...(profile.experiences ?? []), ...(rd.experiences ?? [])]) {
    const company = (e.company || '').trim();
    const role = (e.designation || '').trim();
    if (!company && !role) continue;
    const key = `${company.toLowerCase()}|${role.toLowerCase()}`;
    const cur = merged.get(key) ?? { company, role, details: [], current: false };
    if (e.description?.trim()) cur.details.push(e.description.trim());
    cur.current = cur.current || e.isCurrent === true || /present|current/i.test(e.endDate || '');
    merged.set(key, cur);
  }
  const experiences: OutreachFact[] = [...merged.values()]
    .map((e, i) => {
      const detail = e.details.join('\n');
      return {
        title: [e.role, e.company].filter(Boolean).join(' at '),
        company: e.company,
        role: e.role,
        detail,
        tech: [],
        current: e.current,
        points: rankPoints(detail),
        score: overlap(`${e.role} ${detail}`) * 3 - i * 0.1,
      };
    })
    .sort((a, b) => b.score - a.score);

  const mergedProjects = new Map<string, { title: string; details: string[]; tech: string[] }>();
  for (const p of [...(profile.projects ?? []), ...(rd.projects ?? [])]) {
    const title = (p.title || '').trim();
    if (!title) continue;
    const cur = mergedProjects.get(title.toLowerCase()) ?? { title, details: [], tech: [] };
    if (p.description?.trim()) cur.details.push(p.description.trim());
    cur.tech.push(...(p.technologies ?? []).filter((t) => t && !cur.tech.some((x) => sameSkill(x, t))));
    mergedProjects.set(title.toLowerCase(), cur);
  }
  const projects: OutreachFact[] = [...mergedProjects.values()]
    .map((p, i) => {
      const detail = p.details.join('\n');
      return {
        title: p.title,
        company: '',
        role: '',
        detail,
        tech: [...p.tech].sort((a, b) => Number(mentioned(b)) - Number(mentioned(a))),
        current: false,
        points: rankPoints(detail),
        score: overlap(`${p.title} ${detail} ${p.tech.join(' ')}`) * 3 - i * 0.1,
      };
    })
    .sort((a, b) => b.score - a.score);

  const top = experiences[0];
  const headline = profile.currentDesignation || experiences.find((e) => e.current)?.role || '';
  return { skills, relevantSkills, highlight: top?.title || null, headline, experiences, projects };
}

function withArticle(phrase: string): string {
  const clean = (phrase || '').trim();
  if (/^(a|an|the)\s+/i.test(clean)) return clean;
  const firstWord = clean.split(/[\s/-]+/)[0] || '';
  // Acronyms are read letter by letter: "an SDE", "an ML engineer", but "a UI designer".
  if (/^(SDE|SRE|ML|LLM|SQL|NLP|HR|MBA|MCA|MSC|R&D|API|AWS)$/i.test(firstWord)) return `an ${clean}`;
  if (/^(UI|UX|uni|use|user|euro)/i.test(firstWord)) return `a ${clean}`;
  return /^[aeiou]/i.test(firstWord) ? `an ${clean}` : `a ${clean}`;
}

// ---- turning a resume bullet into a sentence ----------------------------------------------------------------------

const IRREGULAR_PAST = new Set(
  'built rebuilt wrote rewrote led ran made cut grew set drove won taught sped held took brought gave kept oversaw began chose sold spoke put did went became'.split(' '),
);
/** End in -ed but usually start a noun phrase ("Distributed systems design"). */
const NOT_A_VERB = new Set('embedded distributed advanced based speed need feed seed related unified'.split(' '));
const BASE_TO_PAST: Record<string, string> = {
  develop: 'developed',
  create: 'created',
  implement: 'implemented',
  manage: 'managed',
  maintain: 'maintained',
  collaborate: 'collaborated',
  optimize: 'optimized',
  optimise: 'optimised',
  integrate: 'integrated',
  deploy: 'deployed',
  write: 'wrote',
  improve: 'improved',
  automate: 'automated',
  analyze: 'analyzed',
  analyse: 'analysed',
  handle: 'handled',
  reduce: 'reduced',
  deliver: 'delivered',
};

export interface Clause {
  /** "I <text>" reads correctly when verb is true; otherwise it is a noun phrase. */
  verb: boolean;
  text: string;
}

/** "Built X" -> {verb, "built X"}; "REST APIs development" -> noun phrase with its casing kept. */
export function toClause(point: string): Clause {
  let t = simplifyWords(point.replace(/^[\s\-•*–·▪●]+/, '').replace(/\s+/g, ' ').trim())
    .replace(/[.;,:\s]+$/, '')
    .replace(/^I\s+(?:have\s+)?/i, '');
  t = t.replace(/^(?:successfully|actively|effectively|independently|single-handedly)\s+(?=\w)/i, '');
  if (/^responsible for\b/i.test(t)) return { verb: true, text: `was r${t.slice(1)}` };
  const first = (t.match(/^[A-Za-z-]+/)?.[0] ?? '').toLowerCase();
  const lowerFirst = () => first + t.slice(first.length);
  if (BASE_TO_PAST[first]) {
    const rest = t.slice(first.length).replace(/^(\s+and\s+|,\s*)([a-z]+)\b/i, (m, sep: string, w: string) => (BASE_TO_PAST[w.toLowerCase()] ? `${sep}${BASE_TO_PAST[w.toLowerCase()]}` : m));
    return { verb: true, text: `${BASE_TO_PAST[first]}${rest}` };
  }
  if (IRREGULAR_PAST.has(first) || (/[a-z]{2}ed$/.test(first) && !NOT_A_VERB.has(first))) return { verb: true, text: lowerFirst() };
  if (/[a-z]{3}ing$/.test(first) && /\s/.test(t)) return { verb: true, text: `worked on ${lowerFirst()}` };
  return { verb: false, text: t };
}

/** The clause in full, then shorter versions that end at a natural break. Never cut inside a phrase. */
function shorter(text: string): string[] {
  const out = [text];
  for (const m of [...text.matchAll(/[,;]\s|\s[-–—]\s|\s(?=(?:which|resulting in|using)\s)/g)].reverse()) {
    const head = text.slice(0, m.index).replace(/[,;\s]+$/, '');
    if (head.length >= 24 && head.split(/\s+/).length >= 5) out.push(head);
  }
  return out;
}

const uncapArticle = (t: string) => t.replace(/^(An?|The)\s/, (m) => m.toLowerCase());

/** One line about a job, longest first. */
function experienceLines(e: OutreachFact, style: 'short' | 'full'): string[] {
  const out: string[] = [];
  for (const p of e.points.slice(0, 3)) {
    const c = toClause(p);
    for (const t of shorter(c.text)) {
      if (style === 'short') {
        if (!c.verb) continue;
        out.push(e.company ? `At ${e.company}, I ${t}.` : `As ${withArticle(e.role)}, I ${t}.`);
      } else {
        const lead = `I ${e.current ? 'work' : 'worked'} as ${e.role ? withArticle(e.role) : 'part of the team'}${e.company ? ` at ${e.company}` : ''}`;
        out.push(c.verb ? `${lead}, where I ${t}.` : `${lead}. My work there covered ${t}.`);
      }
    }
  }
  if (style === 'full') out.push(`I ${e.current ? 'work' : 'worked'} as ${e.role ? withArticle(e.role) : 'part of the team'}${e.company ? ` at ${e.company}` : ''}.`);
  return out;
}

function projectLines(p: OutreachFact, also: boolean): string[] {
  const out: string[] = [];
  const i = also ? 'I also' : 'I';
  for (const point of p.points.slice(0, 2)) {
    const c = toClause(point);
    const named = extractSkills(point);
    const tech = p.tech.filter((t) => !named.some((n) => sameSkill(n, t))).slice(0, 3);
    const stack = tech.length ? ` (${tech.join(', ')})` : '';
    for (const t of shorter(c.text)) out.push(c.verb ? `For my project ${p.title}${stack}, I ${t}.` : `${i} built ${p.title}${stack}: ${uncapArticle(t)}.`);
  }
  const stack = p.tech.length ? ` with ${p.tech.slice(0, 3).join(', ')}` : '';
  out.push(`${i} built ${p.title}${stack}.`);
  return out;
}

// ---- wording ------------------------------------------------------------------------------------------------------

function describeTarget(params: OutreachDraftParams): { target: string; specific: boolean; short: string } {
  const role = params.roleTitle?.trim().replace(/\s+(?:roles?|positions?)$/i, '');
  const company = params.company?.trim();
  const hasPost = Boolean(params.context?.trim()) && params.contextKind !== 'NONE' && params.contextKind !== undefined;
  if (role && (company || hasPost)) {
    return { target: `the ${role} role${company ? ` at ${company}` : ''}`, specific: true, short: `the ${role} role` };
  }
  if (role) return { target: `${role} roles`, specific: false, short: `${role} roles` };
  if (company) return { target: `opportunities at ${company}`, specific: false, short: `roles at ${company}` };
  return { target: 'open roles on your team', specific: false, short: 'open roles' };
}

/** True when the post itself talks about this role, so "your post about the X role" is a fact and not a guess. */
function postIsAboutRole(params: OutreachDraftParams): boolean {
  const ctx = new Set(words(params.context || ''));
  const role = words(params.roleTitle || '');
  return role.length > 0 && role.filter((w) => ctx.has(w)).length >= Math.ceil(role.length / 2);
}

function openerFor(params: OutreachDraftParams): string {
  const { target, specific } = describeTarget(params);
  switch (params.intent) {
    case 'REFERRAL':
      return `I'm interested in ${target}.${params.recipientRole ? ` I thought your perspective as ${withArticle(params.recipientRole)} would help.` : ''}`;
    case 'FOLLOW_UP':
      return `I'm following up on my earlier message about ${target}.`;
    case 'THANK_YOU':
      return `Thank you for speaking with me about ${target}.`;
    case 'REPLY':
      return `Thanks for your message about ${target}.`;
    default:
      if (params.contextKind === 'POST' && params.context?.trim()) {
        if (postIsAboutRole(params)) return `I saw your post about ${target}.`;
        // The post does not name this role, so do not write as if it did.
        const role = params.roleTitle?.trim();
        const at = params.company?.trim() ? ` at ${params.company.trim()}` : '';
        return role ? `I saw your post, and I'm looking for ${role} roles${at}.` : `I saw your post and I'm interested in ${target}.`;
      }
      if (specific) return `I'm applying for ${target}.`;
      return `${params.roleTitle?.trim() ? "I'm looking for" : "I'm interested in"} ${target}.`;
  }
}

function pickAllowed(options: string[], banned: string[] | undefined): string {
  return options.find((o) => checkStyle(o, { bannedPhrases: banned, checkRhythm: false }).phrases.length === 0) ?? options[options.length - 1];
}

function askFor(params: OutreachDraftParams): string {
  const { specific } = describeTarget(params);
  const banned = params.profile.preferences?.writing?.bannedPhrases;
  const cold = specific
    ? /recruit|talent|human resources|\bhr\b/i.test(params.recipientRole || '')
      ? ['Are you the right person to review my application for this role?', 'Who handles hiring for this role?']
      : params.recipientRole
        ? ['Would you take a look at my background for this opening?', 'Who handles hiring for this role?']
        : ['Would you be open to a short call about the role?', 'Who handles hiring for this role?']
    : ['Is your team hiring for this kind of work?', 'Who handles hiring on your team?'];
  switch (params.intent) {
    case 'REFERRAL':
      return pickAllowed(['If referrals are open for this role, would you feel comfortable passing my profile along?', 'Would you consider referring me for this role?'], banned);
    case 'FOLLOW_UP':
      return pickAllowed(['Is there anything else I can send that would help?', 'Can I send anything else?'], banned);
    case 'THANK_YOU':
      return pickAllowed(["I'm keen to continue, and I can send anything else you need.", 'Please tell me if you need anything else.'], banned);
    case 'REPLY':
      return pickAllowed(['I can share my resume or anything else you need.', 'Tell me what else you need from me.'], banned);
    default:
      return pickAllowed(cold, banned);
  }
}

/** Evidence in the order it should be used: the entry that fits this role best comes first. */
function rankEvidence(experiences: OutreachFact[], projects: OutreachFact[]): { exp?: OutreachFact; projects: OutreachFact[]; projectFirst: boolean } {
  const bestProject = projects[0];
  // An unrelated job says less than a related project.
  const exp = experiences[0] && !(experiences[0].score <= 0 && bestProject && bestProject.score > 0) ? experiences[0] : undefined;
  const related = projects.filter((p) => p.score > 0);
  return { exp, projects: related.length ? related : projects, projectFirst: Boolean(exp && bestProject && bestProject.score > exp.score * 1.5) };
}

function buildLinkedInDraft(
  params: OutreachDraftParams,
  { skills, headline, experiences, projects: allProjects }: ReturnType<typeof pickOutreachFacts>,
): OutreachDraft {
  const limit = linkedinLimit(params);
  const note = isLinkedInNote(params);
  const intent = params.intent ?? 'COLD';
  const first = linkedinFirstName(params.recruiterName);
  const hello = first ? `Hi ${first},` : 'Hi,';
  const signature = note ? '' : linkedinFirstName(params.profile.fullName);
  const { target, short, specific } = describeTarget(params);
  const banned = params.profile.preferences?.writing?.bannedPhrases;
  const voice = voiceForTone(params.profile.preferences?.writing?.voice, params.tone);
  const warm = voice === 'friendly' || voice === 'warm-concise';
  const { exp, projects, projectFirst } = rankEvidence(experiences, allProjects);
  const work = exp ? experienceLines(exp, 'short') : [];
  const topProject = projects[0];
  const project = topProject ? topProject.points.slice(0, 2).flatMap((point) => {
    const clause = toClause(point);
    return clause.verb ? shorter(clause.text).map((text) => `On ${topProject.title}, I ${text}.`) : [];
  }) : [];
  if (topProject) {
    const tools = topProject.tech.slice(0, 2).join(' and ');
    project.push(`I worked on ${topProject.title}${tools ? ` using ${tools}` : ''}.`);
  }
  const skill = skills[0] ? `I work with ${skills[0]}.` : '';
  const background = headline ? `I'm ${withArticle(headline)}.` : '';
  const evidence = intent === 'THANK_YOU' || intent === 'REPLY'
    ? ['']
    : [...(projectFirst ? [...project, ...work] : [...work, ...project]), skill, background, ''];

  const roleWords = words(params.roleTitle || '');
  const postWords = new Set(words(params.context || ''));
  const onTopicPost = params.contextKind === 'POST' && roleWords.length > 0 && roleWords.every((word) => postWords.has(word));
  const matchedHint = skills.slice(0, 2).join(' and ');
  const isExecRecipient = /\b(?:cto|ceo|chief technology officer|chief executive officer|co-?founder|founder)\b/i.test(params.recipientRole || '');
  const openers: Record<NonNullable<OutreachDraftParams['intent']>, string[]> = {
    COLD: [
      onTopicPost && voice !== 'direct'
        ? `I saw your post about ${target}.`
        : isExecRecipient
          ? `Applying for ${target} and wanted to reach out directly.`
          : `I'm interested in ${target}.`,
      `I'm interested in ${short}.`,
    ],
    REFERRAL: [
      params.recipientRole
        ? `${hello ? 's' : 'S'}aw your work as ${withArticle(params.recipientRole)} — I'm applying for ${target}.`
        : `I'm applying for ${target}.`,
      `I'm interested in ${target}.`,
      `I'm interested in ${short}.`,
    ],
    FOLLOW_UP: [`I'm following up on my message about ${target}.`, `Following up on ${short}.`],
    THANK_YOU: [`Thanks for speaking with me about ${target}.`, 'Thanks for speaking with me.'],
    REPLY: ['Thanks for getting back to me.'],
  };
  const questions: Record<NonNullable<OutreachDraftParams['intent']>, string[]> = {
    COLD: note
      ? [warm ? 'Would you be open to connecting?' : 'Could we connect?', 'Could we connect?']
      : specific
        ? isExecRecipient
          ? ['Open to a quick 10-min chat if relevant?', 'Would it help if I sent my resume?']
          : [warm ? 'Would it help if I sent my resume?' : 'Could I send you my resume?', 'Who handles this role?']
        : ['Is your team hiring at the moment?', 'Who handles hiring?'],
    REFERRAL: note
      ? ['Would you be open to connecting?', 'Could we connect?']
      : ['If referrals are open, would you feel comfortable referring me?', 'Would you be comfortable referring me for this role?', 'Are employee referrals open for this role?'],
    FOLLOW_UP: ['Is there anything else I can share?', 'Could I send anything else?'],
    THANK_YOU: ["I'd be glad to continue the conversation.", 'I appreciate your time.'],
    REPLY: ['Is there anything else I can share?', 'What else would help?'],
  };
  const skillEvidence = matchedHint ? `I work with ${matchedHint}.` : skill;
  const noteEvidence = intent === 'THANK_YOU' || intent === 'REPLY'
    ? ['']
    : [skillEvidence, ...evidence];
  const proofList = note ? noteEvidence : evidence;
  const ask = pickAllowed(questions[intent], banned);
  const alternateAsks = [...new Set([ask, ...questions[intent].filter((text) => checkStyle(text, { bannedPhrases: banned, checkRhythm: false }).ok)])];
  // Whole variants keep the context and the ask intact, even in a small composer.
  for (const opener of [...new Set(openers[intent])]) {
    for (const proof of [...new Set(proofList)].filter((text) => checkStyle(text, { bannedPhrases: banned, checkRhythm: false }).ok)) {
      for (const question of alternateAsks) {
        const body = note
          ? [hello, opener, proof, question].filter(Boolean).join(' ')
          : [hello, opener, proof, question, signature].filter(Boolean).join('\n\n');
        if (body.length <= limit) return { subject: '', body };
        if (signature) {
          const unsigned = body.slice(0, -(signature.length + 2));
          if (unsigned.length <= limit) return { subject: '', body: unsigned };
        }
      }
    }
  }
  const brief = [hello, ask].join(' ');
  return { subject: '', body: brief.length <= limit ? brief : ask };
}

/** Break generated prose at natural topic changes. Never reformat saved user templates. */
export function separateOutreachPoints(body: string): string {
  return body
    .replace(/^(\b(?:Hi|Hey|Hello|Dear)(?: [^,\n]{1,45})?,)\s+/i, '$1\n\n')
    .replace(/[ \t]+(?=• )/g, '\n')
    .replace(/([.!?])\s+(?=(?:At |On |In my |My |Outside |I |I'm |I've |I’d |I'd |Would |Could |Can |Are |Is |Do |Does |How |What |Please |Thanks |Thank you |[A-Z][\w-]*, I ))/g, '$1\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function roleSubject(target: string, matched: string[]): string {
  const unique = matched.filter((s) => !target.toLowerCase().includes(s.toLowerCase()));
  for (const count of [2, 1]) {
    const focus = unique.slice(0, count).join(' and ');
    if (focus && target.length + focus.length + 3 <= 70) return `${target} | ${focus}`;
  }
  return target;
}

export function buildTemplateOutreach(params: OutreachDraftParams): OutreachDraft {
  const facts = pickOutreachFacts(params);
  if (params.channel === 'LINKEDIN') return buildLinkedInDraft(params, facts);

  const { skills, headline, experiences, projects: allProjects } = facts;
  const profile = params.profile;
  const name = profile.fullName || '';
  const first = linkedinFirstName(params.recruiterName);
  const hi = first ? `Hi ${first},` : 'Hi,';
  const { exp, projects, projectFirst } = rankEvidence(experiences, allProjects);
  const opener = openerFor(params);
  const ask = askFor(params);
  const introduces = !params.intent || params.intent === 'COLD' || params.intent === 'REFERRAL';
  const years = profile.experienceYears ?? 0;
  const about = !introduces ? '' : headline ? `I'm ${withArticle(headline)}.` : years >= 1 ? `I have ${years} years of experience.`.replace(/^I have 1 years/, 'I have 1 year') : '';
  const skillLine = skills.length ? `Relevant toolkit: ${skills.join(', ')}.` : '';

  // ---- email ------------------------------------------------------------------------------------------------------
  const role = params.roleTitle?.trim();
  const company = params.company?.trim();
  const about1 = role ? `${role}${company ? ` at ${company}` : ''}` : company ? `opportunities at ${company}` : 'open roles';
  const from = name ? ` - ${name}` : '';
  const subject =
    params.intent === 'FOLLOW_UP'
      ? `Following up: ${about1}${from}`
      : params.intent === 'THANK_YOU'
        ? `Thank you: ${about1}${from}`
        : params.intent === 'REFERRAL'
          ? `Referral request: ${about1}${from}`
          : params.intent === 'REPLY'
            ? `Re: ${about1}`
            : role
              ? roleSubject(about1, facts.relevantSkills)
              : `Interested in ${about1}${from}`;
  const fit = (lines: string[], max: number) => lines.find((l) => l.length <= max) ?? lines[lines.length - 1] ?? '';
  const expShort = exp ? experienceLines(exp, 'short') : [];
  const expLine = exp ? fit(expShort.length ? expShort : experienceLines(exp, 'full'), 220) : '';
  const projLine = projects[0] ? fit(projectLines(projects[0], false), 200) : '';
  const projLine2 = introduces && !expLine && projects[1]?.score > 0 ? fit(projectLines(projects[1], false), 190) : '';
  const evidence = (introduces
    ? projectFirst
      ? [projLine, expLine, projLine2]
      : [expLine, projLine, projLine2]
    : [projectFirst || !expLine ? projLine : expLine]
  )
    .filter(Boolean)
    .slice(0, 2);
  const middle = evidence.length > 0
    ? [
        ...evidence.map((line) => `• ${line}`),
        ...(facts.relevantSkills.length >= 2 && introduces ? [`\nMatched skills: ${facts.relevantSkills.slice(0, 5).join(', ')}`] : []),
      ].join('\n')
    : skillLine;
  const attachment = introduces && params.attachResume !== false ? "I've attached my resume." : '';
  const roleUrl = params.applicationUrl ? `Role link: ${params.applicationUrl}` : '';
  const signature =
    profile.preferences?.writing?.signature?.trim() ||
    ['Best regards,', name, [profile.phone, profile.email].filter(Boolean).join(' | '), profile.linkedinUrl ? `LinkedIn: ${profile.linkedinUrl}` : '']
      .filter(Boolean)
      .join('\n');
  const body = [hi, opener, evidence.length ? '' : about, middle, roleUrl, attachment, ask, signature].filter(Boolean).join('\n\n').trim();
  return { subject, body };
}

/** Other subjects the user can switch to, made only of the inputs and skills the candidate has. */
export function templateSubjects(params: OutreachDraftParams, first: string): string[] {
  if (params.channel !== 'EMAIL') return [];
  const role = params.roleTitle?.trim();
  const introduces = !params.intent || params.intent === 'COLD' || params.intent === 'REFERRAL';
  if (!role || !introduces) return first ? [first] : [];
  const at = `${role}${params.company?.trim() ? ` at ${params.company.trim()}` : ''}`;
  const focus = roleSubject(at, pickOutreachFacts(params).relevantSkills);
  return [...new Set([first, focus, at, `Question about the ${role} role`])].filter((s) => s && s.length <= 90).slice(0, 3);
}
