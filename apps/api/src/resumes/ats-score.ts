import type { ParsedResumeData } from '@applypilot/shared-types';
import { bulletsOf, resumeToText } from './resume-render';
import { type JobKeywords, jobKeywords, stem } from '../ai/quality/jd-brief';
import { canonicalSkill, extractSkills, sameSkill } from '../ai/quality/skills';
import { tokenize } from '../ai/quality/fact-bank';

/**
 * Transparent ATS-style estimate (0-100). No real ATS publishes its formula, so this is a proxy built from what
 * they are known to reward: JD keyword coverage, a matching title, standard sections, parseable structure and
 * bullets that start with an action and carry results. Every point is explained in `breakdown`.
 */

export interface AtsBreakdownItem {
  key: 'keywords' | 'title' | 'sections' | 'format' | 'content';
  label: string;
  score: number;
  max: number;
  notes: string[];
}

export interface AtsCheckItem {
  id: string;
  category: 'parse' | 'contact' | 'sections' | 'dates' | 'keywords' | 'writing';
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
  fix?: string;
  impactPts?: number;
}

export interface AtsFixItem {
  title: string;
  detail: string;
  impactPts: number;
  priority: 'high' | 'medium' | 'low';
}

export interface AtsWeakBullet {
  text: string;
  issues: string[];
}

export interface AtsReport {
  score: number;
  verdict: 'ATS_READY' | 'NEEDS_FIXES' | 'AT_RISK';
  grade: 'A' | 'B' | 'C' | 'D';
  atsCompatible: boolean;
  wordCount: number;
  estimatedPages: number;
  parsedExperienceYears: number | null;
  breakdown: AtsBreakdownItem[];
  checks: AtsCheckItem[];
  fixes: AtsFixItem[];
  keywords: {
    mustHaveMatched: string[];
    mustHaveMissing: string[];
    niceMatched: string[];
    niceMissing: string[];
    coveragePct: number;
  };
  keywordPlacement: {
    inExperienceOrProjects: string[];
    skillsOnly: string[];
    missing: string[];
  };
  weakBullets: AtsWeakBullet[];
  parsedPreview: string;
  /** Concrete next steps, most valuable first. */
  tips: string[];
  hasJd: boolean;
}

const ACTION_VERBS = new Set(
  `built developed designed implemented created led managed improved reduced increased optimized optimised launched delivered automated migrated integrated architected maintained wrote shipped analyzed analysed deployed configured tested debugged refactored scaled streamlined collaborated mentored owned drove initiated established coordinated resolved trained conducted presented negotiated generated achieved secured supported organized organised produced researched evaluated redesigned simplified accelerated cut grew won secured reviewed documented tracked trained taught planned prepared processed handled sourced hired onboarded recruited audited reconciled filed budgeted forecasted sold closed upsold marketed promoted edited published supervised guided coached advised assisted operated monitored inspected repaired installed assembled treated administered counselled scheduled arranged hosted ran set introduced replaced rewrote ported containerised containerized modelled modeled visualised visualized cleaned extracted scraped published extended added fixed made used served`.split(
    /\s+/,
  ),
);
const isAction = (w: string) => ACTION_VERBS.has(w) || (w.length > 5 && /(?:ated|ised|ized|ified|ened|ented|ished|osed|ured)$/.test(w));
const BUZZ = /(team player|hard[- ]working|results[- ]driven|detail[- ]oriented|self[- ]starter|go[- ]getter|passionate|synergy|think outside the box)/gi;
const METRIC = /\d[\d,.]*\s?(%|x\b|[kKmMbB]\b|\+|users|customers|requests|ms\b|seconds|hours|days|\$|₹|lpa)|\b(?:by|to|from|over|under)\s+\d/;

const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));
const pct = (num: number, den: number) => (den ? num / den : 0);

