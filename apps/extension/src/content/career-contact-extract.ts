import { FREE_PERSONAL_EMAIL_DOMAINS } from '@applypilot/config';

import type { CareerCompanyCandidate } from '@applypilot/shared-types';

export interface RawScannedContact {
  name: string;
  title: string;
  company?: string;
  linkedinUrl?: string;
  workEmail?: string;
  source: 'LinkedIn tab' | 'RocketReach tab';
}

export interface ContactPageScanOutput {
  authState: 'OK' | 'NEEDS_LOGIN' | 'NEEDS_VERIFICATION';
  limitReached?: boolean;
  companyLinkedin?: string;
  companyLabel?: string;
  companyWebsite?: string;
  companyCandidates?: CareerCompanyCandidate[];
  rocketReachLinks?: string[];
  googleLinkedInProfiles?: RawScannedContact[];
  emailFormat?: string;
  profileEmail?: string;
  profileEmails?: Array<{ email: string; type: 'work' | 'personal' }>;
  profileName?: string;
  profileTitle?: string;
  profileCompany?: string;
  profileLinkedin?: string;
  people: RawScannedContact[];
}

const clean = (value: unknown, max = 160) =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';

const LEGAL_SUFFIX_RE = /\s+(?:(?:pvt|private|limited|ltd|inc|incorporated|llc|corp|corporation|gmbh|llp)\s*)+$/i;
const BRAND_NOISE_RE = /\s+(?:app|india|hq|labs?|tech|technologies|technology|solutions?|software|systems?|digital|global|ventures?|group|platforms?|studios?|services?|media|network|networks|online|official|careers?)$/i;

export const normKey = (value: string) =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(LEGAL_SUFFIX_RE, '')
    .trim();

/** Strips ATS display suffixes like "App", "India", "Technologies", "HQ" so "Lokal App" also matches "Lokal". */
export function coreBrandName(company: string): string {
  let out = clean(company, 120)
    .replace(/[^\p{L}\p{N}\s.&'-]+/gu, ' ')
    .replace(LEGAL_SUFFIX_RE, '')
    .trim();
  for (let i = 0; i < 3; i++) {
    const stripped = out.replace(BRAND_NOISE_RE, '').trim();
    if (!stripped || stripped === out || stripped.length < 3) break;
    out = stripped;
  }
  return out;
}

export function companySearchVariants(company: string): string[] {
  const full = clean(company, 120);
  const core = coreBrandName(full);
  return Array.from(new Set([full, core].filter((s) => s.length >= 2)));
}

export function canonicalLinkedInUrl(raw: string | null | undefined, type: 'in' | 'company'): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw, 'https://www.linkedin.com');
    if (url.protocol !== 'https:' || !/(^|\.)linkedin\.com$/i.test(url.hostname)) return undefined;
    const match = url.pathname.match(new RegExp(`^/${type}/([\\w%-]+)(?:/|$)`, 'i'));
    if (!match?.[1]) return undefined;
    const slug = match[1].toLowerCase();
    // Skip LinkedIn utility paths under /company/
    if (type === 'company' && /^(?:unavailable|setup|admin|create|feed)$/.test(slug)) return undefined;
    return `https://www.linkedin.com/${type}/${match[1]}`;
  } catch {
    return undefined;
  }
}

const DOMAIN_LOCAL_PART_RE = /\.(?:com|in|co|io|ai|org|net|app|dev|fr|de|uk|us|edu|gov|me|biz|info|xyz|co\.in|co\.uk)$/i;

export function isMaskedOrInvalidEmail(raw: string): boolean {
  const email = raw.trim().toLowerCase();
  if (!email.includes('@')) return true;
  if (email.startsWith('@') || email.endsWith('@')) return true;
  if (/\*|\.\.|•|●|\bx{3,}@/.test(email)) return true;
  if (/\.(?:png|jpe?g|gif|svg|webp|css|js)$/i.test(email)) return true;
  const [local, domain] = email.split('@');
  if (!local || !domain || email.split('@').length !== 2) return true;
  // Reject concatenated RocketReach teaser domains like "@gmail.com@getlokalapp.com" -> "gmail.com@getlokalapp.com"
  if (FREE_PERSONAL_EMAIL_DOMAINS.has(local) || DOMAIN_LOCAL_PART_RE.test(local)) return true;
  if (/^(?:example|test|email|user|name|yourname|firstname|lastname|first\.last|flast)$/.test(local)) return true;
  return !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email);
}

/** Extracts ALL unmasked emails (work first, then personal) from a user-opened RocketReach drawer/profile. */
export function extractAllUnlockedEmails(text: string): Array<{ email: string; type: 'work' | 'personal' }> {
  const re = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
  const work: Array<{ email: string; type: 'work' | 'personal' }> = [];
  const personal: Array<{ email: string; type: 'work' | 'personal' }> = [];
  const seen = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    // Reject matches immediately preceded by '@' (e.g. "@gmail.com@getlokalapp.com" teaser strings!).
    if (match.index > 0 && text[match.index - 1] === '@') continue;
    const email = match[0].toLowerCase();
    if (isMaskedOrInvalidEmail(email)) continue;
    const domain = email.split('@')[1] ?? '';
    if (!domain || /^(?:rocketreach\.co|google\.com|sentry\.io|example\.com)$/i.test(domain)) continue;
    if (seen.has(email)) continue;
    seen.add(email);
    if (FREE_PERSONAL_EMAIL_DOMAINS.has(domain)) personal.push({ email, type: 'personal' });
    else work.push({ email, type: 'work' });
  }
  return [...work, ...personal];
}
export function extractWorkEmails(text: string): string[] {
  return extractAllUnlockedEmails(text).filter((e) => e.type === 'work').map((e) => e.email);
}

