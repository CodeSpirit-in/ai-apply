import type { ApplicationOutreachBrowserSelection } from '@applypilot/shared-types';
import { publishedEmails } from './hiring-post';

export const APPLICATION_OUTREACH_PATH = '/outreach/application';
export const contactSelectionKey = (tabId: number) => `jobspirit:application-contact:${tabId}`;

export interface StoredContactSelection {
  ownerId: string;
  selection: ApplicationOutreachBrowserSelection;
}

function linkedInProfile(raw: string): string | undefined {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || !/(^|\.)linkedin\.com$/i.test(url.hostname)) return;
    const slug = url.pathname.match(/^\/in\/([\w%-]+)(?:\/|$)/)?.[1];
    if (slug) return `https://www.linkedin.com/in/${slug}`;
  } catch { return; }
}

/** Operates on the browser-supplied selection. It does not read the rest of the page. */
export function parseOutreachContactSelection(raw: string, pageUrl: string, id: string): ApplicationOutreachBrowserSelection | null {
  const text = raw.trim().slice(0, 1600);
  if (!text) return null;
  let url: URL;
  try { url = new URL(pageUrl); } catch { return null; }
  if (url.protocol !== 'https:') return null;
  const source = /(^|\.)linkedin\.com$/i.test(url.hostname) ? 'LinkedIn' : /(^|\.)rocketreach\.co$/i.test(url.hostname) ? 'RocketReach' : null;
  if (!source) return null;

  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const label = (pattern: RegExp) => lines.map((line) => line.match(pattern)?.[1]?.trim()).find(Boolean);
  const roleWords = /\b(?:engineer|developer|designer|recruiter|founder|director|manager|analyst|specialist|executive|head of|talent|human resources|ceo|cto|lead)\b/i;
  const first = lines[0];
  const second = lines[1];
  const name = label(/^name:\s*(.{1,120})$/i) ??
    (second && roleWords.test(second) && !roleWords.test(first) && /^[\p{L}\p{M}.'’ -]{3,80}$/u.test(first) && first.split(/\s+/).length >= 2 ? first : undefined);
  const title = label(/^(?:job title|current role|title):\s*(.{1,160})$/i) ?? (name === first && second && roleWords.test(second) && second.length <= 160 ? second : undefined);
  const links = (text.match(/https:\/\/[^\s<>"']+/gi) ?? []).map(linkedInProfile).filter(Boolean);
  const profiles = [...new Set(links)];
  return {
    id, source, text, name, title,
    workEmails: publishedEmails(text),
    linkedinUrl: linkedInProfile(pageUrl) ?? (profiles.length === 1 ? profiles[0] : undefined),
  };
}

export function contactSelectionForAccount(entry: StoredContactSelection | undefined, ownerId: string | null, webUserId: unknown): ApplicationOutreachBrowserSelection | null {
  return entry && ownerId && ownerId === webUserId && entry.ownerId === ownerId ? entry.selection : null;
}
