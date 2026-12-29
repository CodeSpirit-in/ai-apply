/**
 * Form-fill v2. Saved data answers everything it can first (no model, a few ms). What is left goes to the model in as
 * few calls as sensible: short fields in one compact call per batch, long questions drafted together, all in parallel
 * under one cap. Every value is validated before it leaves the API.
 */
import { countInternships, plainLabel, profileForApplication } from '@applypilot/ats-adapters';
import type { FormField } from '@applypilot/shared-types';
import { sanitizeUntrusted, wrapUntrusted } from '../../common/ai-guard';
import type { AIProvider } from '../ai-provider';
import {
  type AnswerContext,
  type AnswerResult,
  type FirstDraft,
  type QuestionType,
  answerQuestion,
  candidateBlock,
  draftTogether,
  hasReadyAnswer,
  isLongType,
  resolveFields,
  validateOption,
} from './answer-engine';
import { checkGrounding } from './grounding';
import { normalizeQuestion } from './answer-bank';
import { extractSkills, sameSkill } from './skills';
import { candidateSupportsValue } from './fact-bank';
import { compactJd } from './jd-brief';
import { TASK_CONFIG, parseJsonLoose } from './pipeline';

export interface FormFillResult {
  mappedValues: Record<string, string>;
  missingFields: string[];
  /** Per field: how it was answered, for the UI and telemetry. */
  details: Record<string, { type: QuestionType; source: AnswerResult['source'] | 'llm-map'; confidence: AnswerResult['confidence'] }>;
  /** Answers that need a human look. */
  needsReview: string[];
  /** Every field left empty (required or not) and why. */
  unanswered: Array<{ id: string; label: string; reason: string }>;
  /** Only with `fastOnly`: fields a second, normal call should send for AI answers. */
  pendingFieldIds: string[];
  usedLlm: boolean;
}

export type FormFillContext = AnswerContext & {
  screenText?: string;
  /** Approved answers close to this question, best first. */
  findApproved?: (question: string, type: QuestionType) => AnswerContext['similarApproved'];
};

const MAX_LONG_PER_CALL = 24;
const LLM_CONCURRENCY = 4;
const BATCH = 25;

interface Pending {
  f: FormField;
  type: QuestionType;
  /** The value we know when no option says exactly that. */
  known?: string;
}

const fieldQ = (f: FormField) => ({ label: f.label, fieldType: f.type, options: f.options, maxLength: f.maxLength, placeholder: f.placeholder });

/** An explicitly labelled line can answer a short field even when the resume parser missed it. */
function resumeLineAnswer(field: FormField, lines: string[]): string | null {
  if (!['text', 'select'].includes(field.type) || /\b(?:password|secret|api key|access token|private key|bank account|card number)\b/i.test(field.label)) return null;
  const label = plainLabel(field.label);
  const cap = Math.min(field.maxLength || 120, 160);
  const values = new Set<string>();
  for (const line of lines) {
    const match = line.match(/^\s*(?:[-•]\s*)?([^:]{2,100}):\s*(.{1,160})$/);
    if (!match || plainLabel(match[1]) !== label) continue;
    const value = sanitizeUntrusted(match[2], 160).text;
    if (!value || value.length > cap || /^(?:unknown|not specified|n\/?a|none|-)$/i.test(value)) continue;
    const accepted = validateOption(value, field.options);
    if (accepted) values.add(accepted);
  }
  return values.size === 1 ? [...values][0] : null;
}