export function detectContactPageAuth(doc: Document): 'OK' | 'NEEDS_LOGIN' | 'NEEDS_VERIFICATION' {
  const path = (doc.location?.pathname || '').toLowerCase();
  const title = (doc.title || '').toLowerCase();
  const body = clean(doc.body?.textContent, 1500).toLowerCase();

  if (
    /\/checkpoint\/|\/challenge|\/captcha|\/sorry\//.test(path) ||
    /security verification|just a moment|verify you are human|unusual activity|unusual traffic|complete the verification/.test(title) ||
    /let['’]s do a quick security check|verify you are human|are you a robot|please verify you're not a robot|unusual traffic from your computer/.test(body)
  ) {
    return 'NEEDS_VERIFICATION';
  }

  if (
    /\/(?:login|uas\/login|authwall|signin|sign-in|signup|join)\b/.test(path) ||
    /^(?:sign in|log in|join linkedin)\b/.test(title)
  ) {
    return 'NEEDS_LOGIN';
  }

  const passwordInput = doc.querySelector<HTMLInputElement>('input[type="password"]');
  if (passwordInput && !doc.querySelector('a[href*="/in/"], a[href*="/company/"], [data-testid*="profile"]')) {
    return 'NEEDS_LOGIN';
  }

  return 'OK';
}

const SKIP_PERSON_NAME =
  /^(?:linkedin member|view .* profile|connect|message|follow|pending|status is|online|reachable|active|visit website|learn more|show all|mutual connections?|see all|\d+(?:st|nd|rd|th))$/i;

const NOISE_SUBTITLE_LINE_RE =
  /^(?:connect|message|follow|pending|current:|past:|view\s+.*profile|online|reachable|active|shared connection|mutual connection|\d+\+?\s*(?:mutual\s+)?connections?|•?\s*\d+(?:st|nd|rd|th)\+?(?:\s+degree(?:\s+connection)?)?|degree connection|works? at|is hiring|open to work|send inmail|inmail|save)$/i;

function cleanPersonName(raw: string): string {
  const trimmed = clean(raw, 140)
    .replace(/\((?:he\/him|she\/her|they\/them|he\/they|she\/they|ze\/hir|any pronouns)[^)]*\)/gi, '')
    .replace(/\s*(?:View\s+.+?\s+profile|is online|is reachable|is hiring|open to work|•\s*\d+(?:st|nd|rd|th)\+?|\d+(?:st|nd|rd|th)\+?\s*degree.*)$/i, '')
    .replace(/[•·|]+.*$/, '')
    .replace(/[\u{1F1E0}-\u{1F1FF}\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u200D\uFE0E\uFE0F]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!trimmed || SKIP_PERSON_NAME.test(trimmed)) return '';
  if (trimmed.length < 3 || trimmed.split(/\s+/).length < 2) return '';
  if (/https?:\/\/|@/i.test(trimmed)) return '';
  if (/\b(?:recruiter|engineer|developer|analyst|manager|followers|employees|connection|connections)\b/i.test(trimmed) && trimmed.split(/\s+/).length > 4) {
    return '';
  }
  return trimmed;
}

function parseFollowers(text: string): number {
  const m = text.match(/(\d+(?:[.,]\d+)?)\s*([kmb])?\s+followers?/i);
  if (!m) return 0;
  const base = parseFloat(m[1].replace(/,/g, ''));
  if (!Number.isFinite(base)) return 0;
  const mult = m[2]?.toLowerCase() === 'b' ? 1e9 : m[2]?.toLowerCase() === 'm' ? 1e6 : m[2]?.toLowerCase() === 'k' ? 1e3 : 1;
  return base * mult;
}

function scoreCompanyMatch(
  label: string,
  slug: string,
  cardText: string,
  wantedFull: string,
  wantedCore: string,
): number {
  const normLabel = normKey(label);
  const normSlug = normKey(slug.replace(/[-_]+/g, ' '));
  const compactLabel = normLabel.replace(/\s+/g, '');
  const compactSlug = normSlug.replace(/\s+/g, '');
  const compactFull = wantedFull.replace(/\s+/g, '');
  const compactCore = wantedCore.replace(/\s+/g, '');

  let score = 0;
  if (normLabel && normLabel === wantedFull) score = 120;
  else if (compactSlug && compactSlug === compactFull) score = 115;
  else if (normLabel && wantedCore && normLabel === wantedCore) score = 105;
  else if (compactSlug && compactCore && compactSlug === compactCore) score = 100;
  else if (compactLabel && compactFull && compactLabel.startsWith(compactFull)) score = 90;
  else if (compactSlug && compactCore && compactSlug.includes(compactCore)) score = 80;
  else if (normLabel && wantedCore && normLabel.split(' ')[0] === wantedCore.split(' ')[0]) score = 70;
  else if (normLabel && wantedCore && normLabel.includes(wantedCore)) score = 58;
  else if (compactLabel && compactCore && compactLabel.includes(compactCore)) score = 50;

  if (score === 0) return 0;
  // Boost slightly when card mentions the exact full name/brand or has real follower presence (tie-breaker).
  const followers = parseFollowers(cardText);
  const followerBoost = followers > 0 ? Math.min(18, Math.log10(followers + 1) * 3.2) : 0;
  const fullInCard = wantedFull && normKey(cardText).includes(wantedFull) ? 6 : 0;
  return score + followerBoost + fullInCard;
}

export function extractLinkedInCompanyCandidates(
  doc: Document,
  company: string,
): { best?: { url: string; label: string }; candidates: CareerCompanyCandidate[] } {
  const wantedFull = normKey(company);
  const wantedCore = normKey(coreBrandName(company));
  if (!wantedFull && !wantedCore) return { candidates: [] };

  const mainRoot = doc.querySelector('main') ?? doc;
  const cards = Array.from(
    mainRoot.querySelectorAll<HTMLElement>(
      'li.reusable-search__result-container, div[data-chameleon-result-urn], [data-view-name*="search-entity"], main ul > li',
    ),
  );

  // Aggregate all anchors referring to the same canonical /company/<slug> so empty logo anchors don't hide the real title!
  const map = new Map<string, { url: string; labels: string[]; cardText: string }>();
  const addFromAnchors = (anchors: HTMLAnchorElement[], cardText: string) => {
    for (const a of anchors) {
      const canonical = canonicalLinkedInUrl(a.getAttribute('href'), 'company');
      if (!canonical) continue;
      const entry = map.get(canonical) ?? { url: canonical, labels: [], cardText: '' };
      const imgAlt = a.querySelector('img')?.getAttribute('alt') || '';
      const aria = a.getAttribute('aria-label') || '';
      const txt = clean(a.textContent, 120);
      for (const piece of [txt, aria, imgAlt]) {
        const cleaned = clean(piece.replace(/\s*(?:logo|page|view\s+company.*)$/i, ''), 120);
        if (cleaned) entry.labels.push(cleaned);
      }
      if (cardText.length > entry.cardText.length) entry.cardText = cardText;
      map.set(canonical, entry);
    }
  };

  if (cards.length > 0) {
    for (const card of cards) {
      const anchors = Array.from(card.querySelectorAll<HTMLAnchorElement>('a[href*="/company/"]'));
      if (!anchors.length) continue;
      const cardText = clean(card.textContent, 500);
      addFromAnchors(anchors, cardText);
    }
  }
  if (map.size === 0) {
    addFromAnchors(Array.from(mainRoot.querySelectorAll<HTMLAnchorElement>('a[href*="/company/"]')), clean(mainRoot.textContent, 1200));
  }

  const ranked: Array<{ url: string; label: string; subtitle: string; score: number }> = [];
  for (const entry of map.values()) {
    const slug = decodeURIComponent(entry.url.split('/').pop() || '');
    const bestLabel = entry.labels.sort((a, b) => a.length - b.length)[0] || slug;
    let maxScore = scoreCompanyMatch(bestLabel, slug, entry.cardText, wantedFull, wantedCore);
    for (const lbl of entry.labels) {
      const s = scoreCompanyMatch(lbl, slug, entry.cardText, wantedFull, wantedCore);
      if (s > maxScore) maxScore = s;
    }
    const subtitle = clean(entry.cardText.replace(bestLabel, '').replace(/^[•·|\s-]+/, ''), 180);
    ranked.push({ url: entry.url, label: bestLabel, subtitle, score: maxScore });
  }
  ranked.sort((a, b) => b.score - a.score);
  const top = ranked[0] && ranked[0].score >= 50 ? { url: ranked[0].url, label: ranked[0].label } : undefined;
  return {
    best: top,
    candidates: ranked.slice(0, 8).map(({ url, label, subtitle }) => ({ url, label, subtitle })),
  };
}

