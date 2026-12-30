import { BadRequestException, Body, Controller, Optional, Post, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { classifyJobRole, FREE_PERSONAL_EMAIL_DOMAINS, normalizeCanonicalJobUrl } from '@applypilot/config';
import type {
  ApplicationOutreachContact,
  ApplicationOutreachDiscovery,
  ApplicationOutreachPosting,
  CareerContactEvaluation,
  CareerContactRoleTag,
  CareerEmailEnrichmentResult,
  CareerEmailStatus,
  CareerOutreachClickStep,
  CareerOutreachDecision,
  CareerOutreachPlan,
  CareerOutreachScan,
  JobDetails,
} from '@applypilot/shared-types';
import { z } from 'zod';
import { AIService } from '../ai/ai.module';
import { parseJsonLoose } from '../ai/quality/pipeline';
import { AI_SECURITY_RULES, wrapUntrusted } from '../common/ai-guard';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { safeFetch } from '../common/security';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { extractCompanyLinkedin } from '../email-tools/email-scrape';
import { EmailToolsService } from '../email-tools/email-tools.module';
import { extractJsonLdJobPostings, JobSourcesService } from '../job-sources/job-sources.module';
import { enrichCareerEmails, isAtsOrPlatformHost, isReservedOrInvalidHost, stripCareerSubdomain } from './email-enrichment';

const ROCKETREACH = 'https://api.rocketreach.co/api/v2/';
const HIRING_TITLES = [
  'Technical Recruiter',
  'Recruiter',
  'Talent Acquisition',
  'HR Manager',
  'Head of People',
  'Human Resources',
  'Hiring Manager',
  'Engineering Manager',
  'CTO',
  'Founder',
  'CEO',
];
const TECH_HR = /\b(?:technical|tech|it|engineering|software|product|data)\s+(?:hr|recruiter|recruiting|talent(?:\s+(?:acquisition|partner|lead))?)\b|\btalent\s+sourcer\b/i;
const RECRUITER = /recruit|talent acquisition|talent lead|talent partner|head of talent|human resources|\bhr\b|\bhrbp\b|hr business partner|people operations|people partner|head of people|vp people|chro|chief people officer|hiring lead|staffing/i;
const MANAGER = /hiring manager|engineering manager|product manager|analytics manager|data manager|head of|director|vp of|vice president|team lead|\bmanager\b/i;
const CTO_ROLE = /\b(?:cto|chief technology officer|vp\s+(?:of\s+)?engineering|head\s+of\s+engineering)\b/i;
const CEO_FOUNDER = /\b(?:ceo|chief executive officer|co[\s-]?founder|founder|founding|managing director|cpo|coo|chief product officer)\b/i;
const EXECUTIVE = /\b(?:cto|ceo|cpo|coo|chief technology officer|chief executive officer|chief product officer|co[\s-]?founder|founder|founding|managing director)\b/i;

const clean = (value: unknown, max = 160) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
const companyKey = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')
  .replace(/\s+(?:(?:pvt|private|limited|ltd|inc|incorporated|llc|corp|corporation|gmbh|llp)\s*)+$/, '').trim();

export function outreachHttpsUrl(value: unknown): URL | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' && !url.username && !url.password ? url : null;
  } catch { return null; }
}

export function linkedInEntity(value: unknown, type: 'company' | 'in'): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return;
  const url = outreachHttpsUrl(value.includes('://') ? value : `https://${value.trim()}`);
  if (!url || !/(^|\.)linkedin\.com$/i.test(url.hostname)) return;
  const [entity, slug] = url.pathname.split('/').filter(Boolean);
  if (entity === type && slug && /^[\p{L}\p{N}_%-]+$/u.test(slug)) return `https://www.linkedin.com/${type}/${slug}`;
}

