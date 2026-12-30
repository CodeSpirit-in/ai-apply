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

export function extractWorkEmails(text: string): string[] {
  const found = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of found) {
    const email = raw.toLowerCase();
    const domain = email.split('@')[1] ?? '';
    if (!domain || FREE_PERSONAL_EMAIL_DOMAINS.has(domain)) continue;
    if (seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

export function detectContactPageAuth(doc: Document): 'OK' | 'NEEDS_LOGIN' | 'NEEDS_VERIFICATION' {
  const path = (doc.location?.pathname || '').toLowerCase();
  const title = (doc.title || '').toLowerCase();
  const body = clean(doc.body?.textContent, 1500).toLowerCase();

  if (
    /\/checkpoint\/|\/challenge|\/captcha/.test(path) ||
    /security verification|just a moment|verify you are human|unusual activity|complete the verification/.test(title) ||
    /let['’]s do a quick security check|verify you are human|are you a robot|please verify you're not a robot/.test(body)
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

/** Runs inside an already-loaded Chrome tab via linkedin-inject.js. Never modifies the page or bypasses checks. */
export function scanCareerContactsPage(
  doc: Document,
  mode: 'company' | 'company-about' | 'linkedin-people' | 'rocketreach',
  company: string,
): ContactPageScanOutput {
  const authState = detectContactPageAuth(doc);
  if (authState !== 'OK') return { authState, people: [] };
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