export function extractLinkedInCompanyCandidate(
  doc: Document,
  company: string,
): { url: string; label: string } | undefined {
  return extractLinkedInCompanyCandidates(doc, company).best;
}

export function extractLinkedInCompanyUrl(doc: Document, company: string): string | undefined {
  return extractLinkedInCompanyCandidate(doc, company)?.url;
}

export function extractLinkedInPeople(doc: Document): RawScannedContact[] {
  const mainRoot = doc.querySelector('main') ?? doc;
  const cards = Array.from(
    mainRoot.querySelectorAll<HTMLElement>(
      'li.org-people-profiles-module__profile-item, .org-people-profile-card, .org-people-profile-card__profile-info, li.reusable-search__result-container, div[data-view-name="search-entity-result-universal-template"], div[data-chameleon-result-urn], [data-view-name*="search-entity"], main ul > li',
    ),
  );
  const seen = new Set<string>();
  const people: RawScannedContact[] = [];

  for (const card of cards) {
    const profileAnchors = Array.from(card.querySelectorAll<HTMLAnchorElement>('a[href*="/in/"]'));
    if (!profileAnchors.length) continue;

    // LinkedIn puts the EMPTY photo-avatar <a> FIRST and the actual name <a> SECOND.
    // Scan every /in/ anchor inside the card until we find a valid human name!
    let linkedinUrl: string | undefined;
    let name = '';
    for (const anchor of profileAnchors) {
      const url = canonicalLinkedInUrl(anchor.getAttribute('href'), 'in');
      if (!url) continue;
      const hiddenName = anchor.querySelector('span[aria-hidden="true"]')?.textContent;
      const titleNode = anchor.querySelector('.artdeco-entity-lockup__title, .org-people-profile-card__profile-title')?.textContent;
      const aria = anchor.getAttribute('aria-label');
      const imgAlt = anchor.querySelector('img')?.getAttribute('alt');
      const candidate = [hiddenName, titleNode, anchor.textContent, aria, imgAlt]
        .map((v) => cleanPersonName(v || ''))
        .find(Boolean);
      if (candidate) {
        linkedinUrl = url;
        name = candidate;
        break;
      }
    }
    if (!linkedinUrl || !name || seen.has(linkedinUrl)) continue;

    const subtitleEl = card.querySelector(
      '.entity-result__primary-subtitle, .artdeco-entity-lockup__subtitle, .org-people-profile-card__profile-title, .lt-line-clamp--multi-line, .t-14.t-black.t-normal, [class*="primary-subtitle"]',
    );
    let title = clean(subtitleEl?.textContent, 180);
    // Avoid picking up the person's own name when LinkedIn puts the name inside .org-people-profile-card__profile-title.
    if (title && normKey(title) === normKey(name)) {
      const altSub = card.querySelector('.lt-line-clamp--multi-line, .artdeco-entity-lockup__subtitle, .entity-result__primary-subtitle');
      title = clean(altSub?.textContent, 180);
      if (normKey(title) === normKey(name)) title = '';
    }
    if (!title) {
      const lines = (card.textContent || '')
        .split(/\r?\n/)
        .map((l) => clean(l, 180))
        .filter(
          (l) =>
            l &&
            l.length >= 3 &&
            normKey(l) !== normKey(name) &&
            normKey(cleanPersonName(l)) !== normKey(name) &&
            !NOISE_SUBTITLE_LINE_RE.test(l) &&
            !/^[^\s]+\s+(?:is a|and\s+\d+)\s+/i.test(l) &&
            !l.includes('mutual connection'),
        );
      title = lines[0] ?? '';
    }
    if (!title) continue;

    const cardText = clean(card.textContent, 1200);
    // Grab any public work email the recruiter/founder put right inside their card headline/bio!
    const inlineEmails = extractWorkEmails(cardText);
    const workEmail = inlineEmails[0];

    // Also try reading the employer clue from LinkedIn's secondary "Current: X at Company" summary if present.
    const summaryText = clean(card.querySelector('.entity-result__summary, .entity-result__summary--2-lines')?.textContent, 240);
    const currentMatch = (title + ' | ' + summaryText).match(/\bat\s+([^|•·\n]{2,60})/i);
    const inferredCompany = currentMatch ? clean(currentMatch[1], 80) : undefined;

    seen.add(linkedinUrl);
    people.push({ name, title, company: inferredCompany, linkedinUrl, workEmail, source: 'LinkedIn tab' });
    if (people.length >= 50) break;
  }

  return people;
}