export function postingFromHtml(html: string, url: URL, postings = extractJsonLdJobPostings(html, url.href, 'MANUAL')): ApplicationOutreachPosting {
  const matching = postings.filter((job) => normalizeCanonicalJobUrl(job.applicationUrl) === normalizeCanonicalJobUrl(url.href));
  const job = matching.length === 1 ? matching[0] : postings.length === 1 ? postings[0] : undefined;
  const rawHost = url.hostname.toLowerCase().replace(/^www\./, '');
  const isEmployerHost = !isAtsOrPlatformHost(rawHost);
  const host = isEmployerHost ? stripCareerSubdomain(rawHost) : rawHost;
  const companyWebsite = isEmployerHost ? `https://${host}` : undefined;
  const companyDomain = isEmployerHost ? host : undefined;
  const links = job?.metadata?.employerLinks;
  const companyLinkedin =
    (Array.isArray(links) ? links : [links]).map((link) => linkedInEntity(link, 'company')).find(Boolean) ||
    (isEmployerHost ? extractCompanyLinkedin(html, host) : undefined);
  // An ATS board token is a suggestion when the posting does not declare the employer.
  const board = /^(?:jobs\.lever\.co|jobs\.ashbyhq\.com|(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io)$/i.test(url.hostname)
    ? url.pathname.match(/^\/([\w-]+)\/(?:jobs\/|apply\/|[\da-f-]{8,})/i)?.[1] : undefined;
  const title = clean(html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]);
  const siteMeta = Array.from(html.matchAll(/<meta\s[^>]+>/gi), (match) => match[0])
    .find((tag) => /\bproperty\s*=\s*["']og:site_name["']/i.test(tag));
  const siteName = clean(siteMeta?.match(/\bcontent\s*=\s*["']([^"']+)["']/i)?.[1]);
  const employerSite = Boolean(siteName && !/^(?:greenhouse|ashby|lever|workday|workable|google forms|typeform|indeed|linkedin)$/i.test(siteName));
  const careerEmployer = clean(title.match(/^(?:careers?|jobs|work)\s+at\s+([^|]+)(?:\||$)/i)?.[1]);
  const isCareerPath = /\/(?:careers?|jobs|apply|openings|opportunities|positions)\b/i.test(url.pathname) || /^careers?\./i.test(rawHost);
  const firstHostLabel = host.split('.')[0].toLowerCase();
  const domainFallbackCompany =
    isEmployerHost &&
    !isReservedOrInvalidHost(host) &&
    isCareerPath &&
    !/^(?:forms?|docs?|mail|auth|login|sso|portal|accounts?)$/.test(firstHostLabel) &&
    !/sign in|login|access denied|just a moment|page not found|verification/i.test(title)
      ? firstHostLabel.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
      : '';
  const postingTitle = /sign in|login|access denied|just a moment|page not found|verification/i.test(title) ? '' : title;
  return {
    url: url.href,
    company: clean(job?.metadata?.declaredEmployer) || (employerSite ? siteName : careerEmployer || (board ?? '').replace(/[-_]+/g, ' ') || domainFallbackCompany),
    role: clean(job?.title) || (board || employerSite ? postingTitle : ''),
    description: clean(job?.description, 10000),
    companyLinkedin,
    ...(companyWebsite ? { companyWebsite, companyDomain } : {}),
  };
}

function stripHtmlText(value: unknown, max = 10000): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|li|div|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
}

function parseWorkableJobUrl(url: URL): { token: string; shortcode: string } | undefined {
  if (!/(^|\.)workable\.com$/i.test(url.hostname)) return;
  const match = url.pathname.match(/^\/([\w-]+)\/j\/([A-Za-z0-9]+)(?:\/apply)?\/?$/i);
  if (match) return { token: match[1], shortcode: match[2] };
}

async function fetchWorkablePosting(url: URL): Promise<ApplicationOutreachPosting | null> {
  const parsed = parseWorkableJobUrl(url);
  if (!parsed) return null;
  const token = encodeURIComponent(parsed.token);
  const shortcode = encodeURIComponent(parsed.shortcode);
  const [widgetRes, detailRes] = await Promise.allSettled([
    fetch(`https://apply.workable.com/api/v1/widget/accounts/${token}`, {
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    }),
    fetch(`https://apply.workable.com/api/v2/accounts/${token}/jobs/${shortcode}`, {
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    }),
  ]);

  let company = '';
  let widgetRole = '';
  let widgetUrl = `https://apply.workable.com/${token}/j/${shortcode}/`;
  if (widgetRes.status === 'fulfilled' && widgetRes.value.ok) {
    const widget = (await widgetRes.value.json().catch(() => null)) as {
      name?: string;
      jobs?: Array<{ shortcode?: string; title?: string; url?: string; shortlink?: string }>;
    } | null;
    company = clean(widget?.name);
    const match = widget?.jobs?.find((j) => j.shortcode?.toLowerCase() === parsed.shortcode.toLowerCase());
    if (match) {
      widgetRole = clean(match.title);
      widgetUrl = outreachHttpsUrl(match.url || match.shortlink)?.href ?? widgetUrl;
    }
  }

  let role = widgetRole;
  let description = '';
  if (detailRes.status === 'fulfilled' && detailRes.value.ok) {
    const detail = (await detailRes.value.json().catch(() => null)) as {
      title?: string;
      description?: string;
      requirements?: string;
      benefits?: string;
    } | null;
    role = clean(detail?.title) || role;
    const sections = [
      stripHtmlText(detail?.description, 7000),
      detail?.requirements ? `Requirements:\n${stripHtmlText(detail.requirements, 2500)}` : '',
      detail?.benefits ? `Benefits:\n${stripHtmlText(detail.benefits, 1000)}` : '',
    ].filter(Boolean);
    description = sections.join('\n\n').slice(0, 10000);
  }

  if (!company && !role) return null;
  if (!company) {
    company = parsed.token.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }
  return {
    url: widgetUrl,
    company,
    role,
    description,
  };
}

function publicBoard(url: URL): { platform: string; token: string } | undefined {
  const token = url.pathname.match(/^\/([\w-]+)\/?$/)?.[1];
  const host = url.hostname.toLowerCase();
  if (/^(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io$/i.test(host) && token) return { platform: 'GREENHOUSE', token };
  if (/^jobs\.lever\.co$/i.test(host) && token) return { platform: 'LEVER', token };
  if (/^jobs\.ashbyhq\.com$/i.test(host) && token) return { platform: 'ASHBY', token };
  if (/^(?:apply\.)?workable\.com$/i.test(host) && token) return { platform: 'WORKABLE', token };
  if (/^jobs\.smartrecruiters\.com$/i.test(host) && token) return { platform: 'SMARTRECRUITERS', token };
  const sub = host.match(/^([\w-]+)\.(pinpointhq\.com|breezy\.hr|recruitee\.com)$/i);
  if (sub) {
    const platform = sub[2].toLowerCase() === 'pinpointhq.com' ? 'PINPOINT'
      : sub[2].toLowerCase() === 'breezy.hr' ? 'BREEZY' : 'RECRUITEE';
    return { platform, token: sub[1] };
  }
}

function careerRoles(jobs: JobDetails[], context: ApplicationOutreachPosting, source: URL): ApplicationOutreachPosting[] {
  const seen = new Set<string>();
  const roles: ApplicationOutreachPosting[] = [];
  for (const job of jobs) {
    const url = outreachHttpsUrl(job.applicationUrl);
    const role = clean(job.title);
    if (!url || !role || /^(?:careers?|all jobs|jobs|open roles|job openings|apply now)\b/i.test(role)) continue;
    if (job.metadata?.scrapedVia === 'html-links' && url.origin !== source.origin &&
      !/^(?:jobs\.lever\.co|jobs\.ashbyhq\.com|(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io)$/i.test(url.hostname)) continue;
    const key = `${normalizeCanonicalJobUrl(url.href)}|${role.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const employer = clean(job.metadata?.declaredEmployer) || clean(job.companyName);
    const company = job.metadata?.scrapedVia === 'html-links' ? context.company : employer || context.company;
    const links = job.metadata?.employerLinks;
    const linkedIn = (Array.isArray(links) ? links : [links]).map((value) => linkedInEntity(value, 'company')).find(Boolean);
    roles.push({
      url: url.href,
      role,
      company,
      description: job.metadata?.scrapedVia === 'html-links' ? '' : clean(job.description, 6000),
      companyLinkedin: linkedIn || (companyKey(company) === companyKey(context.company) ? context.companyLinkedin : undefined),
    });
    if (roles.length === 30) break;
  }
  return roles;
}

const genericCareerTitle = /^(?:careers?|jobs|open (?:roles|positions)|job openings|apply now|opportunities|work with us)\b/i;

async function readOutreachPage(rawUrl: string): Promise<{ html: string; url: URL }> {
  const input = outreachHttpsUrl(rawUrl);
  if (!input) throw new BadRequestException('Enter a public HTTPS career page or job link.');
  if (/(^|\.)linkedin\.com$/.test(input.hostname)) return { html: '', url: input };
  let url = input;
  const response = await safeFetch(input.href, { signal: AbortSignal.timeout(8000) }, {
    allowUrl: (destination) => destination.protocol === 'https:' && !/(^|\.)linkedin\.com$/.test(destination.hostname),
    onFinalUrl: (destination) => { url = destination; },
  });
  if (!response.ok) throw new BadRequestException('The page could not be read. You can enter the company and role from the listing.');
  return { html: await response.text(), url };
}

interface RocketReachProfile {
  id?: number | string;
  name?: string;
  current_title?: string;
  current_employer?: string;
  current_employer_linkedin_url?: string;
  linkedin_url?: string;
  current_work_email?: string;
  emails?: Array<{ email?: string; type?: string; smtp_valid?: string }>;
  status?: string;
  suppressed?: boolean | string;
}

export function rocketReachWorkEmail(person: RocketReachProfile): string | undefined {
  if (String(person.suppressed).toLowerCase() === 'true') return;
  const verified = Array.isArray(person.emails)
    ? person.emails.filter((entry) => entry?.type === 'professional' && entry.smtp_valid === 'valid').map((entry) => entry.email) : [];
  return [...verified, person.current_work_email].map((email) => clean(email, 254).toLowerCase())
    .find((email) => /^[^\s<>,@]+@[^\s<>,@]+\.[a-z]{2,}$/i.test(email) && !FREE_PERSONAL_EMAIL_DOMAINS.has(email.split('@')[1]));
}

export function shortlistApplicationContacts(company: string, role: string, people: RocketReachProfile[]): ApplicationOutreachDiscovery {
  const family = classifyJobRole(role);
  const roleTokens = new Set(role.toLowerCase().match(/[a-z0-9+#]{3,}/g) ?? []);
  for (const general of ['intern', 'internship', 'junior', 'senior', 'lead', 'manager', 'developer', 'engineer', 'associate']) roleTokens.delete(general);
  const matches = people.filter((person) => person?.id && String(person.suppressed).toLowerCase() !== 'true' && clean(person.name) && clean(person.current_title) && companyKey(clean(person.current_employer)) === companyKey(company));
  const seen = new Set<string>();
  const unique = matches.filter((person) => {
    const aliases = [String(person.id), linkedInEntity(person.linkedin_url, 'in')].filter((value): value is string => Boolean(value));
    const duplicate = aliases.some((value) => seen.has(value));
    aliases.forEach((value) => seen.add(value));
    return !duplicate;
  });
  const candidates = unique.map((person) => {
    const title = clean(person.current_title);
    const peerFamily = classifyJobRole(title);
    const sameTeam = Boolean(family && peerFamily?.id === family.id);
    const words = title.toLowerCase().match(/[a-z0-9+#]{3,}/g) ?? [];
    const overlap = words.filter((word) => roleTokens.has(word)).length;
    const isTechHr = TECH_HR.test(title);
    const isCto = CTO_ROLE.test(title);
    const isCeoOrFounder = CEO_FOUNDER.test(title);
    const isCtoOrCeo = isCto || isCeoOrFounder || EXECUTIVE.test(title);
    const isHr = isTechHr || RECRUITER.test(title);
    const isHiringManager = !isHr && !isCtoOrCeo && MANAGER.test(title) && (sameTeam || overlap > 0 || /\bhiring manager|head of|vp of|director\b/i.test(title));
    const match = sameTeam ? 50 : overlap * 12;
    const hiringScore = isCeoOrFounder
      ? 110
      : isCto
        ? 108
        : isHiringManager
          ? (sameTeam ? 102 : 95)
          : isTechHr
            ? 92
            : isHr
              ? 88
              : 0;
    const reason = isCeoOrFounder
      ? 'CEO / Founder'
      : isCto
        ? 'CTO / Eng Lead'
        : isHiringManager
          ? 'Hiring Manager'
          : isTechHr
            ? 'Technical HR / Tech Recruiter'
            : isHr
              ? 'HR / Talent Acquisition'
              : sameTeam
                ? 'Same role family'
                : overlap > 0
                  ? 'Role match'
                  : undefined;
    return {
      person,
      hiring: hiringScore,
      isTechHr,
      isHr,
      isCeoOrFounder,
      isCto,
      isCtoOrCeo,
      isHiringManager,
      referral: isHr || isCtoOrCeo ? 0 : match,
      reason,
      hasEmail: Boolean(rocketReachWorkEmail(person)),
    };
  });
  const hiring = candidates
    .filter((entry) => entry.hiring > 0)
    .sort((a, b) => Number(b.hasEmail) - Number(a.hasEmail) || b.hiring - a.hiring);

  // Guaranteed diverse leadership slots: CEO/Founder + CTO + Hiring Manager + Technical HR/HR (up to 4).
  const pickedHiring: typeof hiring = [];
  const takeFirst = (predicate: (entry: (typeof hiring)[number]) => boolean) => {
    const match = hiring.find((e) => !pickedHiring.includes(e) && predicate(e));
    if (match) pickedHiring.push(match);
  };
  takeFirst((e) => e.isCeoOrFounder);
  takeFirst((e) => e.isCto);
  takeFirst((e) => e.isHiringManager);
  takeFirst((e) => e.isTechHr || e.isHr);
  while (pickedHiring.length < 4 && pickedHiring.length < hiring.length) {
    takeFirst(() => true);
  }
  const pickedHiringIds = new Set(pickedHiring.map((entry) => entry.person.id));

  const rankedPeers = candidates
    .filter((entry) => entry.referral > 0 && !pickedHiringIds.has(entry.person.id))
    .sort((a, b) => Number(b.hasEmail) - Number(a.hasEmail) || b.referral - a.referral);
  const pickedPeers = rankedPeers.slice(0, 2);
  const pickedPeerIds = new Set(pickedPeers.map((entry) => entry.person.id));

  const toContact = (
    entry: (typeof candidates)[number],
    track: ApplicationOutreachContact['track'],
  ): ApplicationOutreachContact => ({
    id: String(entry.person.id),
    name: clean(entry.person.name),
    title: clean(entry.person.current_title),
    track,
    linkedinUrl: linkedInEntity(entry.person.linkedin_url, 'in'),
    workEmail: rocketReachWorkEmail(entry.person),
    source: 'RocketReach API',
    reason: entry.reason,
  });

  const contacts = [
    ...pickedHiring.map((entry) => toContact(entry, 'HIRING')),
    ...pickedPeers.map((entry) => toContact(entry, 'REFERRAL')),
  ];
  const companies = [...new Set(unique.map((person) => linkedInEntity(person.current_employer_linkedin_url, 'company')).filter(Boolean))];
  return {
    contacts,
    alternateHiringContacts: hiring
      .filter((entry) => !pickedHiringIds.has(entry.person.id) && !pickedPeerIds.has(entry.person.id))
      .slice(0, 6)
      .map((entry) => toContact(entry, 'HIRING')),
    alternateReferralContacts: rankedPeers
      .slice(2, 6)
      .map((entry) => toContact(entry, 'REFERRAL')),
    companyLinkedin: companies.length === 1 ? companies[0] : undefined,
  };
}

async function rocketReach<T>(apiKey: string, endpoint: string, body?: unknown): Promise<T> {
  const response = await fetch(new URL(endpoint, ROCKETREACH), {
    method: body ? 'POST' : 'GET',
    headers: { 'Api-Key': apiKey, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  }).catch(() => { throw new ServiceUnavailableException('RocketReach did not respond. Try again shortly.'); });
  if (response.status === 401 || response.status === 403) throw new BadRequestException('RocketReach API access was denied. Check the key and your API plan.');
  if (response.status === 429) throw new ServiceUnavailableException('RocketReach rate limit reached. Try again later.');
  if (!response.ok) throw new ServiceUnavailableException('RocketReach could not complete this request.');
  return response.json() as Promise<T>;
}

const postingSchema = z.object({ url: z.string().trim().min(1).max(2000) });
const rocketKey = z.string().trim().min(1).max(256).refine((v) => !/[\r\n]/.test(v));
const contactSchema = z.object({ apiKey: rocketKey, company: z.string().trim().min(1).max(160), role: z.string().trim().min(1).max(160) });
const lookupSchema = contactSchema.omit({ role: true }).extend({ id: z.string().regex(/^\d{1,20}$/), checkStatus: z.boolean().optional() });
const planSchema = z.object({
  company: z.string().trim().min(1).max(160),
  role: z.string().trim().min(1).max(160),
  description: z.string().max(6000).optional(),
  companyLinkedin: z.string().max(400).optional(),
  companyCandidates: z
    .array(z.object({ url: z.string().max(400), label: z.string().max(160), subtitle: z.string().max(300).optional() }))
    .max(10)
    .optional(),
  scannedPeople: z
    .array(
      z.object({
        name: z.string().max(120),
        title: z.string().max(160),
        company: z.string().max(120).optional(),
        linkedinUrl: z.string().max(400).optional(),
        workEmail: z.string().max(254).optional(),
        source: z.enum(['LinkedIn tab', 'RocketReach tab']).optional(),
      }),
    )
    .max(40)
    .optional(),
});

function coreBrandLabel(company: string): string {
  const cleaned = clean(company, 120)
    .replace(/\s+(?:(?:pvt|private|limited|ltd|inc|incorporated|llc|corp|corporation|gmbh|llp)\s*)+$/i, '')
    .replace(/\s+(?:app|india|hq|labs?|tech|technologies|solutions?|software|digital|global|group|platforms?|studios?)$/i, '')
    .trim();
  return cleaned.length >= 3 ? cleaned : clean(company, 120);
}

function dedupeCaseInsensitive(items: string[], max = 6): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const val = clean(raw, 60);
    if (!val) continue;
    const key = val.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(val);
    if (out.length >= max) break;
  }
  return out;
}

function defaultKeywordsForRole(role: string): { hiringKeywords: string[]; referralKeywords: string[] } {
  const family = classifyJobRole(role);
  const roleLead = clean(role, 80).replace(/\s*[-–|]+\s*(?:i{1,3}|iv|v|\d+|intern|junior|senior|lead|fresher)$/i, '').trim() || role;
  const hiringKeywords = dedupeCaseInsensitive([
    'Technical Recruiter',
    'Talent Acquisition',
    'HR',
    family?.group === 'Engineering & IT' ? 'CTO' : 'Founder',
    'CEO',
    family?.group === 'Product & Design'
      ? 'Head of Product'
      : family?.group === 'Data & AI'
        ? 'Analytics Manager'
        : 'Engineering Manager',
  ], 6);
  const referralKeywords = dedupeCaseInsensitive([roleLead, ...(family?.keywords.slice(0, 4) ?? [])], 5);
  return { hiringKeywords, referralKeywords };
}

function buildDeterministicPlan(input: z.infer<typeof planSchema>): CareerOutreachPlan {
  const brand = coreBrandLabel(input.company);
  const { hiringKeywords, referralKeywords } = defaultKeywordsForRole(input.role);
  const safeCompanies = (input.companyCandidates ?? [])
    .map((c) => ({ ...c, url: linkedInEntity(c.url, 'company') }))
    .filter((c): c is { url: string; label: string; subtitle: string | undefined } => Boolean(c.url));
  const pickedCompany =
    linkedInEntity(input.companyLinkedin, 'company') ||
    safeCompanies.find((c) => companyKey(c.label) === companyKey(brand))?.url ||
    safeCompanies[0]?.url;

  const hiringQuery = hiringKeywords[0] || 'Technical Recruiter';
  const execQuery = hiringKeywords.find((k) => /\b(?:CTO|CEO|Founder)\b/i.test(k)) || 'Founder';
  const referralQuery = referralKeywords[0] || input.role;
  const whereToClick: CareerOutreachClickStep[] = [];
  if (pickedCompany) {
    whereToClick.push({
      step: 1,
      label: `Filter People: "${execQuery}" (CEO / CTO / Founder)`,
      url: `${pickedCompany}/people/?keywords=${encodeURIComponent(execQuery)}`,
      reason: 'Fast-track directly to the startup Founder, CEO, or CTO (exact current employees).',
    });
    whereToClick.push({
      step: 2,
      label: `Filter People: "${hiringQuery}" (Technical HR / HR)`,
      url: `${pickedCompany}/people/?keywords=${encodeURIComponent(hiringQuery)}`,
      reason: 'Direct Technical Recruiter / Talent Acquisition / HR handling this hiring pipeline.',
    });
    whereToClick.push({
      step: 3,
      label: `Filter People: "${referralQuery}"`,
      url: `${pickedCompany}/people/?keywords=${encodeURIComponent(referralQuery)}`,
      reason: 'Pick 2 closest teammates in this role family to ask for a personalized referral.',
    });
  } else {
    whereToClick.push({
      step: 1,
      label: `Open LinkedIn company search for "${brand}"`,
      url: `https://www.linkedin.com/search/results/companies/?keywords=${encodeURIComponent(brand)}`,
      reason: `Click the matching ${brand} card, then open its People tab.`,
    });
    whereToClick.push({
      step: 2,
      label: `Search hiring contacts (${hiringQuery})`,
      url: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${brand} ${hiringQuery}`)}`,
      reason: 'Find HR, Recruiter, CTO, CEO, or Hiring Manager to send your application cold message.',
    });
    whereToClick.push({
      step: 3,
      label: `Search referral peers (${referralQuery})`,
      url: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${brand} ${referralQuery}`)}`,
      reason: 'Pick 2 peers working in the same function for a referral ask.',
    });
  }
  whereToClick.push({
    step: 4,
    label: `Open RocketReach for "${brand}"`,
    url: `https://rocketreach.co/person?keyword=${encodeURIComponent(`${brand} ${referralKeywords[0] || input.role}`)}`,
    reason: 'Copy visible work emails for the shortlisted HR/founder and 2 referral contacts.',
  });

  const family = classifyJobRole(input.role);
  const whoToContact: CareerOutreachDecision[] = (input.scannedPeople ?? []).map((p) => {
    const title = clean(p.title, 160);
    const isHr = RECRUITER.test(title);
    const isExec = EXECUTIVE.test(title);
    const peerFamily = classifyJobRole(title);
    const sameTeam = Boolean(family && peerFamily?.id === family.id);
    const isMgr = MANAGER.test(title) && (sameTeam || /\bhiring manager\b/i.test(title));
    const hasEmail = Boolean(p.workEmail);
    const linkedInUrl = linkedInEntity(p.linkedinUrl, 'in');

    if (isHr || isExec || isMgr) {
      return {
        name: clean(p.name, 120),
        title,
        linkedinUrl: linkedInUrl,
        workEmail: p.workEmail,
        action: 'APPLY_COLD',
        channel: hasEmail ? 'EMAIL_AND_LINKEDIN' : linkedInUrl ? 'CONNECTION_NOTE' : 'NONE',
        reason: isHr
          ? 'HR/Recruiting handles screening for this opening.'
          : isExec
            ? 'Startup Founder/CTO/CEO can fast-track strong applicants.'
            : 'Likely hiring manager for this role.',
      };
    }
    if (sameTeam) {
      return {
        name: clean(p.name, 120),
        title,
        linkedinUrl: linkedInUrl,
        workEmail: p.workEmail,
        action: 'REFERRAL',
        channel: hasEmail ? 'EMAIL_AND_LINKEDIN' : linkedInUrl ? 'CONNECTION_NOTE' : 'NONE',
        reason: `Same team (${peerFamily?.label || 'role match'}) — ideal peer referral ask.`,
      };
    }
    return {
      name: clean(p.name, 120),
      title,
      linkedinUrl: linkedInUrl,
      workEmail: p.workEmail,
      action: 'SKIP',
      channel: 'NONE',
      reason: 'Different function from the target role.',
    };
  });

  const applyCount = whoToContact.filter((w) => w.action === 'APPLY_COLD').length;
  const refCount = whoToContact.filter((w) => w.action === 'REFERRAL').length;
  const summary = pickedCompany
    ? `Go to ${brand}'s People tab first, message HR/CTO/CEO (${applyCount} found) for direct application, and ask 2 closest ${referralKeywords[0] || input.role} peers (${refCount} found) for referrals.`
    : `Open LinkedIn company search for "${brand}", pick the matching company page, open its People tab, then filter for HR/CTO/CEO and ${referralKeywords[0] || input.role} peers.`;

  return {
    companyBrand: brand,
    companyLinkedin: pickedCompany,
    hiringKeywords,
    referralKeywords,
    whereToClick,
    whoToContact,
    summary,
    usedAi: false,
  };
}

const findEmailsSchema = z.object({
  company: z.string().trim().min(1).max(160),
  postingUrl: z.string().max(2000).optional(),
  description: z.string().max(6000).optional(),
  websiteUrl: z.string().max(400).optional(),
  companyDomain: z.string().max(200).optional(),
  includePublicFounders: z.boolean().optional(),
  contacts: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(120),
        title: z.string().max(160).optional(),
        track: z.enum(['HIRING', 'REFERRAL']).optional(),
        workEmail: z.string().max(254).optional(),
      }),
    )
    .max(30)
    .default([]),
});

