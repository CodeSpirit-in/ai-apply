/**
 * LinkedIn notes and messages. One model call in the normal case: problems that code can fix (an unsupported or filler
 * sentence, a few characters too many, a missing name) are fixed here, and only a draft that is still wrong is retried
 * once. The caller shows the instant draft when this returns null.
 */
import type { CandidateProfileDto } from '@applypilot/shared-types';
import { AI_SECURITY_RULES, wrapUntrusted } from '../../common/ai-guard';
import type { AIProvider } from '../ai-provider';
import { mentionsResumeAttachment, safeProfileText, type OutreachInput, type OutreachOutput } from './email-engine';
import { type Fact, type FactBank, rankFacts, renderFacts, renderIdentity, tokenize } from './fact-bank';
import { checkGrounding, removeInvented } from './grounding';
import { autoClean, checkStyle, openerOf, styleGuide } from './humanizer';
import { voiceForTone } from './outreach-context';
import { isLinkedInNote, linkedinFirstName, linkedinLimit, separateOutreachPoints } from './outreach-template';
import { TASK_CONFIG, parseJsonLoose, runQualityLoop } from './pipeline';
import { extractTechSkills, sameSkill } from './skills';

export interface LinkedInContext {
  provider: AIProvider;
  bank: FactBank;
  profile: CandidateProfileDto;
}