export function extractRocketReachPeople(doc: Document, company: string): RawScannedContact[] {
  const mainRoot = doc.querySelector('main') ?? doc;
  const cards = Array.from(
    mainRoot.querySelectorAll<HTMLElement>(
      '[data-testid*="profile"], .rr-card, .person-card, .search-result-item, article, main ul > li, main table tbody tr',
    ),
  );
  const seen = new Set<string>();
  const wantedFull = normKey(company);
  const wantedCore = normKey(coreBrandName(company));
  const people: RawScannedContact[] = [];

  for (const card of cards) {
    const text = (card.textContent || '').trim();
    if (text.length < 10 || text.length > 3000) continue;

    const nameCandidates = Array.from(
      card.querySelectorAll<HTMLElement>(
        'h2, h3, h4, .name, [data-testid*="name"], a[href*="/person/"], a[href*="_b"]',
      ),
    );
    const name = nameCandidates.map((el) => cleanPersonName(el.textContent || '')).find(Boolean) || '';
    if (!name) continue;

    const titleEl = card.querySelector<HTMLElement>(
      '.title, .job-title, [data-testid*="title"], .headline, .role',
    );
    let title = clean(titleEl?.textContent, 160);
    if (!title) {
      const lines = text
        .split(/\r?\n/)
        .map((l) => clean(l, 160))
        .filter((l) => l && l.toLowerCase() !== name.toLowerCase() && !/@/.test(l) && !/^(?:get contact info|view profile|show more|add to list)$/i.test(l));
      title = lines[0] ?? '';
    }
    if (!title) continue;

    const companyEl = card.querySelector<HTMLElement>(
      '.company, .employer, [data-testid*="company"], a[href*="/company/"]',
    );
    const cardCompany = clean(companyEl?.textContent, 120);
    const cardCompanyNorm = normKey(cardCompany);
    if (
      cardCompanyNorm &&
      wantedCore &&
      !cardCompanyNorm.includes(wantedCore) &&
      !wantedFull.includes(cardCompanyNorm) &&
      !wantedCore.includes(cardCompanyNorm)
    ) {
      continue;
    }

    const liAnchor = card.querySelector<HTMLAnchorElement>('a[href*="/in/"]');
    const linkedinUrl = canonicalLinkedInUrl(liAnchor?.getAttribute('href'), 'in');
    const emails = extractWorkEmails(text);
    const workEmail = emails[0];

    const key = linkedinUrl || `${normKey(name)}|${normKey(title)}`;
    if (seen.has(key)) continue;
    seen.add(key);

    people.push({
      name,
      title,
      company: cardCompany || company,
      linkedinUrl,
      workEmail,
      source: 'RocketReach tab',
    });
    if (people.length >= 30) break;
  }

  return people;
}

const SOCIAL_OR_PLATFORM_HOST_RE =
  /(?:^|\.)(?:linkedin\.com|lnkd\.in|licdn\.com|twitter\.com|x\.com|facebook\.com|instagram\.com|youtube\.com|youtu\.be|tiktok\.com|threads\.net|medium\.com|play\.google\.com|apps\.apple\.com|itunes\.apple\.com|github\.com|crunchbase\.com|glassdoor\.com|wikipedia\.org|bit\.ly|tinyurl\.com|linktr\.ee)$/i;

/** Extracts the company's official website URL from a LinkedIn company page or /about/ tab. */
export function extractLinkedInCompanyWebsite(doc: Document): string | undefined {
  const isOfficialSite = (raw: string | null | undefined): string | undefined => {
    if (!raw) return undefined;
    try {
      const url = new URL(raw.trim());
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
      const host = url.hostname.toLowerCase().replace(/^www\./, '');
      if (!host.includes('.') || SOCIAL_OR_PLATFORM_HOST_RE.test(host)) return undefined;
      return `https://${host}`;
    } catch {
      return undefined;
    }
  };

  // 1. LinkedIn /about/ definition list: <dt>Website</dt><dd><a href="https://...">
  const dts = Array.from(doc.querySelectorAll('dt'));
  for (const dt of dts) {
    if (/^\s*website\s*$/i.test(dt.textContent || '')) {
      const dd = dt.nextElementSibling;
      const a = dd?.querySelector<HTMLAnchorElement>('a[href]');
      const hit = isOfficialSite(a?.getAttribute('href')) || isOfficialSite(dd?.textContent?.trim());
      if (hit) return hit;
    }
  }

  // 2. Company top card "Visit website" button / tracking link
  const websiteAnchors = Array.from(
    doc.querySelectorAll<HTMLAnchorElement>(
      'a[data-tracking-control-name*="website"], a[aria-label*="website" i], a.org-top-card-primary-actions__action[href^="http"], a[href^="http"]',
    ),
  );
  for (const a of websiteAnchors) {
    const label = clean(`${a.textContent || ''} ${a.getAttribute('aria-label') || ''}`, 80).toLowerCase();
    if (
      a.getAttribute('data-tracking-control-name')?.includes('website') ||
      label.includes('visit website') ||
      label.includes('website')
    ) {
      const hit = isOfficialSite(a.getAttribute('href'));
      if (hit) return hit;
    }
  }
  return undefined;
}

export function detectLinkedInSearchLimit(doc: Document): boolean {
  const body = clean(doc.body?.textContent, 2500).toLowerCase();
  return /commercial use limit|reached the monthly limit|monthly limit for profile searches|monthly limit on search|free searches remaining/.test(body);
}