const validateEmailSchema = z.object({
  email: z.string().trim().min(3).max(254),
});

const evaluateContactSchema = z.object({
  company: z.string().trim().min(1).max(160),
  role: z.string().trim().max(160).default(''),
  companyDomain: z.string().trim().max(200).optional(),
  targetSlot: z.enum(['CEO', 'CTO', 'HM', 'HR', 'REFERRAL']).optional(),
  candidateName: z.string().trim().max(120).optional(),
  candidateTitle: z.string().trim().max(200).optional(),
  candidateCompany: z.string().trim().max(160).optional(),
  candidateEmail: z.string().trim().max(254).optional(),
  candidateSnippet: z.string().trim().max(600).optional(),
});

export function evaluateContactDeterministic(input: z.infer<typeof evaluateContactSchema>): CareerContactEvaluation {
  const targetFull = companyKey(input.company);
  const targetCore = companyKey(
    input.company.replace(/\s+(?:app|india|hq|labs?|tech|technologies|solutions?|software|systems?|digital|global|group|careers?)$/i, ''),
  );
  const candCo = companyKey(input.candidateCompany || '');
  const cleanDomain = (input.companyDomain || '').toLowerCase().replace(/^https?:\/\//i, '').replace(/^www\./, '').split('/')[0];
  const domainStem = cleanDomain ? cleanDomain.split('.')[0] : '';
  const emailDomain = (input.candidateEmail || '').toLowerCase().split('@')[1] || '';

  let isRightCompany = true;
  let companyReason = 'Employer matches target company.';
  if (cleanDomain && emailDomain && !FREE_PERSONAL_EMAIL_DOMAINS.has(emailDomain)) {
    const cleanEmailRoot = emailDomain.replace(/^www\./, '');
    if (cleanEmailRoot === cleanDomain || cleanEmailRoot.endsWith(`.${cleanDomain}`)) {
      isRightCompany = true;
      companyReason = `Email domain matches ${cleanDomain}.`;
    } else if (domainStem.length >= 4 && !cleanEmailRoot.includes(domainStem)) {
      isRightCompany = false;
      companyReason = `Email domain (${cleanEmailRoot}) does not match ${cleanDomain}.`;
    }
  }
  if (isRightCompany && candCo) {
    const candCompact = candCo.replace(/\s+/g, '');
    const coreCompact = targetCore.replace(/\s+/g, '');
    const fullCompact = targetFull.replace(/\s+/g, '');
    const matches =
      (fullCompact && (candCompact.includes(fullCompact) || fullCompact.includes(candCompact))) ||
      (coreCompact.length >= 3 && (candCompact.includes(coreCompact) || coreCompact.includes(candCompact))) ||
      (domainStem.length >= 4 && (candCompact.includes(domainStem) || domainStem.includes(candCompact)));
    if (!matches) {
      isRightCompany = false;
      companyReason = `Employer "${input.candidateCompany}" does not match ${input.company}.`;
    }
  }
  if (isRightCompany && input.candidateSnippet && cleanDomain) {
    const snip = input.candidateSnippet.toLowerCase();
    const wantedTld = cleanDomain.includes('.') ? cleanDomain.slice(cleanDomain.lastIndexOf('.')) : '';
    if (
      wantedTld &&
      /\.[a-z]{2}\b/.test(snip) &&
      !snip.includes(cleanDomain) &&
      /@[a-z0-9.-]+\.(?:fr|de|es|ru|cn|jp|br|it|pl)\b/i.test(snip) &&
      !/\.(?:fr|de|es|ru|cn|jp|br|it|pl)$/i.test(wantedTld)
    ) {
      isRightCompany = false;
      companyReason = `Snippet references a foreign domain instead of ${cleanDomain}.`;
    }
  }

  if (!isRightCompany) {
    return { isRightCompany: false, tag: 'WRONG', confidence: 88, reason: companyReason, usedAi: false };
  }

  const title = input.candidateTitle || '';
  const tag: CareerContactRoleTag = CEO_FOUNDER.test(title)
    ? 'CEO'
    : CTO_ROLE.test(title)
      ? 'CTO'
      : TECH_HR.test(title) || RECRUITER.test(title)
        ? 'HR'
        : MANAGER.test(title)
          ? 'HM'
          : input.role && classifyJobRole(input.role)?.id && classifyJobRole(title)?.id === classifyJobRole(input.role)?.id
            ? 'REFERRAL'
            : input.candidateEmail || input.candidateName
              ? 'REFERRAL'
              : 'WRONG';
  const label =
    tag === 'CEO'
      ? 'CEO / Founder'
      : tag === 'CTO'
        ? 'CTO / Eng Lead'
        : tag === 'HR'
          ? 'HR / Tech HR'
          : tag === 'HM'
            ? 'Hiring Manager'
            : tag === 'REFERRAL'
              ? 'Team / Referral'
              : 'Unmatched role';
  return {
    isRightCompany: tag !== 'WRONG',
    tag,
    confidence: tag === 'WRONG' ? 40 : 80,
    reason: `${label} at ${input.candidateCompany || input.company}.`,
    usedAi: false,
  };
}

@Controller('outreach/application')
@UseGuards(JwtAuthGuard)
@Throttle({ default: { limit: 18, ttl: 60000 } })
export class ApplicationOutreachController {
  constructor(
    private readonly jobSources?: JobSourcesService,
    @Optional() private readonly aiService?: AIService,
    @Optional() private readonly emailTools?: EmailToolsService,
  ) {}

  @Post('validate-email')
  @Throttle({ default: { limit: 24, ttl: 60000 } })
  async validateEmail(
    @Body(new ZodValidationPipe(validateEmailSchema)) body: z.infer<typeof validateEmailSchema>,
  ): Promise<{
    email: string;
    status: CareerEmailStatus;
    confidence: number;
    evidence: string;
    deliverable: 'yes' | 'likely' | 'no' | 'unsure';
    suggestion?: string;
    mxHost?: string | null;
    provider?: string | null;
  }> {
    if (!this.emailTools) {
      throw new ServiceUnavailableException('Email validation service is not available on this server.');
    }
    const r = await this.emailTools.verifyEmail(body.email);
    const status: CareerEmailStatus = r.suggestion
      ? 'unavailable'
      : r.status === 'valid'
        ? 'verified'
        : r.status === 'invalid'
          ? 'unavailable'
          : r.evidence?.length
            ? 'published'
            : r.checks.catchAll
              ? 'catch_all'
              : 'likely_pattern';
    const evidence = r.suggestion
      ? `Possible typo in domain (${r.email.split('@')[1]}). Did you mean ${r.suggestion}?`
      : r.evidence?.[0] || r.verdict || r.reasons[0] || '';
    return {
      email: r.email,
      status,
      confidence: r.suggestion ? 0 : (r.confidence ?? 0),
      evidence,
      deliverable: r.suggestion ? 'no' : r.deliverable,
      suggestion: r.suggestion,
      mxHost: r.mxHost,
      provider: r.provider,
    };
  }

  @Post('find-emails')
  @Throttle({ default: { limit: 12, ttl: 60000 } })
  async findEmails(
    @Body(new ZodValidationPipe(findEmailsSchema)) body: z.infer<typeof findEmailsSchema>,
  ): Promise<CareerEmailEnrichmentResult> {
    if (!this.emailTools) {
      throw new ServiceUnavailableException('Email discovery service is not available on this server.');
    }
    return enrichCareerEmails(this.emailTools, body);
  }

  @Post('evaluate-contact')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async evaluateContact(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(evaluateContactSchema)) body: z.infer<typeof evaluateContactSchema>,
  ): Promise<CareerContactEvaluation> {
    const base = evaluateContactDeterministic(body);
    if (!this.aiService || !body.candidateTitle) return base;
    try {
      const provider = await this.aiService.getProviderForUser(user.userId);
      if (!provider || !provider.isConfigured()) return base;
      const aiRes = await provider.generateJson({
        system: `You verify whether a RocketReach/LinkedIn contact actually works at the target company and classify their role tag strictly as one of: CEO, CTO, HM, HR, REFERRAL, or WRONG. ${AI_SECURITY_RULES}`,
        prompt: [
          'Return JSON: { "isRightCompany": boolean, "tag": "CEO"|"CTO"|"HM"|"HR"|"REFERRAL"|"WRONG", "confidence": 0-100, "reason": "short 1-line reason" }.',
          'Rules:',
          '- isRightCompany=false & tag="WRONG" if employer/domain belongs to a different or foreign lookalike company.',
          '- Tag founders/CEO/co-founders/CPO/COO as "CEO".',
          '- Tag CTO/VP Engineering/Head of Engineering as "CTO".',
          '- Tag Technical Recruiter/HR/Talent Acquisition/Head of People as "HR".',
          '- Tag Engineering/Product/Hiring Managers/Directors/Team Leads as "HM".',
          '- Tag relevant peers in the same job family as "REFERRAL".',
          wrapUntrusted('TARGET_COMPANY', body.company),
          body.companyDomain ? wrapUntrusted('TARGET_DOMAIN', body.companyDomain) : '',
          body.role ? wrapUntrusted('TARGET_ROLE', body.role) : '',
          body.candidateName ? wrapUntrusted('CANDIDATE_NAME', body.candidateName) : '',
          body.candidateTitle ? wrapUntrusted('CANDIDATE_TITLE', body.candidateTitle) : '',
          body.candidateCompany ? wrapUntrusted('CANDIDATE_COMPANY', body.candidateCompany) : '',
          body.candidateEmail ? wrapUntrusted('CANDIDATE_EMAIL', body.candidateEmail) : '',
          body.candidateSnippet ? wrapUntrusted('SNIPPET', body.candidateSnippet) : '',
        ]
          .filter(Boolean)
          .join('\n'),
        maxTokens: 200,
        temperature: 0.1,
        timeoutMs: 8000,
      });
      const parsed = (typeof aiRes.data === 'string' ? parseJsonLoose(aiRes.data) : aiRes.data) as {
        isRightCompany?: unknown;
        tag?: unknown;
        confidence?: unknown;
        reason?: unknown;
      } | null;
      if (!parsed || typeof parsed !== 'object') return base;
      const validTags: CareerContactRoleTag[] = ['CEO', 'CTO', 'HM', 'HR', 'REFERRAL', 'WRONG'];
      const tag = validTags.includes(parsed.tag as CareerContactRoleTag) ? (parsed.tag as CareerContactRoleTag) : base.tag;
      const isRightCompany = typeof parsed.isRightCompany === 'boolean' ? parsed.isRightCompany : base.isRightCompany;
      return {
        isRightCompany: isRightCompany && tag !== 'WRONG',
        tag: isRightCompany ? tag : 'WRONG',
        confidence:
          typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence)
            ? Math.max(0, Math.min(100, Math.round(parsed.confidence)))
            : base.confidence,
        reason: clean(parsed.reason, 180) || base.reason,
        usedAi: true,
      };
    } catch {
      return base;
    }
  }

  @Post('plan')
  async plan(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(planSchema)) body: z.infer<typeof planSchema>,
  ): Promise<CareerOutreachPlan> {
    const base = buildDeterministicPlan(body);
    if (!this.aiService) return base;
    try {
      const provider = await this.aiService.getProviderForUser(user.userId);
      if (!provider.isConfigured()) return base;

      const allowedCompanyUrls = new Set(
        (body.companyCandidates ?? []).map((c) => linkedInEntity(c.url, 'company')).filter(Boolean) as string[],
      );
      if (base.companyLinkedin) allowedCompanyUrls.add(base.companyLinkedin);

      const prompt = [
        'Return strict JSON with keys:',
        '{',
        '  "selectedCompanyLinkedin": string | null,',
        '  "hiringKeywords": string[],',
        '  "referralKeywords": string[],',
        '  "summary": string,',
        '  "decisions": [{ "name": string, "action": "APPLY_COLD" | "REFERRAL" | "SKIP", "channel": "EMAIL_AND_LINKEDIN" | "LINKEDIN_DM" | "CONNECTION_NOTE" | "NONE", "reason": string }]',
        '}',
        'Rules:',
        '- For startup application outreach: prioritize HR/Recruiter/Talent Acquisition + Founder/CTO/CEO (or Hiring Manager) as APPLY_COLD.',
        '- Choose the 2 closest peers in the same function/team as REFERRAL.',
        '- Mark unrelated roles (sales, support, irrelevant teams) as SKIP.',
        '- Only pick selectedCompanyLinkedin from the provided candidates list (or null if none clearly matches). NEVER invent URLs.',
        '- Give concise, practical 1-line reasons (max 18 words each).',
        wrapUntrusted('COMPANY', body.company),
        wrapUntrusted('ROLE', body.role),
        body.description ? wrapUntrusted('JOB_DESC', body.description.slice(0, 1500)) : '',
        body.companyCandidates?.length
          ? wrapUntrusted('COMPANY_CANDIDATES', JSON.stringify(body.companyCandidates.slice(0, 8)))
          : '',
        body.scannedPeople?.length
          ? wrapUntrusted('PEOPLE_FOUND', JSON.stringify(body.scannedPeople.slice(0, 20).map((p) => ({ name: p.name, title: p.title, hasEmail: Boolean(p.workEmail), hasLinkedIn: Boolean(p.linkedinUrl) }))))
          : '',
      ]
        .filter(Boolean)
        .join('\n');

      const aiRes = await provider.generateJson({
        system: `You are JobSpirit's Outreach Strategist AI. Decide exactly which company page to open, what keywords to filter on LinkedIn People tab, and which specific people to cold-message for application vs referral. ${AI_SECURITY_RULES}`,
        prompt,
        maxTokens: 700,
        temperature: 0.2,
        timeoutMs: 12_000,
      });

      const parsed = (typeof aiRes.data === 'string' ? parseJsonLoose(aiRes.data) : aiRes.data) as {
        selectedCompanyLinkedin?: unknown;
        hiringKeywords?: unknown;
        referralKeywords?: unknown;
        summary?: unknown;
        decisions?: Array<{ name?: unknown; action?: unknown; channel?: unknown; reason?: unknown }>;
      } | null;

      if (!parsed || typeof parsed !== 'object') return base;

      const aiCompany = linkedInEntity(parsed.selectedCompanyLinkedin, 'company');
      const companyLinkedin = aiCompany && allowedCompanyUrls.has(aiCompany) ? aiCompany : base.companyLinkedin;
      const hiringKeywords = Array.isArray(parsed.hiringKeywords)
        ? dedupeCaseInsensitive(parsed.hiringKeywords.map((k) => clean(k, 40)), 5)
        : base.hiringKeywords;
      const referralKeywords = Array.isArray(parsed.referralKeywords)
        ? dedupeCaseInsensitive(parsed.referralKeywords.map((k) => clean(k, 40)), 5)
        : base.referralKeywords;

      const rebuilt = buildDeterministicPlan({
        ...body,
        companyLinkedin,
      });
      const finalHiring = hiringKeywords.length ? hiringKeywords : rebuilt.hiringKeywords;
      const finalReferral = referralKeywords.length ? referralKeywords : rebuilt.referralKeywords;
      const hiringQuery = finalHiring[0] || 'Technical Recruiter';
      const referralQuery = finalReferral[0] || body.role;

      const whereToClick = rebuilt.whereToClick.map((step) => {
        if (step.step === 2) {
          return {
            ...step,
            label: `Filter People: "${hiringQuery}"`,
            url: companyLinkedin
              ? `${companyLinkedin}/people/?keywords=${encodeURIComponent(hiringQuery)}`
              : `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${rebuilt.companyBrand} ${hiringQuery}`)}`,
          };
        }
        if (step.step === 3) {
          return {
            ...step,
            label: `Filter People: "${referralQuery}"`,
            url: companyLinkedin
              ? `${companyLinkedin}/people/?keywords=${encodeURIComponent(referralQuery)}`
              : `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${rebuilt.companyBrand} ${referralQuery}`)}`,
          };
        }
        return step;
      });

      const decisionByName = new Map(
        (Array.isArray(parsed.decisions) ? parsed.decisions : [])
          .filter((d) => typeof d?.name === 'string')
          .map((d) => [clean(d.name, 120).toLowerCase(), d]),
      );

      const whoToContact = rebuilt.whoToContact.map((orig) => {
        const ai = decisionByName.get(orig.name.toLowerCase());
        if (!ai) return orig;
        const action = ai.action === 'APPLY_COLD' || ai.action === 'REFERRAL' || ai.action === 'SKIP' ? ai.action : orig.action;
        const validChannel =
          ai.channel === 'EMAIL_AND_LINKEDIN' || ai.channel === 'LINKEDIN_DM' || ai.channel === 'CONNECTION_NOTE' || ai.channel === 'NONE'
            ? ai.channel
            : orig.channel;
        const channel = action === 'SKIP' ? 'NONE' : !orig.workEmail && validChannel === 'EMAIL_AND_LINKEDIN' ? (orig.linkedinUrl ? 'CONNECTION_NOTE' : 'NONE') : validChannel;
        return {
          ...orig,
          action,
          channel,
          reason: clean(ai.reason, 180) || orig.reason,
        };
      });

      return {
        companyBrand: rebuilt.companyBrand,
        companyLinkedin,
        hiringKeywords: finalHiring,
        referralKeywords: finalReferral,
        whereToClick,
        whoToContact,
        summary: clean(parsed.summary, 320) || rebuilt.summary,
        usedAi: true,
      };
    } catch {
      return base;
    }
  }

  @Post('posting')
  async posting(@Body(new ZodValidationPipe(postingSchema)) body: z.infer<typeof postingSchema>): Promise<ApplicationOutreachPosting> {
    const input = outreachHttpsUrl(body.url);
    if (!input) throw new BadRequestException('Enter a public HTTPS career page or job link.');
    const workable = await fetchWorkablePosting(input);
    if (workable) return workable;
    const { html, url } = await readOutreachPage(body.url);
    return postingFromHtml(html, url);
  }

  @Post('scan')
  async scan(@Body(new ZodValidationPipe(postingSchema)) body: z.infer<typeof postingSchema>): Promise<CareerOutreachScan> {
    const input = outreachHttpsUrl(body.url);
    if (!input) throw new BadRequestException('Enter a public HTTPS career page or job link.');
    if (/(^|\.)linkedin\.com$/i.test(input.hostname)) {
      throw new BadRequestException(
        'LinkedIn pages require login. Paste the company’s direct apply/career link, or use the JobSpirit side panel on that LinkedIn tab.',
      );
    }
    const workable = await fetchWorkablePosting(input);
    if (workable && workable.company && workable.role) {
      return { posting: workable, roles: [workable], source: 'posting' };
    }
    const board = publicBoard(input);
    const page = await readOutreachPage(body.url).catch((err) => {
      if (board && this.jobSources) return { html: '', url: input };
      throw err;
    });
    const { html, url } = page;
    const structured = html ? extractJsonLdJobPostings(html, url.href, 'MANUAL') : [];
    const posting = html
      ? postingFromHtml(html, url, structured)
      : { url: url.href, company: '', role: '', description: '' };
    const roles = careerRoles(structured, posting, url);
    if (roles.length) return { posting, roles, source: roles.length === 1 ? 'posting' : 'listings' };

    const activeBoard = publicBoard(url) ?? board;
    if (activeBoard && this.jobSources) {
      const listings = await this.jobSources.fetchPublicBoard(activeBoard.platform, activeBoard.token, posting.company || undefined).catch(() => []);
      const boardRoles = careerRoles(listings, posting, url);
      if (boardRoles.length) {
        const rawCo = posting.company || boardRoles[0].company;
        const company = rawCo === rawCo.toLowerCase() ? rawCo.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : rawCo;
        return {
          posting: { ...posting, company, role: '' },
          roles: boardRoles,
          source: 'board',
        };
      }
    }

    if (!html) {
      throw new BadRequestException('The page could not be read. You can enter the company and role from the listing.');
    }

    const links = careerRoles(this.jobSources?.extractHtmlJobLinks(html, url.href, 'MANUAL') ?? [], posting, url)
      .filter((role) => normalizeCanonicalJobUrl(role.url) !== normalizeCanonicalJobUrl(url.href));
    if (links.length) return { posting: { ...posting, company: posting.company || links[0].company, role: '' }, roles: links, source: 'listings' };
    if (posting.company && posting.role && !genericCareerTitle.test(posting.role)) return { posting, roles: [posting], source: 'posting' };
    return { posting: { ...posting, role: '' }, roles: [], source: 'manual' };
  }

  @Post('contacts')
  async contacts(@Body(new ZodValidationPipe(contactSchema)) body: z.infer<typeof contactSchema>): Promise<ApplicationOutreachDiscovery> {
    const family = classifyJobRole(body.role);
    const search = (titles: readonly string[]) => rocketReach<{ profiles?: RocketReachProfile[] }>(body.apiKey, 'search', {
      query: { current_employer: [body.company], current_title: titles }, start: 1, page_size: 25,
    });
    const matches = await Promise.all([search(HIRING_TITLES), search([body.role, ...(family?.keywords.slice(0, 9) ?? [])])]);
    if (matches.some((result) => !Array.isArray(result?.profiles))) throw new ServiceUnavailableException('RocketReach returned an unexpected search response.');
    return shortlistApplicationContacts(body.company, body.role, matches.flatMap((result) => result.profiles ?? []));
  }

  @Post('contact-email')
  async lookup(@Body(new ZodValidationPipe(lookupSchema)) body: z.infer<typeof lookupSchema>) {
    const response = body.checkStatus
      ? await rocketReach<RocketReachProfile[]>(body.apiKey, `person/checkStatus?ids=${body.id}`)
      : await rocketReach<RocketReachProfile>(body.apiKey, `person/lookup?id=${body.id}`);
    const profile = Array.isArray(response) ? response.find((person) => String(person?.id) === body.id) : response;
    if (!profile || String(profile.id) !== body.id) throw new BadRequestException('RocketReach did not return the selected contact.');
    if (profile.status && profile.status !== 'complete') return { pending: true };
    if (companyKey(clean(profile.current_employer)) !== companyKey(body.company)) throw new BadRequestException('This contact’s current employer could not be confirmed.');
    return { pending: false, workEmail: rocketReachWorkEmail(profile) };
  }
}