/** Same provider, but at most `max` model calls at a time across every part of the form. */
function withCallLimit(provider: AIProvider, max: number): AIProvider {
  let active = 0;
  const waiting: Array<() => void> = [];
  const limited = Object.create(provider) as AIProvider;
  limited.generateJson = async (params) => {
    if (active >= max) await new Promise<void>((resolve) => waiting.push(resolve));
    else active++;
    try {
      return await provider.generateJson(params);
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
  return limited;
}

const chunk = <T>(items: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

function buildShortPrompt(batch: Pending[], ctx: FormFillContext): string {
  return [
    'Fill each form field using ONLY the verified data below (both FACTS and RESUME TEXT). Return JSON {"values": {"<fieldId>": string|null}, "evidence": {"<fieldId>": "<fact id or resume>"}}.',
    'Check the selected resume first, including its text excerpt. Use profile facts to fill gaps. For fields with options, return one exact option only when the candidate’s evidence supports it. A "known" value is authoritative. Keep text answers to one short sentence. Return null when the candidate has not supplied the requested fact.',
    'For Yes/No fields answer "Yes" only when one fact or the resume text proves it and give that fact id (or "resume") in "evidence"; otherwise null. A missing skill is null, not "No".',
    'Do not include salary, notice period or demographic data.',
    `Fields: ${JSON.stringify(
      batch.map(({ f, known }) => ({
        id: f.id,
        label: sanitizeUntrusted(f.label, 200).text,
        type: f.type,
        options: f.options?.slice(0, 80),
        maxLength: f.maxLength,
        known,
      })),
    )}`,
    `DerivedMetrics: ${JSON.stringify({ totalExperienceYears: ctx.profile.experienceYears ?? null, verifiedInternshipCount: countInternships(ctx.profile, ctx.resumeText) })}`,
    candidateBlock(ctx, batch.map(({ f }) => f.label), 12),
    ctx.job?.title ? `Role applied for: ${[ctx.job.title, ctx.job.company].filter(Boolean).join(' at ')}` : '',
    wrapUntrusted('job_description', compactJd(ctx.job?.description, 1200), 1300),
    ctx.screenText ? wrapUntrusted('page_text', ctx.screenText, 1000) : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export async function mapFormFields(fields: FormField[], input: FormFillContext, opts: { fastOnly?: boolean } = {}): Promise<FormFillResult> {
  const out: FormFillResult = { mappedValues: {}, missingFields: [], details: {}, needsReview: [], unanswered: [], pendingFieldIds: [], usedLlm: false };
  const leaveEmpty = (f: FormField, reason: string) => {
    out.unanswered.push({ id: f.id, label: f.label, reason });
    if (f.required) out.missingFields.push(f.label);
  };

  // ---- 1. everything saved data can answer --------------------------------------------------------------------
  const profile = profileForApplication(input.profile, input.resumeData);
  const resolved = resolveFields(fields, profile);
  const resumeLines = (input.resumeText ?? '').slice(0, 30000).split(/\r?\n/);
  const shortFields: Pending[] = [];
  const longFields: Pending[] = [];
  for (const f of fields) {
    const r = resolved.get(f.id)!;
    if (r.type === 'file') continue;
    const fromResume = !r.answer && r.needsAi && r.type === 'identity' ? resumeLineAnswer(f, resumeLines) : null;
    const answer = r.answer ?? fromResume;
    if (answer) {
      out.mappedValues[f.id] = answer;
      out.details[f.id] = { type: r.type, source: 'structured', confidence: r.confidence ?? 'HIGH' };
      if (r.confidence === 'MEDIUM') out.needsReview.push(f.label);
    } else if (r.needsAi) (isLongType(r.type) ? longFields : shortFields).push({ f, type: r.type, known: r.known });
    else leaveEmpty(f, r.missing ?? 'not in your resume or profile');
  }
  const finish = () => {
    // Independently drafted answers can repeat across parallel batches. Keep only the first
    // when two genuinely different prompts received the same paragraph.
    const answered = new Map<string, string>();
    for (const { f } of longFields) {
      const text = out.mappedValues[f.id]?.trim().replace(/\s+/g, ' ').toLowerCase();
      if (!text || text.length < 60) continue;
      const question = normalizeQuestion(f.label, input.job?.company);
      if (answered.has(text) && answered.get(text) !== question) {
        delete out.mappedValues[f.id];
        delete out.details[f.id];
        leaveEmpty(f, 'This draft repeats another answer. Please give a different example.');
      } else answered.set(text, question);
    }
    out.missingFields = [...new Set(out.missingFields)];
    out.needsReview = [...new Set(out.needsReview)].filter((label) => fields.some((f) => f.label === label && out.mappedValues[f.id]));
    return out;
  };

  const canUseLlm = input.provider.isConfigured() && input.provider.providerName !== 'mock';
  if (opts.fastOnly) {
    for (const { f } of [...shortFields, ...longFields]) {
      if (canUseLlm) out.pendingFieldIds.push(f.id);
      else leaveEmpty(f, 'needs an AI key');
    }
    return finish();
  }

  const ctx: FormFillContext = { ...input, profile, provider: withCallLimit(input.provider, LLM_CONCURRENCY), useCache: true };

  // ---- 2. short fields: one compact, fact-based call per batch ---------------------------------------------------
  const runShort = async (batch: Pending[]) => {
    let values: Record<string, unknown> = {};
    let evidence: Record<string, unknown> = {};
    try {
      const res = await ctx.provider.generateJson({ system: 'You are a careful form-filling assistant. Truth over completeness.', prompt: buildShortPrompt(batch, ctx), ...TASK_CONFIG.map });
      const parsed = parseJsonLoose<{ values?: Record<string, unknown>; evidence?: Record<string, unknown> }>(res.data);
      values = parsed?.values ?? {};
      evidence = parsed?.evidence ?? {};
      out.usedLlm = true;
    } catch {
      for (const { f } of batch) leaveEmpty(f, 'AI is not available right now');
      return;
    }
    for (const { f, type, known } of batch) {
      const raw = values[f.id];
      let value = validateOption(typeof raw === 'string' ? raw.trim() : null, f.options);
      if (value && type === 'yes_no') {
        const cited = String(evidence[f.id] ?? '').trim();
        const fact = ctx.bank.facts.find((x) => x.id === cited);
        const proof = fact ? [fact.title, fact.text, ...fact.skills].join(' ') : cited.toLowerCase() === 'resume' ? ctx.resumeText : null;
        const labelWords = f.label
          .toLowerCase()
          .split(/[^a-z0-9+#.]+/)
          .filter((w) => w.length >= 3 && !/^(are|you|your|have|has|had|ever|with|any|the|and|for|that|this|from|been|can|will|would|did|does|do|work|working|worked|experience|experienced|years?|year|months?|proficient|familiar|knowledge|skill|skills|willing|able|comfortable)$/.test(w));
        const asked = extractSkills(f.label);
        const shown = extractSkills(proof ?? '');
        const proofWords = new Set(proof?.toLowerCase().split(/[^a-z0-9+#]+/));
        const relevant = asked.length
          ? asked.every((skill) => shown.some((s) => sameSkill(s, skill)))
          : labelWords.some((w) => proofWords.has(w));
        if (!/^\s*(yes|y|true)\b/i.test(value) || !relevant || /\b\d+\+?\s*(?:years?|yrs?|months?)\b/i.test(f.label)) value = null;
      } else if (value) {
        const knownOption = known ? validateOption(known, [value]) === value : false;
        // The posting supplies context, but it cannot verify any value about the candidate.
        if (!knownOption && !candidateSupportsValue(ctx.bank, value)) value = null;
        else if (!f.options?.length && !checkGrounding(value, ctx.bank).ok) value = null;
      }
      if (!value) {
        leaveEmpty(f, 'not in your profile or resume');
        continue;
      }
      const cap = f.maxLength && f.maxLength > 0 ? Math.min(f.maxLength, 500) : 500;
      if (!f.options?.length && value.length > cap) {
        leaveEmpty(f, 'Answer exceeds the field limit. Please shorten it.');
        continue;
      }
      out.mappedValues[f.id] = value;
      out.details[f.id] = { type, source: 'llm-map', confidence: 'MEDIUM' };
      if (f.options?.length) out.needsReview.push(f.label);
    }
  };

  // ---- 3. long questions: drafted together when there are many, each checked (and repaired) on its own --------------
  const runLong = async (group: Pending[]) => {
    const items = group.map((p) => ({ ...p, id: p.f.id, q: fieldQ(p.f), similar: ctx.findApproved?.(p.f.label, p.type) ?? ctx.similarApproved }));
    const together = items.filter((i) => i.type !== 'cover_letter' && !hasReadyAnswer(i.q, { ...ctx, similarApproved: i.similar }));
    let drafts = new Map<string, FirstDraft>();
    if (together.length > 1) drafts = await draftTogether(together, ctx).catch(() => new Map<string, FirstDraft>());
    await Promise.all(
      items.map(async ({ f, q, id, similar }) => {
        const r = await answerQuestion(q, { ...ctx, similarApproved: similar }, drafts.get(id)).catch(() => null);
        if (r?.source === 'llm') out.usedLlm = true;
        if (!r?.answer) return leaveEmpty(f, r?.missingInformation[0] ?? 'AI is not available right now');
        out.mappedValues[f.id] = r.answer;
        out.details[f.id] = { type: r.type, source: r.source, confidence: r.confidence };
        if (r.confidence !== 'HIGH') out.needsReview.push(f.label);
      }),
    );
  };

  if (!canUseLlm) {
    for (const { f } of shortFields) leaveEmpty(f, 'needs an AI key');
    await runLong(longFields); // approved answers are still reused; nothing else is written
    return finish();
  }

  const letters = longFields.filter((p) => p.type === 'cover_letter');
  const questions = longFields.filter((p) => p.type !== 'cover_letter');
  // Up to four questions run as separate parallel calls (fastest); more are spread over four calls.
  const perCall = Math.max(1, Math.min(MAX_LONG_PER_CALL / LLM_CONCURRENCY, Math.ceil(questions.length / LLM_CONCURRENCY)));
  await Promise.all([...chunk(shortFields, BATCH).map(runShort), ...chunk(questions, perCall).map(runLong), ...letters.map((p) => runLong([p]))]);
  return finish();
}
