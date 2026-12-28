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