/** Extracts visible RocketReach person-profile URLs from a natural Google search (e.g. "Lokal App CEO rocketreach"). */
export function extractGoogleRocketReachUrls(
  doc: Document,
  company: string,
  personName?: string,
  companyDomain?: string,
): string[] {
  const core = normKey(coreBrandName(company)).replace(/\s+/g, '');
  const fullTokens = normKey(company).split(' ').filter((t) => t.length >= 3);
  const cleanDomain = (companyDomain || '').toLowerCase().replace(/^https?:\/\//i, '').replace(/^www\./, '').split('/')[0];
  const domainStem = cleanDomain ? cleanDomain.split('.')[0] : '';
  const wantedTld = cleanDomain.includes('.') ? cleanDomain.slice(cleanDomain.lastIndexOf('.')) : '';
  const personTokens = normKey(personName || '')
    .split(' ')
    .filter((t) => t.length >= 3);
  const scored = new Map<string, number>();

  for (const a of Array.from(doc.querySelectorAll<HTMLAnchorElement>('a[href]'))) {
    let raw = a.getAttribute('href') || '';
    if (raw.startsWith('/url?')) {
      try {
        raw = new URL(raw, 'https://www.google.com').searchParams.get('q') || '';
      } catch {
        continue;
      }
    }
    try {
      const u = new URL(raw);
      if (u.protocol !== 'https:' || !/(^|\.)rocketreach\.co$/i.test(u.hostname)) continue;
      const p = u.pathname;
      if (/^\/(?:login|signup|pricing|person|company|about|contact|terms|privacy)\/?$/i.test(p)) continue;
      // Match BOTH `-email_7660414` (live Google results) AND `-email_b123456` / `_b123456`!
      const isProfile = /-email_b?\d+\/?$|_b?\d{4,}\/?$/i.test(p);
      const isFormat = /-email-format/i.test(p);
      if (!isProfile && !isFormat) continue;
      const cleanUrl = `https://rocketreach.co${p.replace(/\/+$/, '')}`;
      // Read the surrounding Google result snippet when available to avoid wrong-country lookalikes (e.g. .fr vs .com).
      const cardEl = a.closest('div.g, div[data-hveid], div.MjjYud') ?? a.parentElement?.parentElement;
      const snippet = clean(cardEl?.textContent || a.textContent || '', 450);
      const context = normKey(`${p.replace(/[-_/]+/g, ' ')} ${a.textContent || ''} ${snippet}`);
      const compactCtx = context.replace(/\s+/g, '');

      let score = isProfile ? 45 : 15;
      if (core && compactCtx.includes(core)) score += 30;
      if (domainStem && domainStem.length >= 4 && compactCtx.includes(domainStem)) score += 35;
      for (const tok of fullTokens) {
        if (context.includes(tok)) score += 8;
      }
      for (const tok of personTokens) {
        if (context.includes(tok)) score += 28;
      }
      if (isProfile && personTokens.length && personTokens.every((tok) => context.includes(tok))) score += 22;
      // Penalize mismatched country domain in snippet when user gave a known company domain (e.g. @lokal-app.fr vs getlokalapp.com).
      if (wantedTld && /@[a-z0-9.-]+\.[a-z]{2,}/i.test(snippet)) {
        const lowerSnip = snippet.toLowerCase();
        if (cleanDomain && lowerSnip.includes(cleanDomain)) score += 40;
        else if (/\.(?:fr|de|es|ru|cn|jp|br|it|pl)\b/i.test(lowerSnip) && !/\.(?:fr|de|es|ru|cn|jp|br|it|pl)$/i.test(wantedTld)) score -= 35;
      }
      if ((scored.get(cleanUrl) ?? -1) < score) scored.set(cleanUrl, score);
    } catch {
      continue;
    }
  }
  return [...scored.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([url]) => url);
}

const RR_UNSAFE_BTN_RE =
  /unlimited|upgrade|subscribe|pricing|buy|trial|sign in|log in|login|register|unlock all|autopilot|claude|chatgpt|connect with|save this search|rate this info|bulk export|\bget contacts\b/i;

function isRocketReachDrawerOpen(doc: Document): boolean {
  const path = (doc.location?.pathname || '').toLowerCase();
  if (!path.startsWith('/person')) return false;
  const buttons = Array.from(doc.querySelectorAll<HTMLElement>('button, a[role="button"]'));
  const hasDrawerSection = /\b(?:job history|overview|signals|more info)\b/i.test((doc.body?.textContent || '').slice(0, 12000));
  if (!hasDrawerSection) return false;
  // On RocketReach /person, when drawer is open we see Overview/Signals/Activity/More Info + Job History.
  return buttons.some((b) => {
    const lbl = clean(`${b.textContent || ''} ${b.getAttribute('aria-label') || ''}`, 80).toLowerCase();
    return lbl === 'get contact info' || lbl === 'rate this info' || lbl === 'view more';
  });
}

function findRocketReachDrawerRoot(doc: Document): HTMLElement | null {
  const candidates = Array.from(
    doc.querySelectorAll<HTMLElement>(
      '[role="dialog"], aside, [class*="drawer"], [class*="detail"], [class*="sidebar"], [class*="panel"], section, div',
    ),
  );
  let best: HTMLElement | null = null;
  let bestLen = Infinity;
  for (const el of candidates) {
    const txt = (el.textContent || '').trim();
    if (txt.length < 40 || txt.length > 12000) continue;
    const hasDrawerTabs = /overview/i.test(txt) && (/job history/i.test(txt) || /signals/i.test(txt) || /more info/i.test(txt));
    const hasRevealOrRevealed =
      /rate this info/i.test(txt) ||
      /get contact info/i.test(txt) ||
      (/education/i.test(txt) && extractAllUnlockedEmails(txt).length > 0);
    if (hasDrawerTabs && hasRevealOrRevealed) {
      if (txt.length < bestLen) {
        best = el;
        bestLen = txt.length;
      }
    }
  }
  return best;
}

function hasPublicRevealCta(doc: Document): boolean {
  const controls = Array.from(doc.querySelectorAll<HTMLElement>('button, a[role="button"], a[href*="/person"]'));
  return controls.some((el) => {
    const label = clean(`${el.textContent || ''} ${el.getAttribute('aria-label') || ''}`, 100).toLowerCase();
    if (!label || RR_UNSAFE_BTN_RE.test(label)) return false;
    return /^(?:view|show|get|reveal)\s+(?:[a-z0-9'’.-]+\s+){0,3}(?:work\s+)?(?:email(?:\s*(?:&|and)\s*phone(?:\s+number)?)?|contact\s+info)$/.test(label);
  });
}

/** Extracts visible unmasked emails (work + personal) STRICTLY from an open RocketReach drawer / revealed contact row — NEVER from headers/nav/user account! */
export function extractRocketReachProfileDetails(
  doc: Document,
  excludeEmails?: string[],
): {
  email?: string;
  allEmails: Array<{ email: string; type: 'work' | 'personal' }>;
  name?: string;
  title?: string;
  company?: string;
  linkedinUrl?: string;
  emailFormat?: string;
  limitReached: boolean;
  drawerOpen: boolean;
  onSearchTable: boolean;
} {
  const excluded = new Set((excludeEmails ?? []).map((e) => e.trim().toLowerCase()).filter(Boolean));
  const path = (doc.location?.pathname || '').toLowerCase();
  const onSearchTable = path.startsWith('/person');
  const drawerRoot = onSearchTable ? findRocketReachDrawerRoot(doc) : null;
  const drawerOpen = onSearchTable && (Boolean(drawerRoot) || isRocketReachDrawerOpen(doc));

  const bodyText = (doc.body?.textContent || '').replace(/\s+/g, ' ');
  const limitReached = /out of lookups|monthly lookup limit|upgrade your plan|no more free lookups|subscribe to view/i.test(bodyText);

  const collected = new Map<string, { email: string; type: 'work' | 'personal' }>();
  const addList = (list: Array<{ email: string; type: 'work' | 'personal' }>) => {
    for (const item of list) {
      if (excluded.has(item.email.toLowerCase())) continue;
      if (!collected.has(item.email)) collected.set(item.email, item);
    }
  };

  if (onSearchTable) {
    // 1. STRICT: Extract from revealed "Rate this info" rows (Screenshot 6 exact signature — never scrapes user header/account!).
    for (const el of Array.from(doc.querySelectorAll<HTMLElement>('div, li, tr, section'))) {
      const txt = (el.textContent || '').trim();
      if (txt.length < 8 || txt.length > 220) continue;
      if (!/rate this info/i.test(txt)) continue;
      addList(extractAllUnlockedEmails(txt));
    }
    // 2. If drawer root IS open (and NOT just blurred preview), extract from drawerRoot only — NEVER fall back to `doc` or `main`!
    if (drawerRoot) {
      for (const a of Array.from(drawerRoot.querySelectorAll<HTMLAnchorElement>('a[href^="mailto:"]'))) {
        const addr = (a.getAttribute('href') || '').replace(/^mailto:/i, '').split('?')[0];
        addList(extractAllUnlockedEmails(addr));
      }
      for (const el of Array.from(
        drawerRoot.querySelectorAll<HTMLElement>('[data-testid*="email"], [class*="email"], [class*="contact"], li, td, div > span'),
      )) {
        if (el.closest('header, nav')) continue;
        const txt = (el.textContent || '').trim();
        if (txt.length > 4 && txt.length < 180 && txt.includes('@')) {
          addList(extractAllUnlockedEmails(txt));
        }
      }
    }
  } else {
    // Public profile page (`/<name>-email_<id>`, Screenshot 3):
    // Always skip body scraping when the "View X's Email & Phone Number" button is present so we click through into /person!
    if (!hasPublicRevealCta(doc)) {
      const mainScope = doc.querySelector('main') ?? doc;
      for (const a of Array.from(mainScope.querySelectorAll<HTMLAnchorElement>('a[href^="mailto:"]'))) {
        if (a.closest('header, nav, footer')) continue;
        const addr = (a.getAttribute('href') || '').replace(/^mailto:/i, '').split('?')[0];
        addList(extractAllUnlockedEmails(addr));
      }
    }
  }

  const allEmails = [
    ...Array.from(collected.values()).filter((e) => e.type === 'work'),
    ...Array.from(collected.values()).filter((e) => e.type === 'personal'),
  ];

  // Extract person name, title & employer company from public profile page OR drawer header
  let name: string | undefined;
  let title: string | undefined;
  let employer: string | undefined;
  const heading = (drawerRoot ?? doc).querySelector<HTMLElement>('h1, h2, [data-testid*="name"]');
  if (heading) {
    const rawH = clean(heading.textContent, 140)
      .replace(/\s+Email\s*(?:&|and)\s*Phone\s*Number.*$/i, '')
      .replace(/\s+Email(?:\s+Address)?.*$/i, '')
      .trim();
    const cleaned = cleanPersonName(rawH);
    if (cleaned) name = cleaned;
  }
  if (!name && !onSearchTable) {
    const tMatch = (doc.title || '').match(/^([A-Z][a-z]+(?:\s+[A-Z][a-z'-]+){1,3})\s+Email/i);
    if (tMatch?.[1]) name = cleanPersonName(tMatch[1]) || undefined;
  }
  const subtitleLines = ((drawerRoot ?? doc.querySelector('main') ?? doc.body)?.textContent || '')
    .split(/\r?\n/)
    .map((l) => clean(l, 160))
    .filter(Boolean);
  for (const line of subtitleLines.slice(0, 18)) {
    if (name && normKey(line) === normKey(name)) continue;
    if (/[a-z0-9._%+-]*@[a-z0-9.-]+\.[a-z]{2,}|phone|education|skills|overview|signals|activity|more info|get contact info|view .+ email/i.test(line)) continue;
    if (/\s+@\s+|\bat\b/i.test(line) && line.length < 110) {
      const parts = line.split(/\s+@\s+|\s+at\s+/i);
      title = parts[0].trim();
      employer = clean(parts.slice(1).join(' ').replace(/\s*\([^)]*\)\s*$/, ''), 100) || undefined;
      break;
    }
  }

  const formatMatch = bodyText.match(
    /(?:most common|email format|typical format)[^.@]{0,80}\b((?:first(?:\.|_|-)?last|flast|f\.last|firstl|first|last)@[a-z0-9.-]+\.[a-z]{2,})/i,
  );
  const liAnchor = (drawerRoot ?? doc).querySelector<HTMLAnchorElement>('main a[href*="/in/"], a[href*="linkedin.com/in/"]');

  return {
    email: allEmails[0]?.email,
    allEmails,
    name,
    title,
    company: employer,
    linkedinUrl: canonicalLinkedInUrl(liAnchor?.getAttribute('href'), 'in'),
    emailFormat: formatMatch?.[1]?.toLowerCase(),
    limitReached,
    drawerOpen,
    onSearchTable,
  };
}

/** Quick client-side employer sanity check before revealing credits inside the RocketReach drawer. */
export function isLikelyTargetCompany(
  candidateCompany: string | undefined,
  targetCompany: string,
  companyDomain?: string,
): boolean {
  if (!candidateCompany || !candidateCompany.trim()) return true; // Let AI decide when company text isn't parsed yet
  const candNorm = normKey(candidateCompany);
  const targetFull = normKey(targetCompany);
  const targetCore = normKey(coreBrandName(targetCompany));
  const candCompact = candNorm.replace(/\s+/g, '');
  const coreCompact = targetCore.replace(/\s+/g, '');
  if (!candNorm) return true;
  if (targetFull && (candNorm.includes(targetFull) || targetFull.includes(candNorm))) return true;
  if (coreCompact && coreCompact.length >= 3 && (candCompact.includes(coreCompact) || coreCompact.includes(candCompact))) return true;
  if (companyDomain) {
    const stem = companyDomain.toLowerCase().replace(/^https?:\/\//i, '').replace(/^www\./, '').split('.')[0];
    if (stem && stem.length >= 4 && (candCompact.includes(stem) || stem.includes(candCompact))) return true;
  }
  return false;
}

/**
 * Advances one safe, explicit user-triggered click inside RocketReach:
 * - Public profile (`/<name>-email_<id>`): clicks `"View <First>'s Email & Phone Number"` / `"View Email"`.
 * - Search table (`/person?...`), drawer closed: clicks the row's **Work Email** cell (`@domain.com`) to open the drawer (or fallback: row name / row `Get Contact Info`).
 * - Search table (`/person?...`), drawer open: clicks the blue **`Get Contact Info`** button inside the drawer.
 * Never clicks Upgrade, Subscribe, Get Unlimited Access, Buy, Login, Autopilot, or AI connect buttons!
 */
export function advanceRocketReachFlow(
  doc: Document,
  personName?: string,
  preferRowFallback = false,
): 'clicked-profile-cta' | 'clicked-work-email-cell' | 'clicked-get-contact-info' | 'none' {
  const path = (doc.location?.pathname || '').toLowerCase();
  const isSafeLabel = (label: string) => label.length > 0 && !RR_UNSAFE_BTN_RE.test(label);

  // Case 1: Logged-in RocketReach `/person?...` table + detail drawer
  if (path.startsWith('/person')) {
    const drawerRoot = findRocketReachDrawerRoot(doc);
    // 1a. If drawer is open, click the blue "Get Contact Info" button INSIDE the drawer!
    if (drawerRoot) {
      const drawerBtns = Array.from(drawerRoot.querySelectorAll<HTMLElement>('button, a[role="button"]'));
      for (const btn of drawerBtns) {
        const label = clean(`${btn.textContent || ''} ${btn.getAttribute('aria-label') || ''}`, 80).toLowerCase();
        if (!isSafeLabel(label)) continue;
        if (/^(?:get|view|show)\s+contact\s+info$/.test(label)) {
          btn.click();
          return 'clicked-get-contact-info';
        }
      }
      return 'none';
    }

    // 1b. If drawer tabs exist without matching drawerRoot, click the last visible "Get Contact Info" button (portal drawer renders last!).
    if (isRocketReachDrawerOpen(doc)) {
      const matchingBtns = Array.from(doc.querySelectorAll<HTMLElement>('button, a[role="button"]')).filter((btn) => {
        const label = clean(`${btn.textContent || ''} ${btn.getAttribute('aria-label') || ''}`, 80).toLowerCase();
        return isSafeLabel(label) && /^(?:get|view|show)\s+contact\s+info$/.test(label);
      });
      if (matchingBtns.length) {
        matchingBtns[matchingBtns.length - 1].click();
        return 'clicked-get-contact-info';
      }
    }

    // 1c. Drawer is NOT open yet: find the matching row (works for `@domain.com`, `—`, AND already-looked-up rows without `Get Contact Info`!)
    const wantedTokens = normKey(personName || '').split(' ').filter((t) => t.length >= 2);
    const headerCells = Array.from(doc.querySelectorAll<HTMLElement>('table thead th, [role="columnheader"]'));
    const workEmailColIdx = headerCells.findIndex((th) => /work\s+email/i.test(th.textContent || ''));

    const allRows = Array.from(doc.querySelectorAll<HTMLElement>('table tbody tr, [role="row"]')).filter((row) => {
      if (row.closest('thead')) return false;
      const cells = row.querySelectorAll('td, [role="cell"]');
      return cells.length >= 3;
    });
    const fallbackRows = allRows.length
      ? allRows
      : Array.from(doc.querySelectorAll<HTMLElement>('[class*="row"]')).filter((row) => {
          const txt = row.textContent || '';
          return !row.closest('header, nav') && txt.trim().length > 10 && txt.trim().length < 500;
        });

    const pickRow =
      fallbackRows.find((row) => {
        const txt = normKey(row.textContent || '');
        return wantedTokens.length > 0 && wantedTokens.every((t) => txt.includes(t));
      }) ??
      fallbackRows.find((row) => /get contact info/i.test(row.textContent || '') || /@[a-z0-9.-]+\.[a-z]{2,}/i.test(row.textContent || '')) ??
      (fallbackRows.length === 1 ? fallbackRows[0] : undefined);

    if (pickRow) {
      const cells = Array.from(pickRow.querySelectorAll<HTMLElement>('td, [role="cell"]'));
      if (!preferRowFallback) {
        // Priority A: Exact "Work Email" column cell (handles `@getlokalapp.com` AND `—` em-dash!).
        if (workEmailColIdx >= 0 && cells[workEmailColIdx]) {
          const cell = cells[workEmailColIdx];
          const inner = cell.querySelector<HTMLElement>('button, a, span, div') ?? cell;
          inner.click();
          if (inner !== cell) cell.click();
          return 'clicked-work-email-cell';
        }
        // Priority B: Any cell containing `@domain.com`
        const emailCells = Array.from(pickRow.querySelectorAll<HTMLElement>('td, [role="cell"], a, button, span, div'));
        for (const el of emailCells) {
          if (el.children.length > 2) continue;
          const txt = (el.textContent || '').replace(/\s+/g, '');
          if (/^@[a-z0-9.-]+\.[a-z]{2,}$/i.test(txt)) {
            el.click();
            return 'clicked-work-email-cell';
          }
        }
        // Priority C: Last column cell containing em-dash `—` / en-dash `–` / `-` (like Nitesh Kumar's Work Email cell!)
        const lastCell = cells[cells.length - 1];
        if (lastCell && /^[—–-]+$/.test((lastCell.textContent || '').trim())) {
          const inner = lastCell.querySelector<HTMLElement>('button, a, span, div') ?? lastCell;
          inner.click();
          if (inner !== lastCell) lastCell.click();
          return 'clicked-work-email-cell';
        }
      }
      // NEVER click row "Get Contact Info" (that adds unverified people to RocketReach "My Contacts"!).
      // Fallback 1: click the person's name cell inside the row (opens the right-hand detail drawer cleanly!)
      if (personName) {
        const nameEl = Array.from(pickRow.querySelectorAll<HTMLElement>('a, button, span, td')).find((el) =>
          normKey(el.textContent || '') === normKey(personName),
        );
        if (nameEl) {
          nameEl.click();
          return 'clicked-work-email-cell';
        }
      }
      // Fallback 2: click the last cell in the row (Work Email column)
      if (cells.length >= 3) {
        cells[cells.length - 1].click();
        return 'clicked-work-email-cell';
      }
    }
    return 'none';
  }

  // Case 2: Public RocketReach profile (`https://rocketreach.co/jani-pasha-email_7660414`)
  const controls = Array.from(doc.querySelectorAll<HTMLElement>('button, a[role="button"], a[href*="/person"]'));
  for (const el of controls) {
    const label = clean(`${el.textContent || ''} ${el.getAttribute('aria-label') || ''}`, 100).toLowerCase();
    if (!isSafeLabel(label)) continue;
    if (
      /^(?:view|show|get|reveal)\s+(?:[a-z0-9'’.-]+\s+){0,3}(?:work\s+)?(?:email(?:\s*(?:&|and)\s*phone(?:\s+number)?)?|contact\s+info)$/.test(label)
    ) {
      el.click();
      return 'clicked-profile-cta';
    }
  }
  return 'none';
}

/** Backwards-compatible wrapper used by linkedin-inject & unit tests. */
export function clickRocketReachRevealButton(doc: Document): boolean {
  return advanceRocketReachFlow(doc) !== 'none';
}

/** Extracts matching LinkedIn `/in/` profiles from a natural Google keyword search (e.g. "Lokal App CEO linkedin"). */
export function extractGoogleLinkedInProfiles(
  doc: Document,
  company: string,
  roleQuery?: string,
  companyDomain?: string,
): RawScannedContact[] {
  const core = normKey(coreBrandName(company)).replace(/\s+/g, '');
  const domainStem = (companyDomain || '').toLowerCase().replace(/^https?:\/\//i, '').replace(/^www\./, '').split('.')[0];
  const roleTokens = normKey(roleQuery || '')
    .split(' ')
    .filter((t) => t.length >= 2 && !/^(?:or|and|the|for)$/.test(t));

  const ranked = new Map<string, { item: RawScannedContact; score: number }>();

  for (const a of Array.from(doc.querySelectorAll<HTMLAnchorElement>('a[href]'))) {
    let raw = a.getAttribute('href') || '';
    if (raw.startsWith('/url?')) {
      try {
        raw = new URL(raw, 'https://www.google.com').searchParams.get('q') || '';
      } catch {
        continue;
      }
    }
    const liUrl = canonicalLinkedInUrl(raw, 'in');
    if (!liUrl) continue;

    // Parse Google heading like: "Jani Pasha - Co-Founder and CEO - Lokal | LinkedIn"
    const headingEl = a.querySelector('h3') ?? a;
    const rawHeading = clean(headingEl.textContent || '', 180)
      .replace(/\s*\|\s*LinkedIn.*$/i, '')
      .replace(/\s*-\s*LinkedIn.*$/i, '')
      .trim();
    const parts = rawHeading.split(/\s+[-–—]\s+/);
    const name = cleanPersonName(parts[0] || '');
    if (!name) continue;

    const cardEl = a.closest('div.g, div[data-hveid], div.MjjYud') ?? a.parentElement?.parentElement;
    const snippet = clean(cardEl?.textContent || '', 450);
    const context = normKey(`${rawHeading} ${snippet}`);
    const compactCtx = context.replace(/\s+/g, '');

    let score = 30;
    if (core && compactCtx.includes(core)) score += 35;
    if (domainStem && domainStem.length >= 4 && compactCtx.includes(domainStem)) score += 20;
    for (const tok of roleTokens) {
      if (context.includes(tok)) score += 18;
    }
    if (roleTokens.includes('ceo') && /\b(?:ceo|founder|co[\s-]?founder|chief executive)\b/i.test(context)) score += 25;
    if (roleTokens.includes('cto') && /\b(?:cto|chief technology|vp engineering|head of engineering)\b/i.test(context)) score += 25;
    if (roleTokens.includes('hr') && /\b(?:hr|recruiter|talent acquisition|head of people|human resources)\b/i.test(context)) score += 25;
    if (roleTokens.includes('hiring') && /\b(?:hiring manager|engineering manager|product manager|analytics manager|head of|director)\b/i.test(context)) score += 22;

    const title = clean(parts[1] || '', 140) || clean(roleQuery || 'Team Member', 100);
    const employer = clean(parts[2] || '', 100) || undefined;

    const prev = ranked.get(liUrl);
    if (!prev || score > prev.score) {
      ranked.set(liUrl, {
        item: { name, title, company: employer, linkedinUrl: liUrl, source: 'LinkedIn tab' },
        score,
      });
    }
  }

  return [...ranked.values()]
    .filter((entry) => entry.score >= 55)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map((entry) => entry.item);
}

/** Runs inside an already-loaded Chrome tab via linkedin-inject.js. Never modifies the page or bypasses checks. */
export function scanCareerContactsPage(
  doc: Document,
  mode: 'company' | 'company-about' | 'linkedin-people' | 'rocketreach' | 'google-rocketreach' | 'google-linkedin' | 'rocketreach-profile',
  company: string,
  personName?: string,
  companyDomain?: string,
  excludeEmails?: string[],
): ContactPageScanOutput {
  const authState = detectContactPageAuth(doc);
  if (authState !== 'OK') return { authState, people: [] };
  if (mode === 'google-linkedin') {
    const profiles = extractGoogleLinkedInProfiles(doc, company, personName, companyDomain);
    return {
      authState: 'OK',
      googleLinkedInProfiles: profiles,
      people: profiles,
    };
  }
  if (mode === 'google-rocketreach') {
    return {
      authState: 'OK',
      rocketReachLinks: extractGoogleRocketReachUrls(doc, company, personName, companyDomain),
      people: [],
    };
  }
  if (mode === 'rocketreach-profile') {
    const details = extractRocketReachProfileDetails(doc, excludeEmails);
    return {
      authState: 'OK',
      limitReached: details.limitReached,
      profileEmail: details.email,
      profileEmails: details.allEmails,
      profileName: details.name,
      profileTitle: details.title,
      profileCompany: details.company,
      profileLinkedin: details.linkedinUrl,
      emailFormat: details.emailFormat,
      people: [],
    };
  }
  const limitReached = mode !== 'rocketreach' && detectLinkedInSearchLimit(doc);
  if (mode === 'company') {
    const res = extractLinkedInCompanyCandidates(doc, company);
    return {
      authState: 'OK',
      limitReached,
      companyLinkedin: res.best?.url,
      companyLabel: res.best?.label,
      companyCandidates: res.candidates,
      people: [],
    };
  }
  if (mode === 'company-about') {
    return {
      authState: 'OK',
      limitReached,
      companyWebsite: extractLinkedInCompanyWebsite(doc),
      people: [],
    };
  }
  if (mode === 'linkedin-people') {
    return { authState: 'OK', limitReached, people: extractLinkedInPeople(doc) };
  }
  return { authState: 'OK', people: extractRocketReachPeople(doc, company) };
}
