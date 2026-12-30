export interface HiringPostLink {
  url: string;
  label: string;
}

export interface HiringPostSelection {
  text: string;
  links: HiringPostLink[];
}

export interface HiringPost {
  id: string;
  userId?: string;
  sourceUrl: string;
  text: string;
  emails: string[];
  links: HiringPostLink[];
}

export interface ApplicationPreview {
  tabId: number;
  url: string;
}

export const hiringPostKey = (windowId: number) => `jobspirit:hiring-post:${windowId}`;

export function linkedInPostSource(raw: string | undefined): URL | null {
  try {
    const url = new URL(raw ?? '');
    return url.protocol === 'https:' && /(^|\.)linkedin\.com$/i.test(url.hostname) ? url : null;
  } catch {
    return null;
  }
}

const MAX_CONTACTS = 12;
const EMAIL = /[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/gi;
const WEB_LINK = /https?:\/\/[^\s<>"“”]+/gi;

export function publishedEmails(text: string, links: string[] = []): string[] {
  const mailto = links.filter((href) => /^mailto:/i.test(href)).map((href) => {
    const address = href.slice(7).split('?')[0];
    try {
      const decoded = decodeURIComponent(address);
      return /[\r\n]/.test(decoded) ? '' : decoded;
    } catch { return ''; }
  });
  return [...new Set([text.replace(WEB_LINK, ' '), ...mailto].flatMap((value) =>
    (value.match(EMAIL) ?? []).filter((email) => email.length <= 254).map((email) => email.toLowerCase()),
  ))].slice(0, MAX_CONTACTS);
}

export function publicApplicationUrl(raw: string): URL | null {
  try {
    const u = new URL(raw.trim());
    const host = u.hostname.replace(/\.$/, '');
    if (u.protocol !== 'https:' || u.username || u.password || u.port || u.href.length > 2000) return null;
    if (!/\.[a-z][a-z0-9-]+$/i.test(host) || /\.(localhost|local|internal|test|invalid|example|onion|home|lan)$/i.test(host)) return null;
    if (/(^|\.)linkedin\.com$/i.test(host) && !/^\/jobs\/(?:view\/|collections\/|search(?:\/|$))/i.test(u.pathname)) return null;
    if (/(^|\.)(facebook\.com|instagram\.com|youtube\.com|twitter\.com|x\.com|wa\.me|t\.me)$/i.test(host)) return null;
    return u;
  } catch {
    return null;
  }
}

function urlFromText(value: string): string {
  let text = value.replace(/[.,;!?]+$/, '');
  for (const [open, close] of [['(', ')'], ['[', ']'], ['{', '}']]) {
    while (text.endsWith(close) && text.split(close).length > text.split(open).length) text = text.slice(0, -1);
  }
  return text;
}

export function hiringPostContacts(text: string, anchors: HiringPostLink[]): Pick<HiringPost, 'emails' | 'links'> {
  const fromText = (text.match(WEB_LINK) ?? []).map((url) => ({ url: urlFromText(url), label: '' }));
  const links = new Map<string, HiringPostLink>();
  for (const candidate of [...anchors, ...fromText]) {
    const url = publicApplicationUrl(candidate.url);
    if (!url || links.has(url.href)) continue;
    links.set(url.href, { url: url.href, label: candidate.label.trim().replace(/\s+/g, ' ').slice(0, 100) });
    if (links.size === MAX_CONTACTS) break;
  }
  return { emails: publishedEmails(text, anchors.map(({ url }) => url)), links: [...links.values()] };
}

export function createHiringPost(id: string, source: URL, selection: HiringPostSelection, userId?: string): HiringPost {
  const text = selection.text.slice(0, 11000);
  return {
    id,
    userId,
    sourceUrl: `${source.origin}${source.pathname}`.slice(0, 1000),
    text,
    ...hiringPostContacts(text, selection.links),
  };
}

export function canUseApplicationPreview(preview: ApplicationPreview, tab: { id?: number; url?: string; pendingUrl?: string }): boolean {
  return tab.id === preview.tabId && !tab.pendingUrl && tab.url === preview.url && Boolean(publicApplicationUrl(preview.url));
}