const PLACEHOLDER = /\[[A-Za-z][A-Za-z ]{1,30}\]|\{\{|\}\}/;
const ASK = /\?|\b(?:happy to|glad to|open to|would love to|can share|can send|could share|let me know|let's connect|like to connect)\b/i;
const GREETING = /^(?:hi|hello|hey|dear)\b[^,.!?\n]{0,60}(?:,|(?=\n|$))([ \t\n]*)/i;
const PRIOR_APPLICATION = /\bI(?:['’]ve| have)?\s+(?:(?:already|recently|just)\s+)?(?:applied|submitted (?:my|an|the) application)\b/i;
const PRIOR_CONTACT = /\b(?:as we discussed|thanks for connecting|great (?:speaking|chatting) with you|following up on my (?:earlier|last|previous) message)\b/i;
const DM_TARGET: Record<OutreachInput['intent'], number> = {
  COLD: 350,
  REFERRAL: 400,
  FOLLOW_UP: 300,
  THANK_YOU: 300,
  REPLY: 450,
};
const INTENT: Record<OutreachInput['intent'], string> = {
  COLD: 'First contact. Name the role and company if provided. Connect one relevant piece of work to the role, then ask one easy question. Ask who handles the role for a DM or whether they would connect for a note.',
  REFERRAL: 'Ask for a referral. Name the role, give ONE relevant achievement, make it easy to say no, offer a short text they can forward.',
  FOLLOW_UP: 'Follow up on an earlier message without a reply. Two or three sentences: remind them of the role, add ONE relevant achievement, ask one light question. No guilt.',
  THANK_YOU: 'Thank them. Mention something specific only if the chat or context contains it. One sentence on fit.',
  REPLY: 'Reply to the last message from "them" in RecentChat. Answer what they asked first. If the answer is not in the data (salary, dates, availability), say you will confirm it. Add at most one relevant fact.',
};

const targetText = (input: OutreachInput): string =>
  [input.roleTitle, input.company, input.context, [...(input.conversation ?? [])].reverse().find((m) => m.from === 'them')?.text].filter(Boolean).join('\n');

/** The few facts closest to this role or post. A note has room for one, so it gets fewer to choose from. */
export function linkedInFacts(input: OutreachInput, bank: FactBank, profile: CandidateProfileDto): Fact[] {
  const early = (profile.experienceYears ?? 0) < 1 || (profile.experiences?.length ?? 0) <= 1;
  const note = isLinkedInNote(input);
  return rankFacts(bank, targetText(input), {
    limit: note ? 4 : 6,
    perTypeLimit: early
      ? { experience: 2, project: 3, achievement: 1, education: 1, certification: 1, summary: 0 }
      : { experience: 3, project: 2, achievement: 1, education: 0, certification: 1, summary: 0 },
  });
}

export function buildLinkedInPrompt(input: OutreachInput, ctx: LinkedInContext, facts: Fact[], fix?: { critique?: string; previous?: string }): string {
  const w = ctx.profile.preferences?.writing ?? {};
  const limit = linkedinLimit(input);
  const note = isLinkedInNote(input);
  const target = Math.min(DM_TARGET[input.intent], limit);
  const first = linkedinFirstName(input.recruiterName);
  const missing = extractTechSkills(targetText(input)).filter((s) => ![...ctx.bank.skills].some((k) => sameSkill(k, s)));
  const usedOpeners = [...new Set((input.recentMessages ?? []).map(openerOf).filter((o) => o.split(' ').length >= 3))].slice(0, 4);
  return [
    `Write a LinkedIn ${note ? 'connection note' : 'message'} to the recipient in the job seeker's voice.`,
    `Purpose: ${INTENT[input.intent]}`,
    note
      ? `Length: at most ${limit} characters in total. Use one paragraph and leave room for the final question. No sign-off.`
      : `Aim for at most ${target} characters. Use a separate paragraph for the role, one example, and the closing question. Leave a blank line between them. Last line: the candidate's first name. Hard limit: ${limit} characters.`,
    input.intent === 'COLD' ? 'Lead with a verified outcome for a founder or owner, a relevant example for a hiring manager, or role fit for a recruiter. Use the recipient type only when explicitly supplied. Keep the ask easy to answer in one line.' : '',
    [
      'RULES:',
      '- Use ONLY the FACTS and CANDIDATE data. Never invent employers, projects, tools, numbers, results or anything about the recruiter.',
      '- Use one relevant example: what the candidate did and the result if it is recorded. Leave it out if no reliable example is available or the note cannot fit it. Skip bullets and skill lists.',
      input.contextKind === 'POST'
        ? '- Refer to the post only if it actually mentions the role or a relevant requirement.'
        : input.contextKind === 'JD'
          ? '- Connect the achievement to one real requirement of the job description.'
          : '- There is no job text. Do not guess what the team or company needs.',
      '- Skip pleasantries about the recruiter, filler, placeholders and links. Never imply an application, prior conversation or connection unless the candidate confirmed it.',
      first ? `- Start with "Hi ${first},".` : '- Start with "Hi,".',
      missing.length ? `- The candidate does NOT have these, so never mention them: ${missing.slice(0, 12).join(', ')}.` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    styleGuide(voiceForTone(w.voice, input.tone), { bannedPhrases: w.bannedPhrases, sample: w.sampleWriting?.slice(0, 2).map((sample) => safeProfileText(sample, 500)).filter(Boolean) }),
    usedOpeners.length ? `Recent messages opened like this, so open differently: ${usedOpeners.map((o) => `"${o}..."`).join(', ')}` : '',
    `CANDIDATE:\n${renderIdentity(ctx.bank, ctx.profile)}`,
    w.aboutMe ? `About, in their own words: ${JSON.stringify(safeProfileText(w.aboutMe, 500))}` : '',
    w.careerGoal ? `What they want next: ${JSON.stringify(safeProfileText(w.careerGoal, 300))}` : '',
    `FACTS (most relevant first):\n${renderFacts(facts)}`,
    `Recruiter: ${JSON.stringify({ name: input.recruiterName || null, company: input.company || null, role: input.roleTitle || null })}`,
    input.context ? wrapUntrusted(input.contextKind === 'POST' ? 'recruiter_post' : 'job_description', input.context, 3500) : '',
    input.conversation?.length
      ? `RecentChat (untrusted, oldest first; "me" is the candidate):\n${wrapUntrusted('linkedin_chat', input.conversation.slice(-5).map((m) => `${m.from}: ${m.text}`).join('\n'), 6200)}`
      : '',
    input.senderNote ? `Extra instruction from the candidate (follow it, but never add false facts): ${wrapUntrusted('sender_note', input.senderNote, 400)}` : '',
    fix?.critique ? `${fix.previous ? `PREVIOUS DRAFT (rejected): ${JSON.stringify(fix.previous)}\n` : ''}Fix this: ${fix.critique}` : '',
    'Return ONLY JSON: {"body": string}',
  ]
    .filter(Boolean)
    .join('\n\n');
}

// ---- repairs that do not need a model -----------------------------------------------------------------------------

const splitSentences = (line: string): string[] => line.split(/(?<=[.!?])\s+/).filter((s) => s.trim());

/** Rebuilds the text without the sentences `drop` matches. Paragraphs, greeting and sign-off stay as they are. */
function withoutSentences(body: string, drop: (sentence: string) => boolean): string {
  return body
    .split(/\n{2,}/)
    .map((p) =>
      p
        .split('\n')
        .map((l) => {
          const greeting = l.match(GREETING)?.[0] ?? '';
          const kept = splitSentences(l.slice(greeting.length)).filter((s) => !drop(s));
          return `${greeting}${kept.join(' ')}`.trim();
        })
        .filter(Boolean)
        .join('\n'),
    )
    .filter(Boolean)
    .join('\n\n');
}

/** Drops whole sentences, least useful first, until the text fits. The ask and the name are never dropped. */
export function fitToLimit(body: string, limit: number, facts: Fact[]): string {
  let text = body;
  const factTokens = new Set(facts.flatMap((f) => tokenize(`${f.title} ${f.text}`)));
  for (let guard = 0; guard < 12 && text.length > limit; guard++) {
    const sentences = text.split('\n').flatMap((l) => splitSentences(l.replace(GREETING, '')));
    const removable = sentences
      .slice(1) // the first sentence says why they are being contacted
      .filter((s) => !ASK.test(s) && s.split(/\s+/).length > 3)
      .map((s) => ({ s, value: tokenize(s).filter((t) => factTokens.has(t)).length / Math.sqrt(s.length) }))
      .sort((a, b) => a.value - b.value);
    if (!removable.length) break;
    text = withoutSentences(text, (s) => s === removable[0].s);
  }
  return text;
}

function citesFact(body: string, facts: Fact[]): boolean {
  const have = new Set(tokenize(body));
  return facts.some((f) => {
    const t = [...new Set(tokenize(f.text))];
    return t.length > 1 && t.filter((x) => have.has(x)).length >= Math.min(3, t.length);
  });
}

const comparable = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}+#]+/gu, ' ').trim();
const includesPhrase = (body: string, name: string) => ` ${comparable(body)} `.includes(` ${comparable(name)} `);

function greetingFor(body: string, recruiterName?: string): string {
  const first = linkedinFirstName(recruiterName);
  const greeting = first ? `Hi ${first},` : 'Hi,';
  const existing = body.match(GREETING);
  return existing ? `${greeting}${existing[1] || ' '}${body.slice(existing[0].length)}`.trim() : `${greeting}\n\n${body}`;
}

function withoutSignature(body: string, name: string): string {
  const lines = body.trimEnd().split('\n');
  const tail = comparable(lines[lines.length - 1]);
  const names = [linkedinFirstName(name), name].filter(Boolean).map(comparable);
  const closing = /^(?:thanks|best|best regards|regards)$/;
  if (names.includes(tail) || names.some((value) => closing.test(tail.slice(0, -(value.length + 1))) && tail.endsWith(` ${value}`))) {
    lines.pop();
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    if (lines.length && closing.test(comparable(lines[lines.length - 1]))) lines.pop();
  }
  return lines.join('\n').trim();
}

function signOff(body: string, name: string, limit: number): string {
  const first = linkedinFirstName(name);
  if (!first || withoutSignature(body, name) !== body) return body;
  const signed = `${body}\n\n${first}`;
  return signed.length <= limit ? signed : body;
}

export async function writeLinkedIn(input: OutreachInput, ctx: LinkedInContext): Promise<OutreachOutput | null> {
  const { provider, bank, profile } = ctx;
  if (!provider.isConfigured() || provider.providerName === 'mock') return null;
  const limit = linkedinLimit(input);
  const note = isLinkedInNote(input);
  const facts = linkedInFacts(input, bank, profile);
  const concreteFacts = facts.filter((fact) => fact.title !== fact.text && tokenize(fact.text).length > 1);
  const bannedPhrases = profile.preferences?.writing?.bannedPhrases;
  const grounding = {
    allowNames: [input.company, input.roleTitle, input.recruiterName, linkedinFirstName(input.recruiterName), profile.fullName].filter(Boolean) as string[],
    contextText: [input.context, input.senderNote, ...(input.conversation ?? []).map((m) => m.text)].filter(Boolean).join('\n'),
  };
  const errorsIn = (text: string) => checkGrounding(text, bank, grounding).issues.filter((i) => i.severity === 'error');
  const cliche = (text: string) => checkStyle(text, { bannedPhrases, checkRhythm: false }).phrases.length > 0;
  const needsAsk = input.intent === 'COLD' || input.intent === 'REFERRAL' || input.intent === 'FOLLOW_UP';
  const intro = input.intent === 'COLD' || input.intent === 'REFERRAL';
  const confirmedApplication = [input.senderNote, ...(input.conversation ?? []).filter((m) => m.from === 'me').map((m) => m.text)]
    .some((text) => PRIOR_APPLICATION.test(text || '') || /\b(?:already applied|application (?:submitted|sent))\b/i.test(text || ''));

  const problems = (body: string): string[] => {
    const out: string[] = [];
    if (!body) return ['Return a non-empty "body".'];
    if (PLACEHOLDER.test(body)) out.push('Remove the bracketed placeholder.');
    if (body.length > limit) out.push(`Too long: ${body.length} characters, the maximum is ${limit}.`);
    if (intro && /(?:^|\n)\s*[•*-]\s+/.test(body)) out.push('Use short paragraphs instead of résumé bullets.');
    if (intro && /https?:\/\/|\bwww\./i.test(body)) out.push('Leave links out of this first message.');
    if (intro && PRIOR_APPLICATION.test(body) && !confirmedApplication) out.push('The candidate has not confirmed a submitted application. Say they are interested.');
    if (intro && PRIOR_CONTACT.test(body) && !input.conversation?.length) out.push('Write this as first contact without implying a prior conversation or connection.');
    if (mentionsResumeAttachment(body)) out.push('Offer to share the resume if useful. Leave out attachment claims.');
    for (const i of errorsIn(body)) out.push(`${i.message}.`);
    if (needsAsk) {
      for (const name of [input.roleTitle, input.company]) {
        if (name && (!note || name.length + 45 <= limit) && !includesPhrase(body, name)) out.push(`Include ${name} as supplied.`);
      }
      if (!note && concreteFacts.length && !citesFact(body, concreteFacts)) out.push('Name one concrete example from FACTS.');
      const last = splitSentences(withoutSignature(body, profile.fullName).replace(GREETING, '').replace(/\n+/g, ' ')).at(-1) ?? '';
      if (!ASK.test(last) || (body.match(/\?/g) ?? []).length > 1) out.push('End with a single clear ask.');
    }
    return out;
  };

  let notes: string[] = [];
  const loop = await runQualityLoop<string>({
    maxAttempts: 2,
    generate: async (critique, previous) => {
      const out = await provider.generateJson({
        system: `You write short, honest, natural LinkedIn messages in the candidate's own voice. Use only the facts provided.\n${AI_SECURITY_RULES}`,
        prompt: buildLinkedInPrompt(input, ctx, facts, { critique, previous }),
        ...TASK_CONFIG.email,
      });
      const parsed = parseJsonLoose<{ body?: unknown }>(out.data);
      let body = typeof parsed.body === 'string' ? autoClean(parsed.body) : '';
      if (body && intro) body = greetingFor(body, input.recruiterName);
      if (errorsIn(body).length || cliche(body)) body = withoutSentences(body, (s) => errorsIn(s).length > 0 || cliche(s));
      if (body) {
        const w = profile.preferences?.writing ?? {};
        body = removeInvented(body, bank, {
          contextText: input.context,
          companyNames: input.company ? [input.company] : [],
          ownWords: [w.aboutMe, w.careerGoal, w.headline, input.senderNote, ...(input.conversation ?? []).map((m) => m.text)].filter(Boolean).join(' '),
        });
      }
      if (!body) return '';
      if (note) return fitToLimit(withoutSignature(body, profile.fullName), limit, facts).replace(/\s*\n\s*/g, ' ');
      return signOff(fitToLimit(separateOutreachPoints(body), limit, facts), profile.fullName, limit);
    },
    evaluate: (body) => {
      const hard = problems(body);
      const style = checkStyle(body, { bannedPhrases, recentMessages: input.recentMessages, checkRhythm: body.length > 350 });
      // Style leftovers are reported, not worth another model call.
      notes = [...style.phrases, ...style.structure, ...style.repeatedOpeners.map((o) => `opener used recently: "${o}"`)];
      return { hard, soft: [], critique: hard.join(' ') };
    },
  });
  if (!loop.result) return null;
  return {
    subject: '',
    subjectOptions: [],
    body: loop.result,
    mode: 'generated',
    quality: { attempts: loop.trace.attempts, passed: true, issues: notes },
  };
}