const WEAK_OPENER = /^(?:responsible\s+for|worked\s+on|helped\s+(?:with|in|to)|assisted\s+(?:with|in)|tasked\s+with|duties\s+included|involved\s+in|participated\s+in|part\s+of)\b/i;
const FIRST_PERSON = /\b(?:i|me|my|mine|myself|we|our|us)\b/i;
const NON_STANDARD_HEADING = /^(?:my\s+journey|what\s+i\s+do|who\s+am\s+i|where\s+i(?:'ve)?\s+been|my\s+story|about\s+me|toolbox|arsenal|superpowers|magic|highlights\s*&\s*wins|career\s+snapshot)\s*:?$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DATE_MONTH_YEAR = /^(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{4}$/i;
const DATE_SLASH = /^\d{1,2}[/-]\d{4}$/;
const DATE_ISO = /^\d{4}-\d{1,2}$/;
const DATE_YEAR_ONLY = /^\d{4}$/;

function parseMonthIndex(raw?: string | null): number | null {
  if (!raw) return null;
  const s = raw.trim();
  if (/present|current|now|till\s+date/i.test(s)) {
    const d = new Date();
    return d.getFullYear() * 12 + d.getMonth();
  }
  const iso = s.match(/^(\d{4})[-/](\d{1,2})/);
  if (iso) return Number(iso[1]) * 12 + Math.max(0, Number(iso[2]) - 1);
  const slash = s.match(/^(\d{1,2})[-/](\d{4})$/);
  if (slash) return Number(slash[2]) * 12 + Math.max(0, Number(slash[1]) - 1);
  const named = s.match(/^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{4})$/i);
  if (named) {
    const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    return Number(named[2]) * 12 + months.indexOf(named[1].toLowerCase());
  }
  const yr = s.match(/^(\d{4})$/);
  if (yr) return Number(yr[1]) * 12;
  return null;
}

function dateFormatStyle(raw: string): 'named' | 'slash' | 'iso' | 'year' | 'other' {
  const s = raw.trim();
  if (DATE_MONTH_YEAR.test(s)) return 'named';
  if (DATE_SLASH.test(s)) return 'slash';
  if (DATE_ISO.test(s)) return 'iso';
  if (DATE_YEAR_ONLY.test(s)) return 'year';
  return 'other';
}

function computeParsedExperienceYears(data: Partial<ParsedResumeData>): number | null {
  const ranges: Array<[number, number]> = [];
  for (const e of data.experiences ?? []) {
    const start = parseMonthIndex(e.startDate);
    const end = e.isCurrent ? parseMonthIndex('present') : parseMonthIndex(e.endDate ?? 'present');
    if (start !== null && end !== null && end >= start && end - start <= 12 * 45) {
      ranges.push([start, end]);
    }
  }
  if (!ranges.length) return null;
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [ranges[0]];
  for (let i = 1; i < ranges.length; i++) {
    const last = merged[merged.length - 1];
    if (ranges[i][0] <= last[1]) last[1] = Math.max(last[1], ranges[i][1]);
    else merged.push(ranges[i]);
  }
  const months = merged.reduce((sum, [s, e]) => sum + Math.max(1, e - s), 0);
  return Math.round((months / 12) * 10) / 10;
}

const BASE_VERB_TO_PAST: Record<string, string> = {
  build: 'Built',
  create: 'Created',
  develop: 'Developed',
  design: 'Designed',
  implement: 'Implemented',
  manage: 'Managed',
  maintain: 'Maintained',
  improve: 'Improved',
  optimize: 'Optimized',
  automate: 'Automated',
  deploy: 'Deployed',
  write: 'Wrote',
  lead: 'Led',
  reduce: 'Reduced',
  deliver: 'Delivered',
  integrate: 'Integrated',
  migrate: 'Migrated',
  refactor: 'Refactored',
  ship: 'Shipped',
  handle: 'Handled',
  work: 'Delivered',
  help: 'Supported',
  assist: 'Supported',
  support: 'Supported',
};

/**
 * Safe deterministic bullet polish: removes weak filler openers ("Responsible for", "Worked on", "Helped with")
 * and leading first-person pronouns ("I ", "We "), keeping every real fact, tool, and metric untouched.
 */
export function polishBullet(raw: string): string {
  let s = raw.replace(/^[-*•–·]\s*/, '').replace(/\s+/g, ' ').trim();
  if (!s) return s;
  s = s
    .replace(/^(?:i|we)\s+(?:have\s+)?/i, '')
    .replace(/^(?:was\s+|were\s+)?responsible\s+for\s+/i, '')
    .replace(/^(?:worked\s+on|helped\s+(?:with|in|to)|assisted\s+(?:with|in)|tasked\s+with|involved\s+in|participated\s+in)\s+/i, '')
    .replace(/\bmy\s+team\b/gi, 'the team')
    .replace(/\bour\s+team\b/gi, 'the team')
    .replace(/\b(?:my|our)\s+/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return raw.trim();
  // Convert leading gerund ("Building APIs..." -> "Built APIs...") or base verb ("Build APIs..." -> "Built APIs...")
  const m = s.match(/^([A-Za-z]+)\b(.*)$/);
  if (m) {
    const low = m[1].toLowerCase();
    if (BASE_VERB_TO_PAST[low]) s = `${BASE_VERB_TO_PAST[low]}${m[2]}`;
    else if (low.endsWith('ing') && low.length > 5 && BASE_VERB_TO_PAST[low.slice(0, -3)]) {
      s = `${BASE_VERB_TO_PAST[low.slice(0, -3)]}${m[2]}`;
    } else if (low === 'building') s = `Built${m[2]}`;
    else if (low === 'working') s = `Delivered${m[2]}`;
    else if (low === 'developing') s = `Developed${m[2]}`;
    else if (low === 'creating') s = `Created${m[2]}`;
    else if (low === 'managing') s = `Managed${m[2]}`;
    else if (low === 'improving') s = `Improved${m[2]}`;
    else if (low === 'migrating') s = `Migrated${m[2]}`;
    else s = m[1][0].toUpperCase() + m[1].slice(1) + m[2];
  }
  return s.replace(/[.;,:\s]+$/, '').trim();
}

/** Standardize numeric date strings (e.g. "06/2021", "2021-06") to "Jun 2021" for consistent ATS parsing. */
export function normalizeAtsDate(raw?: string | null): string | undefined {
  if (!raw) return raw ?? undefined;
  const s = raw.trim();
  if (!s || /present|current|now/i.test(s)) return s;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const slash = s.match(/^(\d{1,2})[-/](\d{4})$/);
  if (slash) {
    const idx = Number(slash[1]) - 1;
    if (idx >= 0 && idx < 12) return `${months[idx]} ${slash[2]}`;
  }
  const iso = s.match(/^(\d{4})[-/](\d{1,2})$/);
  if (iso) {
    const idx = Number(iso[2]) - 1;
    if (idx >= 0 && idx < 12) return `${months[idx]} ${iso[1]}`;
  }
  return s;
}

export function scoreAts(
  data: Partial<ParsedResumeData>,
  jdText?: string | null,
  targetTitle?: string | null,
  rawText?: string | null,
): AtsReport {
  const text = resumeToText(data);
  const sourceText = rawText && rawText.trim().length > 30 ? rawText : text;
  const resumeSkills = new Set<string>([
    ...(data.skills ?? []),
    ...(data.projects ?? []).flatMap((p) => p.technologies ?? []),
    ...extractSkills(text),
  ]);
  const resumeStems = new Set((text.match(/[A-Za-z][A-Za-z&/-]{2,}/g) ?? []).map(stem));
  // Words taken from the JD itself (fields the skill list does not cover) match on the word stem.
  const hasSkill = (k: string) => [...resumeSkills].some((s) => sameSkill(s, k)) || (!canonicalSkill(k) && resumeStems.has(stem(k)));
  const hasJd = Boolean(jdText && jdText.trim().length > 40);
  const tips: string[] = [];
  const breakdown: AtsBreakdownItem[] = [];
  const checks: AtsCheckItem[] = [];
  const fixes: AtsFixItem[] = [];
  const addFix = (title: string, detail: string, impactPts: number, priority: AtsFixItem['priority']) => {
    if (!fixes.some((f) => f.title === title)) fixes.push({ title, detail, impactPts, priority });
  };

  // ---- 1. keywords (40) -------------------------------------------------------------------------------------
  const kw = hasJd ? jobKeywords(jdText) : ({ mustHave: [], niceToHave: [], all: [], counts: {}, approximate: false } as JobKeywords);
  const mustMatched = kw.mustHave.filter(hasSkill);
  const mustMissing = kw.mustHave.filter((k) => !hasSkill(k));
  const niceMatched = kw.niceToHave.filter(hasSkill);
  const niceMissing = kw.niceToHave.filter((k) => !hasSkill(k));
  const keywordMax = hasJd ? 40 : 0;
  let keywordScore = 0;
  const kwNotes: string[] = [];
  if (hasJd) {
    const must = pct(mustMatched.length, kw.mustHave.length || 1);
    const nice = kw.niceToHave.length ? pct(niceMatched.length, kw.niceToHave.length) : 1;
    keywordScore = 40 * (kw.mustHave.length ? must * 0.85 + nice * 0.15 : 1);
    kwNotes.push(`${mustMatched.length}/${kw.mustHave.length} must-have keywords found`);
    if (kw.approximate) kwNotes.push("Keywords taken from the job description's own wording");
    if (!kw.mustHave.length) kwNotes.push('This job description names no specific skills to match');
    if (mustMissing.length) {
      kwNotes.push(`Missing: ${mustMissing.slice(0, 8).join(', ')}`);
      tips.push(`If you genuinely have them, add these JD keywords where you used them: ${mustMissing.slice(0, 6).join(', ')}.`);
    }
    // keyword stuffing: same skill repeated many times in the resume text
    const lower = text.toLowerCase();
    const stuffed = mustMatched.filter((k) => (lower.match(new RegExp(k.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) ?? []).length > 6);
    if (stuffed.length) {
      keywordScore -= 3;
      kwNotes.push(`Possible keyword stuffing: ${stuffed.join(', ')}`);
    }
  }
  breakdown.push({ key: 'keywords', label: 'Keyword match', score: clamp(keywordScore, 0, keywordMax), max: keywordMax, notes: kwNotes });

  // ---- 2. title alignment (10) ---------------------------------------------------------------------------------
  const titleNotes: string[] = [];
  let titleScore = 0;
  const wantedTitle = (targetTitle || '').trim();
  const haveTitles = [data.currentDesignation, ...(data.experiences ?? []).slice(0, 2).map((e) => e.designation)].filter(Boolean) as string[];
  if (wantedTitle) {
    const want = new Set(tokenize(wantedTitle));
    const best = Math.max(0, ...haveTitles.map((t) => {
      const have = new Set(tokenize(t));
      let hit = 0;
      for (const w of want) if (have.has(w)) hit++;
      return pct(hit, want.size || 1);
    }));
    titleScore = 10 * best;
    titleNotes.push(best >= 0.5 ? 'Your recent titles line up with the target role' : `Target title "${wantedTitle}" is not reflected in your recent titles`);
    if (best < 0.5) tips.push(`Mention the target role ("${wantedTitle}") in your summary headline if it is truthful for your experience.`);
  } else titleNotes.push('No target job selected');
  breakdown.push({ key: 'title', label: 'Title alignment', score: wantedTitle ? clamp(titleScore, 0, 10) : 0, max: wantedTitle ? 10 : 0, notes: titleNotes });

  // ---- 3. sections (15) ----------------------------------------------------------------------------------------
  const secNotes: string[] = [];
  const has = {
    contact: Boolean(data.email && data.phone),
    summary: Boolean(data.summary && data.summary.trim().length >= 40),
    experience: Boolean(data.experiences?.length),
    education: Boolean(data.educations?.length),
    skills: (data.skills?.length ?? 0) >= 6,
    projects: Boolean(data.projects?.length),
  };
  const secWeights: Record<keyof typeof has, number> = { contact: 3, summary: 2, experience: 4, education: 2, skills: 2, projects: 2 };
  let secScore = 0;
  for (const k of Object.keys(has) as Array<keyof typeof has>) {
    if (has[k]) secScore += secWeights[k];
    else secNotes.push(`Missing or thin: ${k}`);
  }
  if (!has.contact) tips.push('Add both an email and a phone number at the top.');
  if (!has.summary) tips.push('Add a 2-3 line summary naming your target role and strongest proof.');
  breakdown.push({ key: 'sections', label: 'Standard sections', score: secScore, max: 15, notes: secNotes });

  // ---- 4. format safety (10) -----------------------------------------------------------------------------------
  const fmtNotes: string[] = [];
  let fmt = 10;
  const missingDates = (data.experiences ?? []).filter((e) => !e.startDate).length;
  if (missingDates) {
    fmt -= Math.min(4, missingDates * 2);
    fmtNotes.push(`${missingDates} role(s) without start dates (ATS cannot compute tenure)`);
    tips.push('Give every role a start and end date (MMM YYYY).');
  }
  const words = text.split(/\s+/).filter(Boolean).length;
  if (words < 200) {
    fmt -= 3;
    fmtNotes.push('Very short resume text');
  } else if (words > 1100) {
    fmt -= 3;
    fmtNotes.push('Very long; aim for 1-2 pages');
    tips.push('Trim older or low-relevance bullets to keep the resume to 1-2 pages.');
  }
  if (/[│┃┆┇┊┋]|\t{2,}/.test(text)) {
    fmt -= 2;
    fmtNotes.push('Table-like characters found');
  }
  breakdown.push({ key: 'format', label: 'Parseable format', score: clamp(fmt, 0, 10), max: 10, notes: fmtNotes });

  // ---- 5. content strength (25) --------------------------------------------------------------------------------
  const bullets = [...(data.experiences ?? []), ...(data.projects ?? [])].flatMap((x) => bulletsOf(x.description));
  const cNotes: string[] = [];
  let content = 0;
  if (bullets.length) {
    const action = bullets.filter((b) => isAction((b.split(/\s+/)[0] || '').toLowerCase().replace(/[^a-z]/g, ''))).length;
    const metrics = bullets.filter((b) => METRIC.test(b)).length;
    const longBullets = bullets.filter((b) => b.split(/\s+/).length > 32).length;
    content += 10 * pct(action, bullets.length);
    content += 10 * Math.min(1, pct(metrics, bullets.length) / 0.4); // 40% of bullets with a result is full marks
    content += 5 * (1 - pct(longBullets, bullets.length));
    cNotes.push(`${action}/${bullets.length} bullets start with an action verb`, `${metrics}/${bullets.length} bullets include a measurable result`);
    if (pct(action, bullets.length) < 0.8) tips.push('Start each bullet with a strong verb (Built, Reduced, Led...).');
    if (pct(metrics, bullets.length) < 0.3) tips.push('Add real numbers where you have them (users, %, time saved, scale). Do not invent any.');
    if (longBullets) tips.push('Shorten bullets over ~30 words; keep each to 1-2 lines.');
  } else cNotes.push('No experience or project bullets found');
  const buzz = (text.match(BUZZ) ?? []).length;
  if (buzz) {
    content -= Math.min(5, buzz * 2);
    cNotes.push(`Buzzwords found (${buzz}); replace with evidence`);
  }
  breakdown.push({ key: 'content', label: 'Content strength', score: clamp(content, 0, 25), max: 25, notes: cNotes });

  // ---- 6. deep ATS compatibility checks, keyword placement, weak bullets & prioritized fixes ------------------
  const expAndProjText = [
    ...(data.experiences ?? []).map((e) => `${e.designation} ${e.description ?? ''}`),
    ...(data.projects ?? []).map((p) => `${p.title} ${(p.technologies ?? []).join(' ')} ${p.description ?? ''}`),
  ]
    .join('\n')
    .toLowerCase();
  const inExperienceOrProjects: string[] = [];
  const skillsOnly: string[] = [];
  for (const k of mustMatched) {
    const kEsc = k.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const inBody = new RegExp(`(?<![a-z0-9])${kEsc}(?![a-z0-9])`, 'i').test(expAndProjText);
    if (inBody) inExperienceOrProjects.push(k);
    else skillsOnly.push(k);
  }
  if (hasJd && mustMissing.length > 0) {
    addFix(
      `Add missing must-have JD keywords (${mustMissing.slice(0, 4).join(', ')})`,
      'Include only skills you genuinely used — ideally inside Experience or Project bullets rather than a bare Skills list.',
      Math.min(24, Math.max(4, Math.round((mustMissing.length / (kw.mustHave.length || 1)) * 34))),
      'high',
    );
  }
  if (skillsOnly.length > 0) {
    checks.push({
      id: 'kw-placement',
      category: 'keywords',
      label: 'Keyword context placement',
      status: 'warn',
      detail: `${skillsOnly.length} must-have skill(s) appear only in Skills, not in bullets: ${skillsOnly.slice(0, 6).join(', ')}.`,
      fix: 'Weave these skills into real Experience or Project bullets showing how you used them.',
      impactPts: 5,
    });
    addFix(
      'Move key skills into Experience/Project bullets',
      `Recruiters and modern ATS rank contextual proof higher than a Skills list alone (${skillsOnly.slice(0, 5).join(', ')}).`,
      5,
      'medium',
    );
  } else if (hasJd && mustMatched.length > 0) {
    checks.push({
      id: 'kw-placement',
      category: 'keywords',
      label: 'Keyword context placement',
      status: 'pass',
      detail: `All ${mustMatched.length} matched must-have keywords appear inside Experience or Project bullets.`,
    });
  }

  // Raw text parseability / scanned PDF / garbled encoding / multi-column gutter checks
  const nonAsciiGarble = (sourceText.match(/[\uFFFD\u0000-\u0008\u000B\u000C\u000E-\u001F]/g) ?? []).length;
  const alnumRatio = sourceText.length ? (sourceText.match(/[A-Za-z0-9]/g) ?? []).length / sourceText.length : 0;
  if (sourceText.trim().length < 80 || alnumRatio < 0.35 || nonAsciiGarble > 5) {
    checks.push({
      id: 'parse-text',
      category: 'parse',
      label: 'Text selectability & encoding',
      status: 'fail',
      detail: `Detected potential extraction issue (alphanumeric density ${Math.round(alnumRatio * 100)}%, ${nonAsciiGarble} garbled chars).`,
      fix: 'Export as a clean text-selectable PDF or DOCX (never a scanned image or Canva PNG).',
      impactPts: 10,
    });
    addFix('Re-export as selectable text PDF/DOCX', 'Low text density or broken encoding can make older ATS drop your entire resume.', 10, 'high');
  } else {
    checks.push({
      id: 'parse-text',
      category: 'parse',
      label: 'Text selectability & encoding',
      status: 'pass',
      detail: 'Clean selectable text with healthy alphanumeric density — ATS parsers can read it.',
    });
  }

  const gutterLines = sourceText.split(/\r?\n/).filter((l) => /\S {6,}\S/.test(l) || /[│┃┆┇┊┋]/.test(l)).length;
  const totalLines = Math.max(1, sourceText.split(/\r?\n/).length);
  if (gutterLines >= 6 && gutterLines / totalLines >= 0.25) {
    checks.push({
      id: 'parse-columns',
      category: 'parse',
      label: 'Single-column layout safety',
      status: 'warn',
      detail: `Found ${gutterLines} lines with wide whitespace gutters or table borders (multi-column risk).`,
      fix: 'Use a single-column template like Jake\'s Tech or Classic so Workday/Taleo read top-to-bottom cleanly.',
      impactPts: 6,
    });
    addFix('Switch to a single-column ATS template', 'Multi-column layouts scramble experience order in Taleo/Workday parsers.', 6, 'medium');
  } else {
    checks.push({
      id: 'parse-columns',
      category: 'parse',
      label: 'Single-column layout safety',
      status: 'pass',
      detail: 'Linear single-column flow detected — safe for Workday, Greenhouse, Lever & Taleo.',
    });
  }

  const nonStdHeadings = sourceText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && l.length <= 30 && NON_STANDARD_HEADING.test(l));
  if (nonStdHeadings.length > 0) {
    checks.push({
      id: 'std-headings',
      category: 'sections',
      label: 'Standard section headings',
      status: 'warn',
      detail: `Non-standard heading(s) found: ${nonStdHeadings.slice(0, 3).join(', ')}.`,
      fix: 'Rename headings to standard labels: Summary, Experience, Projects, Education, Skills.',
      impactPts: 4,
    });
    addFix('Rename creative headings to standard ATS titles', `Replace "${nonStdHeadings[0]}" with Experience, Summary, Skills, or Projects.`, 4, 'low');
  } else {
    checks.push({
      id: 'std-headings',
      category: 'sections',
      label: 'Standard section headings',
      status: has.experience && has.education && has.skills ? 'pass' : 'warn',
      detail:
        has.experience && has.education && has.skills
          ? 'Core ATS headings present (Experience, Education, Skills).'
          : 'Some standard sections are missing or thin.',
      fix: has.experience && has.education && has.skills ? undefined : 'Include Contact, Summary, Skills, Experience, Projects, and Education.',
      impactPts: has.experience && has.education && has.skills ? undefined : 5,
    });
  }

  // Contact parser safety
  const emailOk = Boolean(data.email && EMAIL_RE.test(data.email.trim()));
  const phoneOk = Boolean(data.phone && (data.phone.match(/\d/g) ?? []).length >= 7);
  const hasLinks = Boolean(data.linkedinUrl || data.githubUrl || data.portfolioUrl);
  if (emailOk && phoneOk) {
    checks.push({
      id: 'contact',
      category: 'contact',
      label: 'Contact header parseability',
      status: hasLinks ? 'pass' : 'warn',
      detail: hasLinks ? 'Email, phone, and profile link(s) detected cleanly.' : 'Email and phone valid; adding LinkedIn/GitHub boosts recruiter trust.',
      fix: hasLinks ? undefined : 'Add LinkedIn or GitHub URL in your top contact line.',
      impactPts: hasLinks ? undefined : 2,
    });
  } else {
    checks.push({
      id: 'contact',
      category: 'contact',
      label: 'Contact header parseability',
      status: 'fail',
      detail: `${!emailOk ? 'Valid email missing' : ''}${!emailOk && !phoneOk ? ' and ' : ''}${!phoneOk ? 'valid phone number missing' : ''}.`,
      fix: 'Put a valid email and phone number as plain text at the top of the page (never inside an image header).',
      impactPts: 5,
    });
    addFix('Fix contact header', 'Ensure both a valid email address and phone number appear at the top.', 5, 'high');
  }

  // Date consistency & parsed tenure
  const parsedExperienceYears = computeParsedExperienceYears(data);
  const dateStyles = new Set(
    (data.experiences ?? [])
      .flatMap((e) => [e.startDate, e.endDate])
      .filter((d): d is string => Boolean(d && d.trim() && !/present|current|now/i.test(d)))
      .map(dateFormatStyle),
  );
  if (missingDates > 0) {
    checks.push({
      id: 'dates',
      category: 'dates',
      label: 'Work history dates & tenure',
      status: 'fail',
      detail: `${missingDates} role(s) missing start date — ATS cannot calculate total years of experience.`,
      fix: 'Add MMM YYYY start and end dates (e.g., Jan 2023 - Present) to every role.',
      impactPts: 6,
    });
    addFix('Add missing employment dates', 'Every role needs a start and end date so ATS calculates experience years accurately.', 6, 'high');
  } else if (dateStyles.size > 1) {
    checks.push({
      id: 'dates',
      category: 'dates',
      label: 'Work history dates & tenure',
      status: 'warn',
      detail: `Mixed date formats detected (${[...dateStyles].join(', ')}). Parsed tenure: ${parsedExperienceYears ?? 'unknown'} yrs.`,
      fix: 'Use one consistent format everywhere (recommended: MMM YYYY, e.g. Jun 2023).',
      impactPts: 3,
    });
    addFix('Standardize date format to MMM YYYY', 'Mixing 06/2023 and Jun 2023 breaks automated timeline sorting.', 3, 'low');
  } else {
    checks.push({
      id: 'dates',
      category: 'dates',
      label: 'Work history dates & tenure',
      status: 'pass',
      detail: parsedExperienceYears !== null ? `Consistent dates — ATS computes ~${parsedExperienceYears} year(s) of experience.` : 'Consistent date formatting.',
    });
  }

  // Bullet quality, weak openers, repeated verbs, first-person pronouns
  const verbCounts = new Map<string, number>();
  const weakBullets: AtsWeakBullet[] = [];
  for (const b of bullets) {
    const issues: string[] = [];
    const firstWord = (b.split(/\s+/)[0] || '').toLowerCase().replace(/[^a-z]/g, '');
    if (firstWord) verbCounts.set(firstWord, (verbCounts.get(firstWord) ?? 0) + 1);
    if (WEAK_OPENER.test(b)) issues.push('Weak opener — lead with an action verb (Built, Reduced, Shipped)');
    else if (firstWord && !isAction(firstWord)) issues.push('Start with a strong past-tense action verb');
    if (FIRST_PERSON.test(b)) issues.push('Remove first-person pronouns (I, my, we)');
    if (b.split(/\s+/).length > 32) issues.push('Too long (>32 words) — tighten to 1–2 lines');
    if (!METRIC.test(b)) issues.push('No metric — add a real number (%, ms, users, ₹) if available');
    if (issues.length >= 2 || (WEAK_OPENER.test(b) && issues.length >= 1)) {
      weakBullets.push({ text: b.slice(0, 180), issues });
    }
  }
  const repeatedVerbs = [...verbCounts.entries()].filter(([v, c]) => c >= 4 && isAction(v)).map(([v, c]) => `${v} (${c}x)`);
  if (weakBullets.length > 0 || repeatedVerbs.length > 0) {
    checks.push({
      id: 'writing',
      category: 'writing',
      label: 'Bullet impact & verb variety',
      status: weakBullets.length >= 3 ? 'warn' : 'pass',
      detail: [
        weakBullets.length ? `${weakBullets.length} bullet(s) can be sharpened` : '',
        repeatedVerbs.length ? `Repeated starter verbs: ${repeatedVerbs.slice(0, 3).join(', ')}` : '',
      ]
        .filter(Boolean)
        .join(' · ') || 'Strong bullet phrasing.',
      fix: 'Use action verb + what you built + tech/method + measurable result (no I/my).',
      impactPts: 8,
    });
    if (weakBullets.length >= 2) {
      addFix('Sharpen weak resume bullets', `${weakBullets.length} bullets lack action verbs, metrics, or concise length.`, 8, 'medium');
    }
  } else {
    checks.push({
      id: 'writing',
      category: 'writing',
      label: 'Bullet impact & verb variety',
      status: 'pass',
      detail: 'Concise action-led bullets with varied starter verbs.',
    });
  }

  // Length / page count check
  const estimatedPages = Math.max(1, Math.ceil(words / 500));
  if (words < 200) {
    checks.push({
      id: 'length',
      category: 'parse',
      label: 'Resume length',
      status: 'warn',
      detail: `Only ~${words} words — may look too thin to recruiters.`,
      fix: 'Expand your top 2 roles/projects with concise result-oriented bullets.',
      impactPts: 4,
    });
    addFix('Add more concrete evidence', `Resume has ~${words} words; aim for 350–650 words (1 page) or 650–950 (2 pages).`, 4, 'medium');
  } else if (words > 1100) {
    checks.push({
      id: 'length',
      category: 'parse',
      label: 'Resume length',
      status: 'warn',
      detail: `~${words} words (~${estimatedPages} pages) — trim to 1–2 crisp pages.`,
      fix: 'Cut older low-impact bullets or switch to Compact / Jake\'s Tech template.',
      impactPts: 3,
    });
    addFix('Trim resume length to 1–2 pages', `Current length is ~${words} words (~${estimatedPages} pages).`, 3, 'low');
  } else {
    checks.push({
      id: 'length',
      category: 'parse',
      label: 'Resume length',
      status: 'pass',
      detail: `~${words} words (~${estimatedPages} page${estimatedPages > 1 ? 's' : ''}) — ideal ATS length.`,
    });
  }

  if (wantedTitle && titleScore < 5) {
    addFix(`Align headline with "${wantedTitle}"`, 'Use the target role title truthfully in your Summary headline.', 6, 'medium');
  }

  const max = breakdown.reduce((a, b) => a + b.max, 0);
  const got = breakdown.reduce((a, b) => a + b.score, 0);
  const score = Math.round(clamp((got / (max || 1)) * 100));
  const failCount = checks.filter((c) => c.status === 'fail').length;
  const atsCompatible = failCount === 0 && score >= 55;
  const verdict: AtsReport['verdict'] = failCount === 0 && score >= 75 ? 'ATS_READY' : failCount >= 2 || score < 50 ? 'AT_RISK' : 'NEEDS_FIXES';
  const grade: AtsReport['grade'] = score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 55 ? 'C' : 'D';
  const coverageTotal = kw.mustHave.length + kw.niceToHave.length;
  fixes.sort((a, b) => b.impactPts - a.impactPts);
  return {
    score,
    verdict,
    grade,
    atsCompatible,
    wordCount: words,
    estimatedPages,
    parsedExperienceYears,
    breakdown,
    checks,
    fixes: fixes.slice(0, 8),
    keywords: {
      mustHaveMatched: mustMatched,
      mustHaveMissing: mustMissing,
      niceMatched,
      niceMissing,
      coveragePct: coverageTotal ? Math.round((100 * (mustMatched.length + niceMatched.length)) / coverageTotal) : 0,
    },
    keywordPlacement: {
      inExperienceOrProjects,
      skillsOnly,
      missing: mustMissing,
    },
    weakBullets: weakBullets.slice(0, 6),
    parsedPreview: text.slice(0, 2400),
    tips: [...new Set(tips)].slice(0, 6),
    hasJd,
  };
}
