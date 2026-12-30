import { FREE_PERSONAL_EMAIL_DOMAINS } from '@applypilot/config';
import type {
  CareerCompanyInbox,
  CareerContactEmailResult,
  CareerEmailEnrichmentResult,
  CareerEmailStatus,
  CareerPublicFounder,
} from '@applypilot/shared-types';
import { safeFetch } from '../common/security';
import { extractFoundersFromText, inferPattern, localFor, type PatternId, type PersonName } from '../email-tools/email-scrape';
import { COMMON_COMPANY_LOCALS, type EmailToolsService } from '../email-tools/email-tools.module';
import {
  checkGravatarExists,
  CONSUMER_PROVIDER_DOMAINS,
  emailApiConfigured,
  isDisposableDomain,
  isRoleLocal,
  normalizeDomainInput,
  resolveMailHosts,
  verifyWithApi,
} from '../email-tools/email-verify';

const ATS_HOST_RE =
  /(?:^|\.)(?:workable\.com|greenhouse\.io|lever\.co|ashbyhq\.com|myworkdayjobs\.com|workday\.com|smartrecruiters\.com|breezy\.hr|recruitee\.com|pinpointhq\.com|teamtailor\.com|bamboohr\.com|icims\.com|rippling\.com|jobvite\.com|taleo\.net|successfactors\.com|keka\.com|darwinbox\.(?:in|com)|zohorecruit\.(?:in|com)|freshteam\.com|greythr\.com|linkedin\.com|indeed\.com|wellfound\.com|angel\.co|naukri\.com|internshala\.com|foundit\.in|unstop\.com|cutshort\.io|hirist\.tech|instahyre\.com|apna\.co|shine\.com|docs\.google\.com|forms\.gle|typeform\.com|notion\.so|notion\.site|tally\.so|airtable\.com)$/i;

const PARKED_SITE_RE = /\b(?:domain (?:is )?for sale|buy this domain|sedoparking|hugedomains|godaddy\.com\/domains|parked free|domain has expired|afternic)\b/i;
const PARKED_MX_RE = /(?:park-mx|above\.com|sedoparking|bodis\.com|parkingcrew|parklogic|dan\.com|afternic|hugedomains|undeveloped\.com)/i;
const CORP_MX_RE = /(?:google\.com|googlemail\.com|outlook\.com|protection\.outlook|zoho\.(?:com|in|eu)|protonmail|mimecast|pphosted|proofpoint)/i;

const LEGAL_SUFFIX_RE = /\s+(?:(?:pvt|private|limited|ltd|inc|incorporated|llc|corp|corporation|gmbh|llp)\s*)+$/i;
const NOISE_SUFFIX_RE =
  /\s+(?:app|india|hq|labs?|tech|technologies|technology|solutions?|software|systems?|digital|global|ventures?|group|platforms?|studios?|services?|media|network|networks|online|official|careers?)$/i;

const DEFAULT_PATTERN_ORDER: PatternId[] = ['first', 'first.last', 'flast', 'firstlast', 'f.last', 'first_last', 'firstl'];

const INBOX_LABELS: Record<string, string> = {
  hr: 'HR inbox',
  careers: 'Careers inbox',
  founders: 'Founders inbox',
  talent: 'Talent / Recruiting',
  jobs: 'Jobs inbox',
  hiring: 'Hiring inbox',
  people: 'People Ops',
  recruiting: 'Recruiting inbox',
  recruitment: 'Recruitment inbox',
  team: 'Team inbox',
  contact: 'Contact inbox',
  info: 'General info',
  hello: 'Hello inbox',
  support: 'Support inbox',
};

const clean = (value: unknown, max = 160) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

const RESERVED_HOST_RE =
  /(?:^|\.)(?:invalid|local|localhost|test|example|internal|lan)$|^example\.(?:com|org|net)$/i;

export function isAtsOrPlatformHost(domain: string): boolean {
  return ATS_HOST_RE.test(domain.toLowerCase());
}

export function isReservedOrInvalidHost(domain: string): boolean {
  return RESERVED_HOST_RE.test(domain.toLowerCase());
}

const CAREER_SUBDOMAIN_RE = /^(?:careers?|jobs?|apply|hire|hiring|talent|boards?|work|join|people|life|campus)\./i;

/** Strips career-portal subdomains so careers.swiggy.com resolves to swiggy.com (where MX & emails live). */
export function stripCareerSubdomain(domain: string): string {
  let d = domain.trim().toLowerCase().replace(/^www\./, '');
  while (CAREER_SUBDOMAIN_RE.test(d)) {
    const next = d.replace(CAREER_SUBDOMAIN_RE, '');
    if (next.split('.').length < 2) break;
    d = next;
  }
  return d;
}

