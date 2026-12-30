import { applicationContactSearches, classifyJobRole } from '@applypilot/config';
import type {
  ApplicationOutreachContact,
  CareerChromeScanResult,
  CareerChromeScanStep,
  CareerCompanyCandidate,
  LinkedInComposeTabResult,
} from '@applypilot/shared-types';
import {
  canonicalLinkedInUrl,
  companySearchVariants,
  type ContactPageScanOutput,
  type RawScannedContact,
} from '../content/career-contact-extract';
import { pollUntil, waitForTabLoad } from '../lib/wait';

const TECH_HR_RE = /\b(?:technical|tech|it|engineering|software|product|data)\s+(?:hr|recruiter|recruiting|talent(?:\s+(?:acquisition|partner|lead))?)\b|\btalent\s+sourcer\b/i;
const RECRUITER_RE = /recruit|talent acquisition|talent lead|talent partner|head of talent|human resources|\bhr\b|\bhrbp\b|hr business partner|people operations|people partner|head of people|vp people|chro|chief people officer|hiring lead|staffing/i;
const EXEC_RE = /\b(?:cto|ceo|cpo|coo|chief technology officer|chief executive officer|chief product officer|co[\s-]?founder|founder|founding|managing director)\b/i;
const MANAGER_RE = /hiring manager|engineering manager|product manager|analytics manager|data manager|head of|director|vp of|vice president|team lead|\bmanager\b/i;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const normKey = (v: string) =>
  v.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function bridgeFile(): string {
  const contentJs = chrome.runtime.getManifest().content_scripts?.[0]?.js?.[0] || 'content.js';
  const dir = contentJs.includes('/') ? contentJs.slice(0, contentJs.lastIndexOf('/') + 1) : '';
  return `${dir}linkedin-inject.js`;
}

/**
 * Merges and ranks visible contacts collected from LinkedIn & RocketReach tabs:
 * - Up to 4 HIRING contacts (diverse slots): CEO/CTO/Founder + Technical HR/Recruiter + HR/Talent + Hiring Manager (work email preferred).
 * - Up to 2 REFERRAL contacts: closest role-family / keyword peers (with work email preferred).
 * - Keeps up to 16 alternate hiring & 12 alternate referral contacts so bulk email enrichment checks every lead!
 */
