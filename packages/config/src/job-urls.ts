const TRACKING_QUERY_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'ref',
  'refid',
  'source',
  'gh_src',
  'trk',
  'trackingid',
  'icid',
  'fbclid',
  'gclid',
]);

export function normalizeCanonicalJobUrl(rawUrl?: string | null): string {
  const clean = (rawUrl || '').trim();
  if (!clean) return '';
  try {
    const parsed = new URL(clean);
    const kept = new URLSearchParams();
    for (const [key, value] of parsed.searchParams) {
      if (!TRACKING_QUERY_PARAMS.has(key.toLowerCase())) kept.append(key, value);
    }
    kept.sort();
    const host = parsed.host.toLowerCase().replace(/^www\./, '');
    const path = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.protocol}//${host}${path}${kept.size ? `?${kept}` : ''}`;
  } catch {
    return clean.split('#')[0].replace(/\/+$/, '').toLowerCase();
  }
}

export function applicationContactSearches(company: string, role: string) {
  const linkedInPeople = 'https://www.linkedin.com/search/results/people/?keywords=';
  return [
    { label: 'LinkedIn company page', url: 'https://www.linkedin.com/search/results/companies/?keywords=' + encodeURIComponent(company) },
    { label: 'LinkedIn hiring contacts', url: linkedInPeople + encodeURIComponent(`${company} recruiter OR hiring manager OR CTO OR CEO`) },
    { label: 'LinkedIn referral contacts', url: linkedInPeople + encodeURIComponent(`${company} ${role}`) },
    { label: 'RocketReach profiles', url: 'https://rocketreach.co/person?keyword=' + encodeURIComponent(`${company} ${role}`) },
  ];
}
