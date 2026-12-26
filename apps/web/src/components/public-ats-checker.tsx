'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { Badge, Button, Card } from '@/components/ui';

interface PublicCheck {
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

const STOP = new Set(
  'the and for with you your our are will have this that from role team work job years year experience skills strong ability using build built about who what when where into over more than also must nice have plus good great preferred required'.split(
    ' ',
  ),
);

const ACTION_VERBS = new Set(
  'built developed designed implemented created led managed improved reduced increased optimized launched delivered automated migrated integrated architected maintained wrote shipped analyzed deployed configured tested debugged refactored scaled streamlined collaborated mentored owned drove established coordinated resolved conducted presented negotiated achieved secured supported organized produced researched evaluated redesigned simplified accelerated cut grew won reviewed documented tracked planned prepared processed'.split(
    ' ',
  ),
);

const WEAK_OPENER = /^(?:responsible\s+for|worked\s+on|helped\s+(?:with|in|to)|assisted\s+(?:with|in)|tasked\s+with|duties\s+included|involved\s+in)\b/i;
const METRIC = /\d[\d,.]*\s?(%|x\b|[kKmMbB]\b|\+|users|customers|requests|ms\b|seconds|hours|days|\$|₹|lpa)/i;
const NON_STD = /^(?:my\s+journey|what\s+i\s+do|who\s+am\s+i|toolbox|arsenal|superpowers|about\s+me|magic)\s*:?$/i;

function extractTokens(text: string): string[] {
  const counts = new Map<string, number>();
  for (const raw of text.toLowerCase().match(/[a-z0-9][a-z0-9+#.-]{1,}/g) ?? []) {
    const t = raw.replace(/[.,;:'")\]}>]+$/, '');
    if (t.length < 2 || STOP.has(t) || /^\d+$/.test(t)) continue;
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 28)
    .map(([k]) => k);
}

function analyzeResumeText(resumeText: string, jdText: string, targetTitle: string) {
  const text = resumeText.trim();
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const words = text.split(/\s+/).filter(Boolean).length;
  const lower = text.toLowerCase();
  const checks: PublicCheck[] = [];
  const fixes: Array<{ title: string; pts: number }> = [];

  const hasEmail = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(text);
  const hasPhone = /(?:\+?\d[\d\s()-]{6,}\d)/.test(text);
  checks.push({
    label: 'Contact header',
    status: hasEmail && hasPhone ? 'pass' : 'fail',
    detail: hasEmail && hasPhone ? 'Email and phone detected as plain text.' : 'Add both a valid email and phone number at the top.',
  });
  if (!hasEmail || !hasPhone) fixes.push({ title: 'Add plain-text email and phone number at the top', pts: 6 });

  const stdSections = ['experience', 'education', 'skills', 'projects', 'summary'].filter((s) =>
    new RegExp(`\\b${s}\\b`, 'i').test(text),
  );
  const creativeHeadings = lines.filter((l) => l.length <= 28 && NON_STD.test(l));
  checks.push({
    label: 'Standard ATS headings',
    status: creativeHeadings.length ? 'warn' : stdSections.length >= 3 ? 'pass' : 'warn',
    detail: creativeHeadings.length
      ? `Rename non-standard heading(s): ${creativeHeadings.join(', ')}`
      : `Found ${stdSections.length}/5 standard headings (${stdSections.join(', ') || 'none'}).`,
  });
  if (creativeHeadings.length || stdSections.length < 3) fixes.push({ title: 'Use standard headings: Summary, Experience, Projects, Education, Skills', pts: 6 });

  const gutterLines = text.split(/\r?\n/).filter((l) => /\S {6,}\S/.test(l) || /[│┃┆]/.test(l)).length;
  checks.push({
    label: 'Single-column safety',
    status: gutterLines >= 6 ? 'warn' : 'pass',
    detail: gutterLines >= 6 ? `${gutterLines} lines look multi-column or tabular.` : 'Clean linear text flow safe for Workday/Greenhouse/Taleo.',
  });
  if (gutterLines >= 6) fixes.push({ title: 'Switch to a single-column template (e.g., Jake\'s Tech or Classic)', pts: 6 });

  const bullets = lines.filter((l) => /^[-•*–·]/.test(l)).map((l) => l.replace(/^[-•*–·]+\s*/, '').trim());
  const actionCount = bullets.filter((b) => ACTION_VERBS.has((b.split(/\s+/)[0] || '').toLowerCase().replace(/[^a-z]/g, ''))).length;
  const metricCount = bullets.filter((b) => METRIC.test(b)).length;
  const weakOpeners = bullets.filter((b) => WEAK_OPENER.test(b)).length;
  checks.push({
    label: 'Action verbs & metrics',
    status: bullets.length === 0 ? 'warn' : actionCount / bullets.length >= 0.7 && metricCount >= Math.max(1, bullets.length * 0.3) ? 'pass' : 'warn',
    detail: bullets.length
      ? `${actionCount}/${bullets.length} start with action verbs · ${metricCount}/${bullets.length} have metrics${weakOpeners ? ` · ${weakOpeners} weak opener(s)` : ''}.`
      : 'Use bullet points (- or •) for achievements so recruiters can scan quickly.',
  });
  if (weakOpeners > 0 || (bullets.length > 0 && metricCount / bullets.length < 0.3)) {
    fixes.push({ title: 'Rewrite bullets to lead with action verbs + real numbers (%, ms, users)', pts: 8 });
  }

  checks.push({
    label: 'Resume length',
    status: words >= 200 && words <= 1050 ? 'pass' : 'warn',
    detail: `~${words} words (~${Math.max(1, Math.ceil(words / 500))} page${words > 500 ? 's' : ''}). Target 350–900 words.`,
  });
  if (words < 200 || words > 1050) fixes.push({ title: words < 200 ? 'Add more quantified achievements' : 'Trim older bullets to 1–2 pages', pts: 4 });

  const hasJd = jdText.trim().length > 40;
  const jdTerms = hasJd ? extractTokens(jdText) : [];
  const matched = jdTerms.filter((t) => new RegExp(`(?<![a-z0-9])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`, 'i').test(lower));
  const missing = jdTerms.filter((t) => !matched.includes(t));
  const kwPct = jdTerms.length ? Math.round((matched.length / jdTerms.length) * 100) : 0;
  if (hasJd && missing.length > 0) {
    fixes.push({ title: `Add genuine missing JD keywords (${missing.slice(0, 5).join(', ')})`, pts: Math.min(25, Math.round((missing.length / (jdTerms.length || 1)) * 35)) });
  }

  const titleHit = targetTitle.trim()
    ? targetTitle
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => w.length > 2)
        .every((w) => lower.includes(w))
    : true;
  if (targetTitle.trim() && !titleHit) {
    checks.push({ label: 'Target title match', status: 'warn', detail: `"${targetTitle}" does not appear clearly in your summary/roles.` });
    fixes.push({ title: `Include target title "${targetTitle}" truthfully in your summary`, pts: 6 });
  }

  let score = 0;
  score += hasEmail && hasPhone ? 12 : 4;
  score += Math.min(18, stdSections.length * 4) - (creativeHeadings.length ? 4 : 0);
  score += gutterLines >= 6 ? 6 : 12;
  score += words >= 200 && words <= 1050 ? 10 : 5;
  if (bullets.length > 0) {
    score += Math.round(10 * (actionCount / bullets.length));
    score += Math.round(10 * Math.min(1, metricCount / Math.max(1, bullets.length * 0.35)));
  }
  if (hasJd) {
    score = Math.round(score * 0.65 + kwPct * 0.35);
  } else {
    score = Math.min(100, Math.round((score / 72) * 100));
  }
  score = Math.max(0, Math.min(100, score));
  const fails = checks.filter((c) => c.status === 'fail').length;
  const verdict = fails === 0 && score >= 75 ? 'ATS Ready' : fails >= 1 || score < 50 ? 'Needs Work' : 'Needs Fixes';
  const tone: 'green' | 'amber' | 'red' = score >= 75 && fails === 0 ? 'green' : score >= 50 ? 'amber' : 'red';
  fixes.sort((a, b) => b.pts - a.pts);

  return { score, verdict, tone, words, checks, matched, missing, kwPct, hasJd, fixes };
}

export function PublicAtsChecker() {
  const [resumeText, setResumeText] = useState('');
  const [jdText, setJdText] = useState('');
  const [targetTitle, setTargetTitle] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const report = useMemo(
    () => (submitted && resumeText.trim().length >= 30 ? analyzeResumeText(resumeText, jdText, targetTitle) : null),
    [submitted, resumeText, jdText, targetTitle],
  );

  return (
    <div className="space-y-6">
      <Card className="space-y-4 p-5">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="ats-resume-text" className="text-sm font-semibold">
              Your resume text
            </label>
            <textarea
              id="ats-resume-text"
              rows={11}
              className="w-full rounded-lg border border-border bg-background p-3 text-sm"
              placeholder="Paste the text copied from your PDF/DOCX resume here…"
              value={resumeText}
              onChange={(e) => {
                setResumeText(e.target.value);
                if (submitted) setSubmitted(false);
              }}
            />
          </div>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <label htmlFor="ats-title" className="text-sm font-semibold">
                Target role title (optional)
              </label>
              <input
                id="ats-title"
                type="text"
                className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
                placeholder="e.g., Full Stack Engineer"
                value={targetTitle}
                onChange={(e) => setTargetTitle(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="ats-jd-text" className="text-sm font-semibold">
                Job description (optional, recommended)
              </label>
              <textarea
                id="ats-jd-text"
                rows={8}
                className="w-full rounded-lg border border-border bg-background p-3 text-sm"
                placeholder="Paste the job posting to check exact keyword match and gaps…"
                value={jdText}
                onChange={(e) => {
                  setJdText(e.target.value);
                  if (submitted) setSubmitted(false);
                }}
              />
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">Runs 100% locally in your browser — nothing is uploaded or stored.</p>
          <Button disabled={resumeText.trim().length < 30} onClick={() => setSubmitted(true)}>
            Check My Resume Free
          </Button>
        </div>
      </Card>

      {report && (
        <Card className="space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={report.tone}>ATS Estimate {report.score}/100</Badge>
              <Badge tone={report.tone}>{report.verdict}</Badge>
              <span className="text-xs text-muted-foreground">~{report.words} words</span>
              {report.hasJd && <span className="text-xs text-muted-foreground">{report.kwPct}% JD keyword coverage</span>}
            </div>
            <Link href="/login?mode=signup">
              <Button size="sm">Auto-Fix &amp; Tailor Free</Button>
            </Link>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            {report.checks.map((c) => (
              <div key={c.label} className="rounded-lg border border-border p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{c.label}</span>
                  <Badge tone={c.status === 'pass' ? 'green' : c.status === 'warn' ? 'amber' : 'red'}>
                    {c.status.toUpperCase()}
                  </Badge>
                </div>
                <p className="mt-1 text-muted-foreground">{c.detail}</p>
              </div>
            ))}
          </div>

          {report.hasJd && (
            <div className="space-y-2 border-t border-border pt-3 text-xs">
              <p className="font-semibold">Keyword Match Breakdown</p>
              {report.matched.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-muted-foreground">Found:</span>
                  {report.matched.slice(0, 14).map((k) => <Badge key={k} tone="green">{k}</Badge>)}
                </div>
              )}
              {report.missing.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-muted-foreground">Missing:</span>
                  {report.missing.slice(0, 14).map((k) => <Badge key={k} tone="red">{k}</Badge>)}
                </div>
              )}
            </div>
          )}

          {report.fixes.length > 0 && (
            <div className="space-y-1.5 border-t border-border pt-3 text-xs">
              <p className="font-semibold">Top Fixes (Highest Impact First)</p>
              <ul className="space-y-1.5">
                {report.fixes.map((f) => (
                  <li key={f.title} className="flex items-center justify-between gap-2 rounded border border-border px-3 py-2">
                    <span>{f.title}</span>
                    <Badge tone={f.pts >= 8 ? 'red' : 'amber'}>+{f.pts} pts</Badge>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