export function rankCareerContacts(
  company: string,
  role: string,
  raw: RawScannedContact[],
): {
  contacts: ApplicationOutreachContact[];
  alternateHiringContacts: ApplicationOutreachContact[];
  alternateReferralContacts: ApplicationOutreachContact[];
} {
  const byIdentity = new Map<string, RawScannedContact>();
  for (const person of raw) {
    const liKey = person.linkedinUrl ? `li:${person.linkedinUrl.toLowerCase()}` : '';
    const emailKey = person.workEmail ? `em:${person.workEmail.toLowerCase()}` : '';
    const nameKey = `nm:${normKey(person.name)}`;
    const existingKey = [liKey, emailKey, nameKey].find((k) => k && byIdentity.has(k));
    if (existingKey) {
      const prev = byIdentity.get(existingKey)!;
      const merged: RawScannedContact = {
        ...prev,
        title: prev.title.length >= person.title.length ? prev.title : person.title,
        linkedinUrl: prev.linkedinUrl || person.linkedinUrl,
        workEmail: prev.workEmail || person.workEmail,
        source: prev.workEmail ? prev.source : person.workEmail ? person.source : prev.source,
      };
      for (const k of [liKey, emailKey, nameKey].filter(Boolean)) byIdentity.set(k, merged);
    } else {
      for (const k of [liKey, emailKey, nameKey].filter(Boolean)) byIdentity.set(k, person);
    }
  }

  const unique = Array.from(new Set(byIdentity.values()));
  const family = classifyJobRole(role);
  const roleTokens = new Set(role.toLowerCase().match(/[a-z0-9+#]{3,}/g) ?? []);
  for (const general of ['intern', 'internship', 'junior', 'senior', 'lead', 'manager', 'developer', 'engineer', 'associate']) {
    roleTokens.delete(general);
  }

  const scored = unique.map((person, idx) => {
    const title = person.title;
    const peerFamily = classifyJobRole(title);
    const sameTeam = Boolean(family && peerFamily?.id === family.id);
    const words = title.toLowerCase().match(/[a-z0-9+#]{3,}/g) ?? [];
    const overlap = words.filter((w) => roleTokens.has(w)).length;
    const isTechHr = TECH_HR_RE.test(title);
    const isHr = isTechHr || RECRUITER_RE.test(title);
    const isExec = EXEC_RE.test(title);
    const isHiringMgr = !isHr && !isExec && MANAGER_RE.test(title) && (sameTeam || overlap > 0 || /\bhiring manager|head of|vp of|director\b/i.test(title));
    const hasEmail = Boolean(person.workEmail);
    const hiringScore = isTechHr
      ? 108
      : isHr
        ? 100
        : isExec
          ? (/\bcto\b|chief technology officer/i.test(title) && family?.group === 'Engineering & IT'
              ? 98
              : /\b(?:ceo|founder|co[\s-]?founder)\b/i.test(title)
                ? 95
                : 92)
          : isHiringMgr
            ? (sameTeam ? 86 : 78)
            : 0;
    const referralScore = isHr || isExec ? 0 : sameTeam ? 50 : overlap * 12;
    const reason = isTechHr
      ? 'Technical HR / Tech Recruiter'
      : isHr
        ? 'HR / Talent Acquisition'
        : isExec
          ? 'CEO / CTO / Founder'
          : isHiringMgr
            ? 'Hiring Manager'
            : sameTeam
              ? 'Same role family'
              : overlap > 0
                ? 'Role match'
                : undefined;

    return { person, idx, isTechHr, isHr, isExec, isHiringMgr, hasEmail, hiringScore, referralScore, reason };
  });

  const hiringPool = scored
    .filter((s) => s.hiringScore > 0)
    .sort((a, b) => Number(b.hasEmail) - Number(a.hasEmail) || b.hiringScore - a.hiringScore || a.idx - b.idx);

  // Pick diverse hiring leadership slots first: 1 Technical HR/HR + 1 CEO/CTO/Founder + 1 Hiring Manager + 1 extra (Tech HR / Exec / HR)!
  const pickedHiring: typeof hiringPool = [];
  const takeFirst = (predicate: (entry: (typeof hiringPool)[number]) => boolean) => {
    const match = hiringPool.find((e) => !pickedHiring.includes(e) && predicate(e));
    if (match) pickedHiring.push(match);
  };
  takeFirst((e) => e.isTechHr);
  takeFirst((e) => e.isExec);
  takeFirst((e) => e.isHr);
  takeFirst((e) => e.isHiringMgr);
  while (pickedHiring.length < 4 && pickedHiring.length < hiringPool.length) {
    takeFirst(() => true);
  }
  const pickedHiringSet = new Set(pickedHiring.map((x) => x.person));

  const referralPool = scored
    .filter((s) => s.referralScore > 0 && !pickedHiringSet.has(s.person))
    .sort((a, b) => Number(b.hasEmail) - Number(a.hasEmail) || b.referralScore - a.referralScore || a.idx - b.idx);
  const pickedReferral = referralPool.slice(0, 2);
  const pickedRefSet = new Set(pickedReferral.map((x) => x.person));

  const toDto = (
    entry: (typeof scored)[number],
    track: 'HIRING' | 'REFERRAL',
    order: number,
  ): ApplicationOutreachContact => ({
    id: `chrome-${track.toLowerCase()}-${order}-${normKey(entry.person.name).replace(/\s+/g, '-').slice(0, 24)}`,
    name: entry.person.name,
    title: entry.person.title,
    track,
    linkedinUrl: entry.person.linkedinUrl,
    workEmail: entry.person.workEmail,
    source: entry.person.source,
    reason: entry.reason,
  });

  return {
    contacts: [
      ...pickedHiring.map((e, i) => toDto(e, 'HIRING', i)),
      ...pickedReferral.map((e, i) => toDto(e, 'REFERRAL', i)),
    ],
    alternateHiringContacts: hiringPool
      .filter((e) => !pickedHiringSet.has(e.person) && !pickedRefSet.has(e.person))
      .slice(0, 16)
      .map((e, i) => toDto(e, 'HIRING', i + pickedHiring.length)),
    alternateReferralContacts: referralPool
      .slice(2, 12)
      .map((e, i) => toDto(e, 'REFERRAL', i + pickedReferral.length)),
  };
}

async function runContactScanInTab(
  tabId: number,
  mode: 'company' | 'company-about' | 'linkedin-people' | 'rocketreach',
  company: string,
  scrollFirst = false,
): Promise<ContactPageScanOutput | null> {
  await chrome.scripting.executeScript({ target: { tabId }, files: [bridgeFile()] }).catch(() => undefined);
  const [res] = await chrome.scripting
    .executeScript({
      target: { tabId },
      func: (m: 'company' | 'company-about' | 'linkedin-people' | 'rocketreach', co: string, doScroll: boolean) => {
        if (doScroll) {
          window.scrollBy(0, 1200);
          setTimeout(() => window.scrollBy(0, 1200), 120);
        }
        const api = (window as unknown as {
          __apLinkedIn?: { scanContacts?: (mode: string, company: string) => ContactPageScanOutput };
        }).__apLinkedIn;
        if (!api?.scanContacts) return null;
        return api.scanContacts(m, co);
      },
      args: [mode, company, scrollFirst],
    })
    .catch(() => []);
  return (res?.result as ContactPageScanOutput | undefined) ?? null;
}

/**
 * Opens logged-in LinkedIn & RocketReach tabs one by one to collect visible company/hiring/referral contacts.
 * Stops cleanly and leaves the tab open if a login wall or verification check appears (never bypasses checks).
 * Retries company search with the core brand name (e.g. "Lokal" for "Lokal App") when ATS display names include suffixes.
 */
export async function scanCareerContactsInChrome(input: {
  company: string;
  role: string;
  companyLinkedin?: string;
  companyWebsite?: string;
  companyDomain?: string;
  hiringQuery?: string;
  referralQuery?: string;
  openerTabId?: number;
  windowId?: number;
}): Promise<CareerChromeScanResult> {
  const company = input.company.trim().slice(0, 160);
  const role = input.role.trim().slice(0, 160);
  const brandVariants = companySearchVariants(company);
  const coreBrand = brandVariants[brandVariants.length - 1] || company;
  const hiringQ = (input.hiringQuery || 'Talent Acquisition OR Recruiter OR HR OR CTO OR CEO').trim().slice(0, 120);
  const referralQ = (input.referralQuery || role).trim().slice(0, 120);
  const searches = applicationContactSearches(coreBrand, role);
  const steps: CareerChromeScanStep[] = [];
  const collected: RawScannedContact[] = [];
  let companyLinkedin: string | undefined = canonicalLinkedInUrl(input.companyLinkedin, 'company');
  let companyLabel: string | undefined;
  let companyWebsite: string | undefined = input.companyWebsite?.trim() || undefined;
  const normalizeHost = (raw?: string): string | undefined => {
    if (!raw) return undefined;
    try {
      const u = new URL(raw.includes('://') ? raw : `https://${raw}`);
      return u.hostname.toLowerCase().replace(/^www\./, '');
    } catch {
      return undefined;
    }
  };
  let companyDomain: string | undefined = normalizeHost(input.companyDomain) || normalizeHost(companyWebsite);
  const wantedDomain = companyDomain;
  let companyCandidates: CareerCompanyCandidate[] = [];
  let pausedForAuth = false;

  // Check if the user already has a matching RocketReach tab open with results.
  const firstToken = coreBrand.split(/\s+/)[0]?.toLowerCase() ?? '';
  const openRrTabs = firstToken.length >= 3
    ? await chrome.tabs.query({ url: ['https://rocketreach.co/*', 'https://*.rocketreach.co/*'] }).catch(() => [])
    : [];
  const matchingRrTab = openRrTabs.find((t) => t.id && !t.discarded && t.url && t.url.toLowerCase().includes(firstToken));

  const scanOneUrl = async (
    mode: 'company' | 'company-about' | 'linkedin-people' | 'rocketreach',
    url: string,
    reuseTabId?: number,
    keepTabAlive = false,
  ): Promise<{ out: ContactPageScanOutput | null; leftOpen: boolean; tabId?: number; created: boolean }> => {
    let tabId = reuseTabId;
    let created = false;
    let leftOpen = false;
    try {
      if (!tabId) {
        // Briefly activate the tab so LinkedIn/RocketReach React SPAs actually hydrate (Chrome throttles hidden tabs).
        const tab = await chrome.tabs.create({
          url,
          active: mode !== 'rocketreach',
          openerTabId: input.openerTabId,
          windowId: input.windowId,
        });
        tabId = tab.id;
        created = true;
        if (tabId) await waitForTabLoad(tabId, 14_000);
      } else if (keepTabAlive) {
        // Navigate the SAME tab to the next keyword URL — zero tab flicker & faster!
        await chrome.tabs.update(tabId, { url, active: mode !== 'rocketreach' }).catch(() => undefined);
        await sleep(350);
        await waitForTabLoad(tabId, 14_000);
      }
      if (!tabId) return { out: null, leftOpen: false, created };

      let ticks = 0;
      const polled = await pollUntil(
        async () => {
          ticks += 1;
          const out = await runContactScanInTab(tabId!, mode, company, ticks === 2 || ticks === 5);
          if (!out) return null;
          if (out.authState !== 'OK') return out;
          if (mode === 'company' && out.companyLinkedin) return out;
          if (mode === 'company-about' && out.companyWebsite) return out;
          if (out.people.length > 0) return out;
          return null;
        },
        { timeoutMs: mode === 'company-about' ? 6000 : 10_000, intervalMs: 800, maxIntervalMs: 1500 },
      );

      const finalOut = polled ?? (await runContactScanInTab(tabId, mode, company, true));
      if (finalOut && (finalOut.authState === 'NEEDS_LOGIN' || finalOut.authState === 'NEEDS_VERIFICATION')) {
        leftOpen = true;
        await chrome.tabs.update(tabId, { active: true }).catch(() => undefined);
      }
      return { out: finalOut, leftOpen, tabId, created };
    } finally {
      if (created && tabId && !leftOpen && !keepTabAlive) {
        await chrome.tabs.remove(tabId).catch(() => undefined);
        if (input.openerTabId) {
          await chrome.tabs.update(input.openerTabId, { active: true }).catch(() => undefined);
        }
      }
    }
  };

  const runStep = async (
    step: CareerChromeScanStep['step'],
    label: string,
    mode: 'company' | 'linkedin-people' | 'rocketreach',
    urls: string[],
    reuseFirstTabId?: number,
    collectAll = false,
    maxCollectedPerStep = 25,
  ) => {
    let sharedTabId: number | undefined = reuseFirstTabId;
    let sharedTabOwned = false;
    let keepOpenForAuth = false;
    try {
      let bestOut: ContactPageScanOutput | null = null;
      const stepPeople: RawScannedContact[] = [];
      const seenStep = new Set<string>();
      const pushPeople = (items: RawScannedContact[]) => {
        for (const p of items) {
          const k = p.linkedinUrl || `${normKey(p.name)}|${normKey(p.title)}`;
          if (seenStep.has(k)) continue;
          seenStep.add(k);
          stepPeople.push(p);
        }
      };

      const reuseAcrossUrls = urls.length > 1 && mode !== 'rocketreach';
      for (let i = 0; i < urls.length; i++) {
        const useTab = reuseAcrossUrls ? sharedTabId : i === 0 ? reuseFirstTabId : undefined;
        const { out, leftOpen, tabId, created } = await scanOneUrl(mode, urls[i], useTab, reuseAcrossUrls);
        if (reuseAcrossUrls && tabId) {
          sharedTabId = tabId;
          if (created) sharedTabOwned = true;
        }
        if (leftOpen && out) {
          bestOut = out;
          keepOpenForAuth = true;
          break;
        }
        if (out?.limitReached && mode !== 'rocketreach') {
          bestOut = out;
          if (out.people.length) pushPeople(out.people);
          break;
        }
        if (out) {
          bestOut = out;
          if (mode === 'company' && out.companyCandidates?.length) {
            companyCandidates = [...companyCandidates, ...out.companyCandidates]
              .filter((c, idx, arr) => arr.findIndex((x) => x.url === c.url) === idx)
              .slice(0, 8);
          }
          if (mode !== 'company' && out.people.length) pushPeople(out.people);
          if (mode === 'company' && out.companyLinkedin) break;
          if (mode !== 'company' && !collectAll && out.people.length > 0) break;
          if (collectAll && stepPeople.length >= maxCollectedPerStep) break;
        }
        await sleep(300);
      }

      if (!bestOut && stepPeople.length === 0) {
        steps.push({ step, label, state: 'FAILED', found: 0, message: 'Could not read page contents.' });
        return;
      }

      if (bestOut && (bestOut.authState === 'NEEDS_LOGIN' || bestOut.authState === 'NEEDS_VERIFICATION')) {
        pausedForAuth = true;
        if (stepPeople.length) collected.push(...stepPeople);
        steps.push({
          step,
          label,
          state: bestOut.authState,
          found: stepPeople.length,
          message:
            bestOut.authState === 'NEEDS_LOGIN'
              ? 'Sign in in the opened Chrome tab, then run Auto-scan again.'
              : 'Complete the security check in the opened Chrome tab, then run Auto-scan again.',
        });
        return;
      }

      if (mode === 'company') {
        companyLinkedin = bestOut?.companyLinkedin || companyLinkedin;
        companyLabel = bestOut?.companyLabel || companyLabel;
        steps.push({
          step,
          label,
          state: bestOut?.companyLinkedin ? 'DONE' : 'EMPTY',
          found: bestOut?.companyLinkedin ? 1 : companyCandidates.length,
          message: bestOut?.companyLinkedin
            ? `Matched ${companyLabel || coreBrand} (${bestOut.companyLinkedin.split('/').pop()}). Opening its People tab next.`
            : companyCandidates.length
              ? `Found ${companyCandidates.length} candidate company pages — AI guide below lets you pick the exact one.`
              : `No matching company card found for "${brandVariants.join('" / "')}".`,
        });
      } else {
        collected.push(...stepPeople);
        const limitNote = bestOut?.limitReached
          ? ' LinkedIn monthly search limit reached — open the company People tab directly or use RocketReach.'
          : '';
        steps.push({
          step,
          label,
          state: stepPeople.length ? 'DONE' : bestOut?.limitReached ? 'NEEDS_VERIFICATION' : 'EMPTY',
          found: stepPeople.length,
          message: stepPeople.length
            ? `${stepPeople.length} visible profile(s) scanned across ${urls.length} pass${urls.length === 1 ? '' : 'es'}.${limitNote}`
            : bestOut?.limitReached
              ? 'LinkedIn monthly search limit reached on this account. Open the company People tab directly or use RocketReach.'
              : `No matching visible cards found for "${coreBrand}".`,
        });
      }
    } catch (err) {
      steps.push({
        step,
        label,
        state: 'FAILED',
        found: 0,
        message: err instanceof Error ? err.message : 'Scan failed',
      });
    } finally {
      if (sharedTabOwned && sharedTabId && !keepOpenForAuth) {
        await chrome.tabs.remove(sharedTabId).catch(() => undefined);
        if (input.openerTabId) {
          await chrome.tabs.update(input.openerTabId, { active: true }).catch(() => undefined);
        }
      }
    }
    await sleep(250);
  };

  // Step 1: Locate exact LinkedIn company page first so we can jump straight into /company/<slug>/people/!
  if (!companyLinkedin) {
    await runStep(
      'company',
      'LinkedIn company page',
      'company',
      brandVariants.map((b) => `https://www.linkedin.com/search/results/companies/?keywords=${encodeURIComponent(b)}`),
    );
  } else {
    steps.push({
      step: 'company',
      label: 'LinkedIn company page',
      state: 'DONE',
      found: 1,
      message: `Using ${companyLinkedin.split('/').pop()} — opening its People tab directly.`,
    });
  }

  // Step 1b: If we have the company's website domain and multiple LinkedIn candidates (when not pre-matched by footer),
  // verify the top candidates' /about/ Website so we jump to the exact right company's People tab!
  if (!pausedForAuth && wantedDomain && !input.companyLinkedin && companyCandidates.length > 0) {
    let matchedByDomain = false;
    const toVerify = [
      ...(companyLinkedin ? [companyLinkedin] : []),
      ...companyCandidates.map((c) => c.url).filter((u) => u !== companyLinkedin),
    ].slice(0, 3);
    for (const candUrl of toVerify) {
      const aboutRes = await scanOneUrl('company-about', `${candUrl}/about/`).catch(() => null);
      if (aboutRes?.out?.authState === 'NEEDS_LOGIN' || aboutRes?.out?.authState === 'NEEDS_VERIFICATION') {
        pausedForAuth = true;
        break;
      }
      const candHost = normalizeHost(aboutRes?.out?.companyWebsite);
      if (candHost && (candHost === wantedDomain || candHost.endsWith(`.${wantedDomain}`) || wantedDomain.endsWith(`.${candHost}`))) {
        companyLinkedin = candUrl;
        companyWebsite = aboutRes?.out?.companyWebsite || companyWebsite;
        companyDomain = candHost;
        matchedByDomain = true;
        const companyStep = steps.find((s) => s.step === 'company');
        if (companyStep) {
          companyStep.state = 'DONE';
          companyStep.message = `Verified ${candUrl.split('/').pop()} via official website (${candHost}).`;
        }
        break;
      }
    }
    if (!matchedByDomain && companyLinkedin && !companyWebsite) {
      const aboutRes = await scanOneUrl('company-about', `${companyLinkedin}/about/`).catch(() => null);
      if (aboutRes?.out?.companyWebsite) {
        companyWebsite = aboutRes.out.companyWebsite;
        companyDomain = normalizeHost(companyWebsite);
      }
    }
  } else if (!pausedForAuth && companyLinkedin && !companyWebsite) {
    // Grab official company website URL from /company/<slug>/about/ when backend didn't already have it!
    const aboutRes = await scanOneUrl('company-about', `${companyLinkedin}/about/`).catch(() => null);
    if (aboutRes?.out?.authState === 'NEEDS_LOGIN' || aboutRes?.out?.authState === 'NEEDS_VERIFICATION') {
      pausedForAuth = true;
    } else if (aboutRes?.out?.companyWebsite) {
      companyWebsite = aboutRes.out.companyWebsite;
      companyDomain = normalizeHost(companyWebsite);
    }
  }

  // Step 2 & 3: Focused multi-pass scans inside /company/<slug>/people/ (NO boolean "OR" which breaks LinkedIn People filter!).
  // Collects ALL matching CEO, CTO, Founder, Technical Recruiter, HR, Talent Acquisition, Hiring Manager, and referral peers!
  const cleanReferralQ = referralQ.replace(/\s+OR\s+/gi, ' ').trim();
  const cleanAiHiring = hiringQ
    .split(/\s+OR\s+/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
  const roleFamily = classifyJobRole(role);
  const mgrKeyword =
    roleFamily?.group === 'Engineering & IT'
      ? 'Engineering Manager'
      : roleFamily?.group === 'Product & Design'
        ? 'Head of Product'
        : roleFamily?.group === 'Data & AI'
          ? 'Analytics Manager'
          : 'Hiring Manager';

  if (!pausedForAuth) {
    const peopleTerms = Array.from(
      new Set([
        'Founder',
        'CEO',
        'CTO',
        'Technical Recruiter',
        'Recruiter',
        'Talent Acquisition',
        'HR',
        mgrKeyword,
        ...cleanAiHiring.slice(0, 2),
      ]),
    ).slice(0, 8);
    const hiringUrls = companyLinkedin
      ? peopleTerms.map((term) => `${companyLinkedin}/people/?keywords=${encodeURIComponent(term)}`)
      : [
          `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${coreBrand} Founder CEO CTO`)}`,
          `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${coreBrand} Technical Recruiter`)}`,
          `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${coreBrand} Talent Acquisition HR`)}`,
          `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${coreBrand} ${mgrKeyword}`)}`,
        ];
    await runStep('linkedin-hiring', 'LinkedIn CEO, CTO, HR & Hiring Managers', 'linkedin-people', hiringUrls, undefined, true, 35);
  }
  if (!pausedForAuth) {
    const referralUrls = [
      ...(companyLinkedin
        ? [`${companyLinkedin}/people/?keywords=${encodeURIComponent(cleanReferralQ)}`]
        : [`https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${coreBrand} ${cleanReferralQ}`)}`]),
    ];
    await runStep('linkedin-referral', 'LinkedIn referral contacts', 'linkedin-people', referralUrls, undefined, false, 15);
  }

  // Step 4: RocketReach profiles & visible work emails (reuses matching open tab first!)
  await runStep('rocketreach', 'RocketReach profiles', 'rocketreach', [searches[3].url], matchingRrTab?.id, false, 20);

  if (!pausedForAuth && input.openerTabId) {
    await chrome.tabs.update(input.openerTabId, { active: true }).catch(() => undefined);
  }

  const ranked = rankCareerContacts(company, role, collected);
  const uniqueScanned = Array.from(
    new Map(
      collected.map((p) => [p.linkedinUrl || `${normKey(p.name)}|${normKey(p.title)}`, p]),
    ).values(),
  ).slice(0, 40);

  return {
    companyLinkedin,
    companyWebsite,
    companyDomain,
    companyCandidates,
    scannedPeople: uniqueScanned,
    ...ranked,
    steps,
    pausedForAuth,
  };
}

/**
 * Opens (or focuses) the contact's LinkedIn profile tab, clicks Message or Connect -> Add a note,
 * and types the drafted outreach message so the user can review it and press Send themselves.
 */
export async function composeLinkedInDraftInTab(input: {
  linkedinUrl: string;
  text: string;
  openerTabId?: number;
  windowId?: number;
}): Promise<LinkedInComposeTabResult> {
  const canonical = canonicalLinkedInUrl(input.linkedinUrl, 'in');
  if (!canonical) {
    return { ok: false, opened: false, reason: 'Invalid LinkedIn profile URL.' };
  }
  const slug = canonical.split('/').pop()!.toLowerCase();
  const existingTabs = await chrome.tabs.query({ url: ['https://www.linkedin.com/in/*', 'https://linkedin.com/in/*'] }).catch(() => []);
  const matched = existingTabs.find((t) => t.id && t.url?.toLowerCase().includes(`/in/${slug}`));

  const tab = matched?.id
    ? await chrome.tabs.update(matched.id, { active: true })
    : await chrome.tabs.create({
        url: canonical,
        active: true,
        openerTabId: input.openerTabId,
        windowId: input.windowId,
      });

  if (!tab?.id) return { ok: false, opened: false, reason: 'Could not open LinkedIn tab.' };
  if (tab.windowId) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => undefined);
  await waitForTabLoad(tab.id, 12_000);
  await sleep(1200);

  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: [bridgeFile()] }).catch(() => undefined);
  const [out] = await chrome.scripting
    .executeScript({
      target: { tabId: tab.id },
      func: async (draftText: string) => {
        const api = (window as unknown as {
          __apLinkedIn?: { compose: (text: string) => Promise<{ ok: boolean; stage: 'message' | 'connect-note' | 'none'; typed: boolean; truncatedTo?: number; reason?: string }> };
        }).__apLinkedIn;
        if (!api?.compose) return { ok: false, stage: 'none' as const, typed: false, reason: 'Reload the LinkedIn tab and try again.' };
        return api.compose(draftText);
      },
      args: [input.text],
    })
    .catch(() => []);

  const result = out?.result as { ok: boolean; stage: 'message' | 'connect-note' | 'none'; typed: boolean; truncatedTo?: number; reason?: string } | undefined;
  if (!result) return { ok: false, opened: true, reason: 'Could not type into LinkedIn. Paste the copied message manually.' };
  return { ...result, opened: true };
}