export function coreCompanySlug(company: string): { full: string; core: string; coreText: string } {
  const withoutLegal = clean(company, 120)
    .replace(/[^\p{L}\p{N}\s'-]+/gu, ' ')
    .replace(LEGAL_SUFFIX_RE, '')
    .trim();
  let coreText = withoutLegal;
  for (let i = 0; i < 3; i += 1) {
    const stripped = coreText.replace(NOISE_SUFFIX_RE, '').trim();
    if (!stripped || stripped === coreText || stripped.length < 3) break;
    coreText = stripped;
  }
  const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  return {
    full: compact(withoutLegal),
    core: compact(coreText),
    coreText,
  };
}

/** Extracts an optional ATS board slug from URLs like apply.workable.com/lokal-app/j/... or jobs.lever.co/acme/... */
function extractBoardSlug(postingUrl?: string): string {
  if (!postingUrl) return '';
  try {
    const url = new URL(postingUrl);
    if (!isAtsOrPlatformHost(url.hostname)) return '';
    const first = url.pathname.split('/').filter(Boolean)[0] ?? '';
    return /^[a-z0-9][a-z0-9-]{2,40}$/i.test(first) ? first.toLowerCase().replace(/-/g, '') : '';
  } catch {
    return '';
  }
}

export function buildCandidateDomains(company: string, postingUrl?: string): string[] {
  const { full, core } = coreCompanySlug(company);
  const slug = extractBoardSlug(postingUrl);
  const bases = [...new Set([full, slug, core].filter((b) => b.length >= 3 && b.length <= 40))];
  const out: string[] = [];
  const push = (d: string) => {
    const n = normalizeDomainInput(d);
    if (
      !n ||
      out.includes(n) ||
      isReservedOrInvalidHost(n) ||
      isAtsOrPlatformHost(n) ||
      CONSUMER_PROVIDER_DOMAINS.has(n) ||
      isDisposableDomain(n)
    ) return;
    out.push(n);
  };
  for (const b of bases) {
    push(`${b}.com`);
    push(`${b}.app`);
    push(`${b}.in`);
    push(`${b}.io`);
    push(`${b}.ai`);
    push(`${b}.dev`);
    push(`${b}.club`);
    push(`${b}.so`);
    push(`${b}.co`);
    push(`get${b}.com`);
  }
  if (core.length >= 3) {
    push(`${core}now.com`);
    push(`${core}pay.com`);
    push(`${core}app.com`);
    push(`get${core}app.com`);
    push(`${core}hq.com`);
    push(`${core}.co.in`);
    push(`${core}.finance`);
    push(`${core}.cloud`);
    push(`${core}.money`);
    push(`${core}.work`);
    push(`use${core}.com`);
    push(`try${core}.com`);
    push(`go${core}.com`);
    push(`${core}.tech`);
  }
  return out.slice(0, 28);
}

function parsePersonName(raw: string): PersonName | null {
  const cleaned = clean(raw, 100)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/^(?:dr|mr|ms|mrs|prof)\.?\s+/i, '')
    .replace(/[^A-Za-z\s'-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const parts = cleaned.split(' ').filter((p) => p.length >= 1);
  if (!parts.length) return null;
  const first = parts[0].replace(/[^A-Za-z]/g, '');
  const last = parts.length > 1 ? parts[parts.length - 1].replace(/[^A-Za-z]/g, '') : '';
  if (first.length < 2) return null;
  return { first, last };
}

export function generatePersonCandidates(
  name: string,
  domain: string,
  preferredPattern?: PatternId | null,
): Array<{ email: string; pattern: PatternId }> {
  const person = parsePersonName(name);
  if (!person) return [];
  const d = domain.toLowerCase();
  if (!person.last) {
    const local = person.first.toLowerCase();
    return local.length >= 2 ? [{ email: `${local}@${d}`, pattern: 'first' }] : [];
  }
  const order: PatternId[] = [
    ...(preferredPattern ? [preferredPattern] : []),
    ...DEFAULT_PATTERN_ORDER,
  ];
  const uniqueOrder = [...new Set(order)];
  const out: Array<{ email: string; pattern: PatternId }> = [];
  const seen = new Set<string>();
  for (const pid of uniqueOrder) {
    const local = localFor(pid, person);
    if (!local || local.length < 2 || !/^[a-z0-9._-]+$/.test(local)) continue;
    const email = `${local}@${d}`;
    if (seen.has(email)) continue;
    seen.add(email);
    out.push({ email, pattern: pid });
    if (out.length >= 6) break;
  }
  return out;
}

function jdClueWords(description?: string): string[] {
  if (!description) return [];
  const found = description.toLowerCase().match(/\b[a-z]{5,18}\b/g) ?? [];
  const stop = new Set([
    'about', 'their', 'there', 'which', 'would', 'could', 'should', 'other', 'years', 'experience', 'skills',
    'working', 'build', 'building', 'strong', 'ability', 'required', 'preferred', 'responsibilities', 'benefits',
    'company', 'looking', 'including', 'across', 'within', 'using', 'based', 'teams', 'roles', 'apply', 'bonus',
  ]);
  const counts = new Map<string, number>();
  for (const w of found) {
    if (stop.has(w)) continue;
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([w]) => w);
}

async function readSiteSnippet(domain: string): Promise<{ html: string; url: string } | null> {
  const SNIPPET_BYTES = 220_000;
  for (const host of [domain, `www.${domain}`]) {
    try {
      const res = await safeFetch(
        `https://${host}/`,
        {
          headers: { 'User-Agent': 'JobSpiritBot/1.0 (+domain check)', Accept: 'text/html' },
          signal: AbortSignal.timeout(4500),
        },
        { maxBytes: 8 * 1024 * 1024 },
      );
      if (!res.ok || !/html/i.test(res.headers.get('content-type') || 'html')) continue;
      let html = '';
      if (res.body) {
        const reader = res.body.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;
        while (total < SNIPPET_BYTES) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          chunks.push(value);
          total += value.length;
        }
        await reader.cancel().catch(() => undefined);
        html = Buffer.concat(chunks).toString('utf8');
      } else {
        html = (await res.text()).slice(0, SNIPPET_BYTES);
      }
      return { html, url: res.url || `https://${host}/` };
    } catch {
      /* try www or fail */
    }
  }
  return null;
}

/** Strict exact-label Wikidata P856 + Wikipedia "(company)" infobox website lookup (zero fuzzy matching). */
async function fetchWikidataOfficialDomain(company: string, coreText: string): Promise<string | undefined> {
  const cleanSite = (raw: string | undefined): string | undefined => {
    const d = normalizeDomainInput(raw || '');
    if (!d || isReservedOrInvalidHost(d) || isAtsOrPlatformHost(d) || CONSUMER_PROVIDER_DOMAINS.has(d)) return undefined;
    return d;
  };
  const ua = { 'User-Agent': 'JobSpiritBot/1.0 (+https://jobspirit.shivamtiwari.me)' };

  const wikiInfobox = async (): Promise<string | undefined> => {
    const wikiTitles = [...new Set([`${coreText} (company)`, `${company} (company)`])];
    for (const wt of wikiTitles) {
      try {
        const res = await fetch(
          `https://en.wikipedia.org/w/api.php?action=query&prop=revisions&rvprop=content&rvsection=0&format=json&titles=${encodeURIComponent(wt.replace(/\s+/g, '_'))}`,
          { headers: ua, signal: AbortSignal.timeout(3000) },
        );
        if (!res.ok) continue;
        const json = (await res.json()) as { query?: { pages?: Record<string, { missing?: string; revisions?: Array<{ '*'?: string }> }> } };
        const page = Object.values(json.query?.pages ?? {})[0];
        if (!page || 'missing' in page) continue;
        const wikitext = page.revisions?.[0]?.['*'] || '';
        const siteLine = wikitext.match(/\|\s*website\s*=\s*([^\n]+)/i)?.[1] || '';
        const urlMatch = siteLine.match(/(?:https?:\/\/|URL\|)([a-z0-9.-]+\.[a-z]{2,})/i)?.[1];
        const hit = cleanSite(urlMatch);
        if (hit) return hit;
      } catch {
        /* try next */
      }
    }
    return undefined;
  };

  try {
    const [wdRes, wikiRes] = await Promise.allSettled([
      (async () => {
        const sRes = await fetch(
          `https://www.wikidata.org/w/api.php?action=wbsearchentities&format=json&language=en&limit=3&search=${encodeURIComponent(coreText)}`,
          { headers: ua, signal: AbortSignal.timeout(3000) },
        );
        if (sRes.ok) {
          const sData = (await sRes.json()) as { search?: Array<{ id?: string; label?: string; description?: string }> };
          const companyLow = company.toLowerCase();
          const coreLow = coreText.toLowerCase();
          const hit = (sData.search ?? []).find(
            (item) =>
              item.id &&
              item.label &&
              (item.label.toLowerCase() === coreLow || item.label.toLowerCase() === companyLow) &&
              /(company|startup|fintech|commerce|payment|software|platform|app|corporation|bank|firm|enterprise)/i.test(item.description || ''),
          );
          if (hit?.id) {
            const eRes = await fetch(`https://www.wikidata.org/wiki/Special:EntityData/${hit.id}.json`, {
              headers: ua,
              signal: AbortSignal.timeout(3000),
            });
            if (eRes.ok) {
              const eData = (await eRes.json()) as { entities?: Record<string, { claims?: { P856?: Array<{ mainsnak?: { datavalue?: { value?: string } } }> } }> };
              const d = cleanSite(eData.entities?.[hit.id]?.claims?.P856?.[0]?.mainsnak?.datavalue?.value);
              if (d) return d;
            }
          }
        }
        // Fallback to exact enwiki sitelink (handles "Zepto (company)", "Linear (company)" cleanly).
        const slRes = await fetch(
          `https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&sites=enwiki&props=claims&titles=${encodeURIComponent(`${coreText} (company)`)}`,
          { headers: ua, signal: AbortSignal.timeout(3000) },
        );
        if (slRes.ok) {
          const slData = (await slRes.json()) as { entities?: Record<string, { claims?: { P856?: Array<{ mainsnak?: { datavalue?: { value?: string } } }> } }> };
          const ent = Object.values(slData.entities ?? {})[0];
          const d = cleanSite(ent?.claims?.P856?.[0]?.mainsnak?.datavalue?.value);
          if (d) return d;
        }
        return undefined;
      })(),
      wikiInfobox(),
    ]);
    return (wdRes.status === 'fulfilled' && wdRes.value) || (wikiRes.status === 'fulfilled' && wikiRes.value) || undefined;
  } catch {
    return undefined;
  }
}

export interface DiscoveredDomainResult {
  domain?: string;
  source?: 'user' | 'website' | 'discovered';
  evidence?: string;
}

export async function discoverCompanyDomain(input: {
  company: string;
  postingUrl?: string;
  description?: string;
  websiteUrl?: string;
  companyDomain?: string;
}): Promise<DiscoveredDomainResult> {
  // 1. Explicit user-supplied domain or website URL (highest trust; strip career subdomains like careers.swiggy.com).
  const rawUserDomain = normalizeDomainInput(input.companyDomain || '') || normalizeDomainInput(input.websiteUrl || '');
  const userDomain = rawUserDomain ? stripCareerSubdomain(rawUserDomain) : '';
  if (
    userDomain &&
    !isReservedOrInvalidHost(userDomain) &&
    !isAtsOrPlatformHost(userDomain) &&
    !CONSUMER_PROVIDER_DOMAINS.has(userDomain) &&
    !isDisposableDomain(userDomain)
  ) {
    return {
      domain: userDomain,
      source: input.companyDomain ? 'user' : 'website',
      evidence: input.companyDomain ? `Using provided domain ${userDomain}.` : `Extracted from company website (${userDomain}).`,
    };
  }

  // 2. If postingUrl itself sits on the employer's own domain (not an ATS or reserved/invalid domain), use its apex domain directly.
  if (input.postingUrl) {
    const rawPostingDomain = normalizeDomainInput(input.postingUrl);
    const postingDomain = rawPostingDomain ? stripCareerSubdomain(rawPostingDomain) : '';
    if (
      postingDomain &&
      !isReservedOrInvalidHost(postingDomain) &&
      !isAtsOrPlatformHost(postingDomain) &&
      !CONSUMER_PROVIDER_DOMAINS.has(postingDomain) &&
      !isDisposableDomain(postingDomain)
    ) {
      return {
        domain: postingDomain,
        source: 'website',
        evidence: `Taken directly from the career page domain (${postingDomain}).`,
      };
    }
  }

  // 3. Probe smart candidate domains: MX first (fast DNS with 1 retry on primary exact-brand domains), then homepage brand-identity match!
  const candidates = buildCandidateDomains(input.company, input.postingUrl);
  if (!candidates.length) return {};
  const { full, core, coreText } = coreCompanySlug(input.company);
  const tldRank = (d: string) => {
    if (d.endsWith('.com')) return 14;
    if (/\.(app|in|io|ai|dev|club|so)$/.test(d)) return 10;
    if (d.endsWith('.co.in') || d.endsWith('.org') || d.endsWith('.tech') || d.endsWith('.finance') || d.endsWith('.cloud')) return 6;
    if (d.endsWith('.co')) return 2;
    return 0;
  };
  const mxCheckOne = async (domain: string, allowRetry: boolean): Promise<{ domain: string; hosts: string[] } | null> => {
    for (let attempt = 0; attempt < (allowRetry ? 2 : 1); attempt += 1) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const mail = await Promise.race([
          resolveMailHosts(domain),
          new Promise<{ hasMail: boolean; hosts: string[] }>((resolve) => {
            timer = setTimeout(() => resolve({ hasMail: false, hosts: [] }), 3500);
          }),
        ]);
        if (mail.hasMail) {
          // Drop known domain-parking MX servers (e.g. park-mx.above.com on razorpay.co).
          if (mail.hosts.every((h) => PARKED_MX_RE.test(h))) return null;
          return { domain, hosts: mail.hosts };
        }
      } catch {
        /* retry if allowed */
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    return null;
  };

  const [mxResults, wdDomain] = await Promise.all([
    Promise.all(
      candidates.map((domain) => {
        const base = domain.split('.')[0];
        const isPrimary = (base === core || base === full) && /\.(com|app|in|io)$/.test(domain);
        return mxCheckOne(domain, isPrimary);
      }),
    ),
    fetchWikidataOfficialDomain(input.company, coreText),
  ]);
  const mxHostMap = new Map<string, string[]>();
  for (const r of mxResults) {
    if (r) mxHostMap.set(r.domain, r.hosts);
  }
  if (wdDomain && !mxHostMap.has(wdDomain)) {
    const wdMx = await mxCheckOne(wdDomain, true);
    if (wdMx) mxHostMap.set(wdMx.domain, wdMx.hosts);
  }
  const withMx = [...mxHostMap.keys()].sort((a, b) => {
    if (wdDomain && (a === wdDomain || b === wdDomain)) return Number(b === wdDomain) - Number(a === wdDomain);
    const aBase = a.split('.')[0];
    const bBase = b.split('.')[0];
    const aExact = Number(aBase === full || aBase === core);
    const bExact = Number(bBase === full || bBase === core);
    return bExact - aExact || tldRank(b) - tldRank(a);
  });
  if (!withMx.length) return {};

  const fullLower = clean(input.company, 120).toLowerCase();
  const coreLower = coreText.toLowerCase();
  const clues = jdClueWords(input.description);

  const scored = await Promise.all(
    withMx.slice(0, 12).map(async (domain) => {
      const page = await readSiteSnippet(domain);
      const compactDomain = domain.split('.')[0].replace(/[^a-z0-9]/g, '');
      const hosts = mxHostMap.get(domain) ?? [];
      const isCorpMx = hosts.some((h) => CORP_MX_RE.test(h));
      let score = 0;
      const reasons: string[] = [];

      if (wdDomain && domain === wdDomain) {
        score += 95;
        reasons.push(`verified official domain (${domain})`);
      }

      if (page) {
        if (compactDomain === core && /\.(com|app|in|io|ai|dev)$/.test(domain)) {
          score += 46;
          reasons.push(`exact primary domain "${domain}"`);
        } else if (full.length >= 4 && compactDomain.includes(full)) {
          score += 36;
          reasons.push(`domain contains "${full}"`);
        } else if (core.length >= 3 && compactDomain === core) {
          score += 24;
          reasons.push(`domain matches "${core}"`);
        } else if (core.length >= 3 && compactDomain.includes(core)) {
          score += 18;
        }
        if (isCorpMx) score += 10;

        const og = clean(page.html.match(/property=["']og:site_name["'][^>]*content=["']([^"']{1,120})["']/i)?.[1], 120).toLowerCase();
        const title = clean(page.html.match(/<title[^>]*>([^<]{1,180})<\/title>/i)?.[1], 180).toLowerCase();
        const plain = page.html
          .replace(/<script[\s\S]*?<\/script>/gi, ' ')
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .toLowerCase()
          .slice(0, 25_000);

        if (PARKED_SITE_RE.test(plain.slice(0, 3000))) {
          return { domain, score: -100, evidence: 'Parked domain' };
        }
        if ((fullLower && (og.includes(fullLower) || title.includes(fullLower)))) {
          score += 45;
          reasons.push(`title matches "${input.company}"`);
        } else if (coreLower && (og.includes(coreLower) || title.includes(coreLower))) {
          score += 28;
          reasons.push(`title matches "${coreText}"`);
        }
        if (fullLower && plain.includes(fullLower)) score += 18;
        const clueHits = clues.filter((w) => plain.includes(w)).length;
        if (clueHits > 0) {
          score += Math.min(18, clueHits * 4);
          reasons.push(`${clueHits} JD term${clueHits === 1 ? '' : 's'} matched`);
        }
        score += tldRank(domain);
      } else {
        // Unreadable homepage (WAF/Cloudflare/timeout): NEVER let an unconfirmed random domain pass threshold (>=35) on DNS alone!
        score += wdDomain === domain ? 5 : isCorpMx ? 16 : 8;
        if (reasons.length === 0) reasons.push('MX active (homepage unreadable)');
      }

      let finalDomain = domain;
      if (page?.url) {
        const finalHost = normalizeDomainInput(page.url);
        if (
          finalHost &&
          finalHost !== domain &&
          !isReservedOrInvalidHost(finalHost) &&
          !isAtsOrPlatformHost(finalHost) &&
          !CONSUMER_PROVIDER_DOMAINS.has(finalHost) &&
          finalHost.split('.')[0].replace(/[^a-z0-9]/g, '').includes(core || full)
        ) {
          finalDomain = finalHost;
          score += Math.max(0, tldRank(finalHost) - tldRank(domain));
        }
      }

      return {
        domain: finalDomain,
        score,
        evidence: reasons.length ? `Matched ${finalDomain} (${reasons.join(', ')}).` : `Matched ${finalDomain}.`,
      };
    }),
  );

  scored.sort((a, b) => b.score - a.score);
  const winner = scored[0];
  if (!winner || winner.score < 35) return {};
  return { domain: winner.domain, source: 'discovered', evidence: winner.evidence };
}

function inboxLabel(email: string): string {
  const local = email.split('@')[0]?.toLowerCase() ?? '';
  return INBOX_LABELS[local] || 'Published company email';
}

/**
 * Strict exact-title Wikipedia REST fallback when a startup's JS-rendered website exposes 0 founders in static HTML.
 * Only accepts exact "<Company> (company)" or "<Company>" articles whose summary explicitly describes a company matching `company`.
 */
async function fetchPublicFoundersFromWikipedia(company: string, coreText: string): Promise<Array<{ name: string; title: string; sourceUrl?: string }>> {
  const candidates = [...new Set([`${coreText} (company)`, `${company} (company)`, coreText].filter((s) => s.length >= 3))];
  const coreLow = coreText.toLowerCase();
  for (const title of candidates) {
    try {
      const res = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/\s+/g, '_'))}`, {
        headers: { 'User-Agent': 'JobSpiritBot/1.0 (+https://jobspirit.shivamtiwari.me)' },
        signal: AbortSignal.timeout(3500),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as { title?: string; extract?: string; description?: string; content_urls?: { desktop?: { page?: string } } };
      const extract = clean(data.extract, 1500);
      const desc = clean(data.description, 200).toLowerCase();
      if (!extract || !extract.toLowerCase().includes(coreLow)) continue;
      if (!/(company|software|startup|platform|fintech|commerce|app|corporation|bank|firm|enterprise)/i.test(`${desc} ${extract.slice(0, 180)}`)) {
        continue;
      }
      const parsed = extractFoundersFromText(`<p>${extract}</p>`);
      if (parsed.length) {
        const src = data.content_urls?.desktop?.page;
        return parsed.map((f) => ({ ...f, sourceUrl: src }));
      }
    } catch {
      /* ignore transient Wikipedia failures */
    }
  }
  return [];
}

export interface EnrichCareerEmailsInput {
  company: string;
  postingUrl?: string;
  description?: string;
  websiteUrl?: string;
  companyDomain?: string;
  contacts: Array<{ name: string; title?: string; track?: 'HIRING' | 'REFERRAL'; workEmail?: string }>;
  includePublicFounders?: boolean;
}

export async function enrichCareerEmails(
  emailTools: EmailToolsService,
  input: EnrichCareerEmailsInput,
): Promise<CareerEmailEnrichmentResult> {
  const notes: string[] = [];
  const discovered = await discoverCompanyDomain(input);
  if (!discovered.domain) {
    return {
      company: input.company,
      acceptAll: null,
      smtpAvailable: false,
      companyInboxes: [],
      publicFounders: [],
      results: [],
      notes: [
        `Could not confidently confirm the website domain for "${input.company}". Enter it manually (e.g. getlokalapp.com) or run Auto-scan Chrome tabs so JobSpirit grabs it from LinkedIn.`,
      ],
    };
  }

  const domain = discovered.domain;
  const [site, wikiFounders] = await Promise.all([
    emailTools.getSiteSnapshot(domain).catch(() => ({
      origin: null,
      organization: undefined,
      linkedinUrl: undefined as string | undefined,
      emails: [] as Array<[string, string]>,
      people: [] as PersonName[],
      founders: [] as Array<{ name: string; title: string; sourceUrl?: string }>,
      pages: 0,
    })),
    input.includePublicFounders === false
      ? Promise.resolve([] as Array<{ name: string; title: string; sourceUrl?: string }>)
      : fetchPublicFoundersFromWikipedia(input.company, coreCompanySlug(input.company).coreText),
  ]);
  const websiteUrl = site.origin || `https://${domain}`;
  const companyLinkedin = site.linkedinUrl;
  const siteEmailMap = new Map(site.emails.map(([e, url]) => [e.toLowerCase(), url]));
  const siteEmails = [...siteEmailMap.keys()].filter((e) => e.endsWith(`@${domain}`));
  const sitePattern = inferPattern(
    siteEmails.map((e) => e.split('@')[0]),
    site.people,
  );

  // Merge user-provided contacts + discovered public founders (static site + parallel exact-title Wikipedia!).
  const brandWords = new Set([coreCompanySlug(input.company).core, coreCompanySlug(input.company).full, domain.split('.')[0]].filter((w) => w.length >= 3));
  const rawFounders = (site.founders ?? []).length > 0 ? (site.founders ?? []) : wikiFounders;
  const publicFounderRaw =
    input.includePublicFounders === false
      ? []
      : rawFounders.filter((f) => {
          const tokens = f.name.toLowerCase().split(/\s+/);
          return !tokens.some((t) => brandWords.has(t));
        });
  const peopleMap = new Map<string, { name: string; title?: string; workEmail?: string; isFounderFromSite: boolean; sourceUrl?: string }>();
  for (const c of input.contacts) {
    const nm = clean(c.name, 120);
    if (!nm) continue;
    const key = nm.toLowerCase();
    peopleMap.set(key, {
      name: nm,
      title: clean(c.title, 160) || undefined,
      workEmail: clean(c.workEmail, 254).toLowerCase() || undefined,
      isFounderFromSite: false,
    });
  }
  for (const f of publicFounderRaw) {
    const key = f.name.toLowerCase();
    if (!peopleMap.has(key)) {
      peopleMap.set(key, { name: f.name, title: f.title, isFounderFromSite: true, sourceUrl: f.sourceUrl });
    }
  }

  const perPersonCandidates = new Map<string, Array<{ email: string; pattern: PatternId }>>();
  for (const [key, person] of peopleMap.entries()) {
    const cands = generatePersonCandidates(person.name, domain, sitePattern);
    // Keep any already-found domain email at the front so we verify it honestly too.
    if (person.workEmail && person.workEmail.endsWith(`@${domain}`) && !FREE_PERSONAL_EMAIL_DOMAINS.has(domain)) {
      if (!cands.some((c) => c.email === person.workEmail)) {
        cands.unshift({ email: person.workEmail, pattern: sitePattern || 'first.last' });
      }
    }
    perPersonCandidates.set(key, cands);
  }

  const roleEmails = COMMON_COMPANY_LOCALS.map((local) => `${local}@${domain}`).filter((e) => !siteEmailMap.has(e));

  // Two-phase SMTP batching so 15–30 scanned CEO/CTO/HR/Tech-Recruiter/Referral contacts never hit per-session RCPT limits:
  // Phase 1 probes website emails + role inboxes + first 3 people (all patterns) to learn catch-all status & winning pattern.
  const allEntries = [...peopleMap.entries()];
  const phase1Keys = new Set(allEntries.slice(0, 3).map(([k]) => k));
  const phase1PersonEmails = allEntries
    .filter(([k]) => phase1Keys.has(k))
    .flatMap(([k]) => (perPersonCandidates.get(k) ?? []).map((c) => c.email));
  const phase1Emails = [...new Set([...siteEmails, ...phase1PersonEmails, ...roleEmails])];
  const { mail, auth, probe } = await emailTools.probeDomainBatch(domain, phase1Emails, siteEmails.length);

  // Tally dominant pattern from Phase 1 SMTP-accepted personal mailboxes (when non-catch-all).
  const patternTally = new Map<PatternId, number>();
  const tallyFromCandidates = (keys: string[]) => {
    for (const k of keys) {
      for (const c of perPersonCandidates.get(k) ?? []) {
        if (isRoleLocal(c.email.split('@')[0])) continue;
        if (probe.outcomes.get(c.email) === 'accepted') {
          patternTally.set(c.pattern, (patternTally.get(c.pattern) ?? 0) + 1);
        }
      }
    }
  };
  if (probe.available && probe.catchAll === false) {
    tallyFromCandidates([...phase1Keys]);
  }

  // Phase 2: For remaining contacts (up to 27 more!), probe winning pattern + backup first in small clean batches (~20 RCPTs/session).
  if (probe.available && probe.catchAll === false && allEntries.length > 3) {
    const phase1Winner = [...patternTally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? sitePattern;
    const remainingKeys = allEntries.slice(3).map(([k]) => k);
    const phase2Targets: string[] = [];
    for (const k of remainingKeys) {
      const cands = perPersonCandidates.get(k) ?? [];
      const ordered = phase1Winner
        ? [...cands].sort((a, b) => Number(b.pattern === phase1Winner) - Number(a.pattern === phase1Winner))
        : cands;
      const toTry = phase1Winner ? ordered.slice(0, 2) : ordered.slice(0, 4);
      for (const c of toTry) {
        if (!probe.outcomes.has(c.email)) phase2Targets.push(c.email);
      }
    }
    const BATCH_MAX = 20;
    const uniqueP2 = [...new Set(phase2Targets)];
    for (let i = 0; i < uniqueP2.length; i += BATCH_MAX) {
      const slice = uniqueP2.slice(i, i + BATCH_MAX);
      const extra = await emailTools.probeDomainBatch(domain, slice, 0);
      for (const [em, outcome] of extra.probe.outcomes.entries()) probe.outcomes.set(em, outcome);
      if (!extra.probe.available) break;
    }
    tallyFromCandidates(remainingKeys);

    // Phase 3: Tiny fallback pass ONLY for contacts whose top 2 guesses were rejected (550), checking their remaining candidates.
    const phase3Targets: string[] = [];
    for (const k of remainingKeys) {
      const cands = perPersonCandidates.get(k) ?? [];
      if (cands.some((c) => probe.outcomes.get(c.email) === 'accepted')) continue;
      for (const c of cands) {
        if (!probe.outcomes.has(c.email)) phase3Targets.push(c.email);
      }
    }
    const uniqueP3 = [...new Set(phase3Targets)];
    for (let i = 0; i < uniqueP3.length; i += BATCH_MAX) {
      const slice = uniqueP3.slice(i, i + BATCH_MAX);
      const extra = await emailTools.probeDomainBatch(domain, slice, 0);
      for (const [em, outcome] of extra.probe.outcomes.entries()) probe.outcomes.set(em, outcome);
      if (!extra.probe.available) break;
    }
    tallyFromCandidates(remainingKeys);
  }

  if (!mail.hasMail) {
    return {
      company: input.company,
      domain,
      websiteUrl,
      companyLinkedin,
      domainSource: discovered.source,
      domainEvidence: discovered.evidence,
      acceptAll: null,
      smtpAvailable: false,
      companyInboxes: [],
      publicFounders: publicFounderRaw,
      results: [],
      notes: [`${domain} has no active mail server (no MX record). Verify the company's email domain.`],
    };
  }

  const winningPattern =
    sitePattern ||
    ([...patternTally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null);

  if (probe.catchAll === true) {
    notes.push(`${domain} is catch-all (accepts every address over SMTP, so exact individual mailboxes cannot be confirmed by SMTP alone).`);
  } else if (!probe.available) {
    notes.push(
      probe.blockedReason === 'ip_policy'
        ? `SMTP check blocked by mail server IP policy (${probe.lastDiagnostic || 'Spamhaus / residential IP'}). Showing published addresses and best-guess patterns.`
        : `SMTP port 25 did not respond for ${domain}. Showing published addresses and best-guess patterns.`,
    );
  }
  if (winningPattern) {
    notes.push(`Detected naming pattern: ${winningPattern}@${domain}`);
  }
  if (auth.spf === true && auth.dmarc === true) {
    notes.push(`Mail authentication active (SPF + DMARC${auth.dmarcPolicy ? ` p=${auth.dmarcPolicy}` : ''}).`);
  }

  const results: CareerContactEmailResult[] = [];
  const foundersOut: CareerPublicFounder[] = [];

  for (const [key, person] of peopleMap.entries()) {
    const cands = perPersonCandidates.get(key) ?? [];
    const orderedCands = winningPattern
      ? [...cands].sort((a, b) => Number(b.pattern === winningPattern) - Number(a.pattern === winningPattern))
      : cands;

    let bestEmail: string | undefined;
    let status: CareerEmailStatus = 'unavailable';
    let confidence = 0;
    let evidence = '';
    let alternates: string[] = [];
    let matchedPattern: string | undefined = winningPattern ? `${winningPattern}@${domain}` : undefined;

    // Case 1: Existing external email (e.g. RocketReach) on another domain.
    if (person.workEmail && !person.workEmail.endsWith(`@${domain}`) && !FREE_PERSONAL_EMAIL_DOMAINS.has(person.workEmail.split('@')[1] ?? '')) {
      bestEmail = person.workEmail;
      status = 'published';
      confidence = 0.85;
      evidence = `Provided directly by source (${person.workEmail}).`;
    } else if (probe.available && probe.catchAll === false) {
      const accepted = orderedCands.filter((c) => probe.outcomes.get(c.email) === 'accepted');
      const rejected = orderedCands.filter((c) => probe.outcomes.get(c.email) === 'rejected');
      const published = orderedCands.find((c) => siteEmailMap.has(c.email) && probe.outcomes.get(c.email) !== 'rejected');

      if (published) {
        bestEmail = published.email;
        status = 'verified';
        confidence = 0.99;
        matchedPattern = `${published.pattern}@${domain}`;
        evidence = `Published on ${domain} and accepted by ${probe.mxHost || 'mail server'} (non-catch-all).`;
        alternates = accepted.filter((a) => a.email !== bestEmail).map((a) => a.email).slice(0, 3);
      } else if (accepted.length > 0) {
        const pick = accepted[0];
        bestEmail = pick.email;
        status = 'verified';
        matchedPattern = `${pick.pattern}@${domain}`;
        const patternConfirmedByPeers = (patternTally.get(pick.pattern) ?? 0) >= 2;
        confidence = pick.pattern === 'first' && !patternConfirmedByPeers ? 0.92 : 0.98;
        const rejectedNote = rejected.length
          ? `; ${rejected.slice(0, 2).map((r) => r.email.split('@')[0] + '@').join(', ')} rejected (550)`
          : '';
        evidence = `Accepted by ${probe.mxHost || 'mail server'} (250, non-catch-all)${rejectedNote}.${
          pick.pattern === 'first' && !patternConfirmedByPeers ? ' First-name mailbox — double-check if two employees share this name.' : ''
        }`;
        alternates = accepted.slice(1, 4).map((a) => a.email);
      } else if (rejected.length === orderedCands.length && orderedCands.length > 0) {
        status = 'unavailable';
        confidence = 0;
        evidence = `All ${orderedCands.length} pattern candidates were rejected (550) by ${probe.mxHost || 'mail server'}.`;
      } else {
        const fallback = orderedCands[0];
        if (fallback) {
          bestEmail = fallback.email;
          status = 'likely_pattern';
          confidence = 0.45;
          evidence = 'Mail server did not confirm this candidate; try alternate patterns or check LinkedIn.';
          alternates = orderedCands.slice(1, 4).map((c) => c.email);
        }
      }
    } else {
      // Catch-all OR SMTP unavailable: check published website email, optional API, and positive-only Gravatar.
      const published = orderedCands.find((c) => siteEmailMap.has(c.email));
      if (published) {
        bestEmail = published.email;
        status = 'published';
        confidence = 0.92;
        matchedPattern = `${published.pattern}@${domain}`;
        evidence = `Published directly on ${siteEmailMap.get(published.email) || domain}.`;
        alternates = orderedCands.filter((c) => c.email !== bestEmail).slice(0, 3).map((c) => c.email);
      } else if (orderedCands.length > 0) {
        const top = orderedCands[0];
        let verifiedExternally = false;
        if (emailApiConfigured()) {
          const api = await verifyWithApi(top.email);
          if (api && api.status === 'valid') {
            bestEmail = top.email;
            status = 'verified';
            confidence = 0.96;
            evidence = api.detail;
            verifiedExternally = true;
          }
        }
        if (!verifiedExternally && process.env.EMAIL_CHECK_GRAVATAR !== 'false') {
          for (const c of orderedCands.slice(0, 2)) {
            if (await checkGravatarExists(c.email)) {
              bestEmail = c.email;
              status = 'published';
              confidence = 0.78;
              evidence = `Public Gravatar profile exists for ${c.email}${probe.catchAll ? ' (catch-all domain)' : ''}.`;
              alternates = orderedCands.filter((x) => x.email !== c.email).slice(0, 3).map((x) => x.email);
              verifiedExternally = true;
              break;
            }
          }
        }
        if (!verifiedExternally) {
          bestEmail = top.email;
          status = probe.catchAll === true ? 'catch_all' : 'likely_pattern';
          confidence = probe.catchAll === true ? 0.55 : winningPattern ? 0.55 : 0.4;
          evidence =
            probe.catchAll === true
              ? `Catch-all domain — SMTP accepts every address, so this matches the ${winningPattern || top.pattern} pattern.`
              : `SMTP check unavailable (${probe.blockedReason === 'ip_policy' ? 'IP policy block' : 'no response'}) — suggested from ${winningPattern || top.pattern} pattern.`;
          alternates = orderedCands.slice(1, 4).map((c) => c.email);
        }
      }
    }

    const resItem: CareerContactEmailResult = {
      name: person.name,
      title: person.title,
      email: bestEmail,
      status,
      confidence,
      evidence,
      alternates,
      pattern: matchedPattern,
    };
    if (!person.isFounderFromSite || input.contacts.some((c) => c.name.toLowerCase() === key)) {
      results.push(resItem);
    }
    if (person.isFounderFromSite) {
      // Never leak angel-investors or customer testimonials from company websites on catch-all domains (e.g. Anthony Casalena on vercel.com/about).
      const fromWikipedia = /wikipedia\.org\/wiki\//i.test(person.sourceUrl || '');
      const verifiedOrPublished = status === 'verified' || status === 'published';
      if (status !== 'unavailable' && (verifiedOrPublished || fromWikipedia)) {
        foundersOut.push({
          name: person.name,
          title: person.title || 'Founder',
          email: bestEmail,
          emailStatus: status,
          emailConfidence: confidence,
          emailEvidence: evidence,
          emailAlternates: alternates,
          sourceUrl: person.sourceUrl,
        });
      }
    }
  }

  // Build clean company hiring / founders / support inboxes list.
  const companyInboxes: CareerCompanyInbox[] = [];
  const addedInboxes = new Set<string>();
  const pushInbox = (item: CareerCompanyInbox) => {
    if (addedInboxes.has(item.email)) return;
    addedInboxes.add(item.email);
    companyInboxes.push(item);
  };

  for (const email of siteEmails) {
    const outcome = probe.available ? probe.outcomes.get(email) : 'unknown';
    if (probe.catchAll === false && outcome === 'rejected') continue;
    pushInbox({
      email,
      status: probe.catchAll === false && outcome === 'accepted' ? 'verified' : 'published',
      label: inboxLabel(email),
      sourceUrl: siteEmailMap.get(email),
      confidence: probe.catchAll === false && outcome === 'accepted' ? 0.99 : 0.92,
    });
  }

  if (probe.available && probe.catchAll === false) {
    for (const email of roleEmails) {
      if (probe.outcomes.get(email) === 'accepted') {
        pushInbox({
          email,
          status: 'verified',
          label: inboxLabel(email),
          confidence: 0.95,
        });
      }
    }
  } else if (probe.catchAll === true) {
    for (const email of roleEmails.slice(0, 6)) {
      pushInbox({
        email,
        status: 'catch_all',
        label: `${inboxLabel(email)} (catch-all)`,
        confidence: 0.6,
      });
    }
  } else if (!companyInboxes.length) {
    for (const email of roleEmails.slice(0, 3)) {
      pushInbox({
        email,
        status: 'likely_pattern',
        label: `${inboxLabel(email)} (unverified)`,
        confidence: 0.45,
      });
    }
  }

  // Order inboxes by usefulness for applications (HR, Careers, Founders first).
  const priorityOrder = ['hr', 'careers', 'founders', 'talent', 'hiring', 'jobs', 'people', 'recruiting', 'recruitment', 'team', 'contact', 'info', 'hello', 'support'];
  const rank = (email: string) => {
    const local = email.split('@')[0] ?? '';
    const idx = priorityOrder.indexOf(local);
    return idx === -1 ? 50 : idx;
  };
  companyInboxes.sort((a, b) => rank(a.email) - rank(b.email));

  return {
    company: input.company,
    domain,
    websiteUrl,
    companyLinkedin,
    domainSource: discovered.source,
    domainEvidence: discovered.evidence,
    acceptAll: probe.catchAll,
    pattern: winningPattern ? `${winningPattern}@${domain}` : undefined,
    mxHost: probe.mxHost,
    smtpAvailable: probe.available,
    blockedReason: probe.blockedReason,
    companyInboxes: companyInboxes.slice(0, 10),
    publicFounders: foundersOut,
    results,
    notes,
  };
}
