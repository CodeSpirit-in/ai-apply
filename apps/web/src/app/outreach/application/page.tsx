'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ClipboardCopy,
  Download,
  ExternalLink,
  FileSearch,
  Globe,
  Linkedin,
  ListChecks,
  Loader2,
  Mail,
  Send,
  Sparkles,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { applicationContactSearches } from '@applypilot/config';
import type {
  ApplicationOutreachBrowserSelection,
  ApplicationOutreachContact,
  ApplicationOutreachDiscovery,
  ApplicationOutreachPosting,
  CandidateProfileDto,
  CareerChromeScanStep,
  CareerCompanyCandidate,
  CareerCompanyInbox,
  CareerContactEvaluation,
  CareerEmailEnrichmentResult,
  CareerEmailStatus,
  CareerOutreachPlan,
  CareerOutreachScan,
  CareerPublicFounder,
  CareerScannedPerson,
  RocketReachEmailEntry,
} from '@applypilot/shared-types';
import { AppGate } from '@/components/app-gate';
import { useAuth } from '@/components/providers';
import { Badge, Button, Card, Input, Textarea } from '@/components/ui';
import { apiFetch } from '@/lib/api';
import { safeHref } from '@/lib/safe-url';
import {
  composeLinkedInViaExtension,
  dismissOutreachContactSelection,
  fetchRocketReachEmailViaExtension,
  findLeadershipContactViaExtension,
  openOutreachContactSearches,
  readOutreachContactSelection,
  scanCareerContactsViaExtension,
  subscribeOutreachContactSelection,
} from '@/lib/extension-bridge';
import { CareerRunActivity, type CareerRunEvent } from './career-run-activity';

const blankPosting: ApplicationOutreachPosting = { url: '', company: '', role: '', description: '' };
const blankContact: ApplicationOutreachContact = { id: '', name: '', title: '', track: 'REFERRAL' };
const selectClass = 'h-10 w-full rounded-lg border border-border bg-background px-3 text-sm';
const pillLinkClass =
  'inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground transition hover:border-primary/50 hover:text-primary';
const emailValid = (value: string) => {
  const clean = value.trim().toLowerCase();
  if (!/^[^\s<>,@]+@[^\s<>,@]+\.[^\s<>,@]+$/.test(clean)) return false;
  const local = clean.split('@')[0] ?? '';
  return !/\.(?:com|in|co|io|ai|org|net|app|dev|fr|de|uk|us|edu|gov|me|biz|info|xyz|co\.in|co\.uk)$/i.test(local);
};
const describeError = (e: unknown) => (e instanceof Error ? e.message : 'The action could not be completed.');
const normName = (v: string) => v.toLowerCase().replace(/\s+/g, ' ').trim();
const isInboxContact = (c: { id?: string; reason?: string }) =>
  Boolean(c.id?.startsWith('inbox-') || c.reason === 'Direct company inbox');

const emailStatusMeta = (status?: CareerEmailStatus): { label: string; tone: 'green' | 'amber' | 'neutral' } | null => {
  if (status === 'verified') return { label: 'Verified ✓', tone: 'green' };
  if (status === 'published') return { label: 'Published', tone: 'green' };
  if (status === 'catch_all') return { label: 'Catch-all', tone: 'amber' };
  if (status === 'likely_pattern') return { label: 'Pattern', tone: 'amber' };
  if (status === 'unavailable') return { label: 'Not found', tone: 'neutral' };
  return null;
};

const linkedInSearch = (type: 'people' | 'companies', terms: string) =>
  `https://www.linkedin.com/search/results/${type}/?keywords=${encodeURIComponent(terms)}`;
const rocketReachGoogleSearch = (company: string, query: string) =>
  `https://www.google.com/search?q=${encodeURIComponent(`${company} ${query} rocketreach`)}`;

const CEO_SLOT_RE = /\b(?:ceo|chief executive officer|co[\s-]?founder|founder|founding|managing director|cpo|coo|chief product officer)\b/i;
const CTO_SLOT_RE = /\b(?:cto|chief technology officer|vp\s+(?:of\s+)?engineering|head\s+of\s+engineering)\b/i;
const TECH_HR_SLOT_RE = /\b(?:technical|tech|it|engineering|software|product|data)\s+(?:hr|recruiter|recruiting|talent(?:\s+(?:acquisition|partner|lead))?)\b|\btalent\s+sourcer\b/i;
const HR_SLOT_RE = /recruit|talent acquisition|talent lead|talent partner|head of talent|human resources|\bhr\b|\bhrbp\b|hr business partner|people operations|people partner|head of people|vp people|chro|chief people officer|hiring lead|staffing/i;
const HM_SLOT_RE = /hiring manager|engineering manager|product manager|analytics manager|data manager|head of|director|vp of|vice president|team lead|\bmanager\b/i;

type LeadershipSlotKey = 'CEO' | 'CTO' | 'HM' | 'HR';

const LEADERSHIP_SLOTS: Array<{
  key: LeadershipSlotKey;
  label: string;
  liQuery: (company: string, role: string) => string;
  rrQuery: string;
}> = [
  { key: 'CEO', label: 'CEO / Founder', liQuery: (c) => `${c} CEO`, rrQuery: 'CEO' },
  { key: 'CTO', label: 'CTO / Eng Lead', liQuery: (c) => `${c} CTO`, rrQuery: 'CTO' },
  { key: 'HM', label: 'Hiring Manager', liQuery: (c, r) => `${c} "Hiring Manager" ${r.split(/\s+-\s+|\s+\|/)[0]}`.trim(), rrQuery: 'Hiring Manager' },
  { key: 'HR', label: 'HR / Tech HR', liQuery: (c) => `${c} Recruiter`, rrQuery: 'HR' },
];

function matchesSlot(slot: LeadershipSlotKey, person: { title?: string; reason?: string; id?: string }): boolean {
  if (isInboxContact(person)) return false;
  const text = `${person.title || ''} ${person.reason || ''}`;
  if (slot === 'CEO') return CEO_SLOT_RE.test(text);
  if (slot === 'CTO') return CTO_SLOT_RE.test(text);
  if (slot === 'HR') return TECH_HR_SLOT_RE.test(text) || HR_SLOT_RE.test(text);
  return (
    !TECH_HR_SLOT_RE.test(text) &&
    !HR_SLOT_RE.test(text) &&
    !CEO_SLOT_RE.test(text) &&
    !CTO_SLOT_RE.test(text) &&
    HM_SLOT_RE.test(text)
  );
}

function slotBadgeLabel(person: { title?: string; reason?: string; track?: 'HIRING' | 'REFERRAL'; id?: string }): string {
  if (isInboxContact(person)) return 'Inbox';
  if (matchesSlot('CEO', person)) return 'CEO/Founder';
  if (matchesSlot('CTO', person)) return 'CTO';
  if (matchesSlot('HM', person)) return 'Hiring Mgr';
  if (matchesSlot('HR', person)) return TECH_HR_SLOT_RE.test(person.title || '') ? 'Tech HR' : 'HR';
  return person.track === 'REFERRAL' ? 'Referral' : 'Team';
}

type Medium = 'EMAIL' | 'DM' | 'NOTE';
interface GmailStatus { connected: boolean; email: string | null }
interface Draft {
  subject: string;
  body: string;
  resume?: { id: string; fileName: string } | null;
  userClaimWarnings?: string[];
}
interface Template {
  id: string;
  name: string;
  subject: string;
  body: string;
  intent: string;
  channel?: 'EMAIL' | 'LINKEDIN';
  variant?: 'note';
}
interface ContactDraftSnapshot {
  address: string;
  subject: string;
  body: string;
  attach: boolean;
  resumeId?: string;
  resumeName?: string;
  sentTo: string;
}

interface UnifiedPersonRow {
  key: string;
  id?: string;
  name: string;
  title: string;
  track: 'HIRING' | 'REFERRAL';
  workEmail?: string;
  emailStatus?: CareerEmailStatus;
  emailEvidence?: string;
  emailAlternates?: string[];
  linkedinUrl?: string;
  reason?: string;
  source?: ApplicationOutreachContact['source'];
  inDrafts: boolean;
  isFounder?: boolean;
}

const ROLE_TAG_PREFIX = /^\[Role:\s*([^\]]{1,40})\]\s*/i;
function parseRoleTemplateName(raw: string): { roleTag: string; label: string } {
  const m = raw.match(ROLE_TAG_PREFIX);
  if (!m) return { roleTag: '', label: raw };
  return { roleTag: m[1].trim(), label: raw.slice(m[0].length).trim() || raw };
}
function formatRoleTemplateName(label: string, roleTag: string): string {
  const cleanLabel = label.replace(ROLE_TAG_PREFIX, '').trim();
  const cleanRole = roleTag.trim().slice(0, 40);
  const full = cleanRole ? `[Role: ${cleanRole}] ${cleanLabel}` : cleanLabel;
  return full.slice(0, 80);
}

function draftRequest(
  contact: ApplicationOutreachContact,
  posting: ApplicationOutreachPosting,
  profileId: string,
  medium: Medium,
  attachResume: boolean,
) {
  return {
    channel: medium === 'EMAIL' ? 'EMAIL' : 'LINKEDIN',
    variant: medium === 'NOTE' ? 'note' : medium === 'DM' ? 'dm' : undefined,
    intent: contact.track === 'HIRING' ? 'COLD' : 'REFERRAL',
    recruiterName: contact.name,
    recipientRole: contact.title,
    company: posting.company,
    roleTitle: posting.role,
    profileId,
    contextKind: 'JD',
    context: posting.description,
    applicationUrl: posting.url || undefined,
    attachResume: medium === 'EMAIL' && attachResume,
  };
}

function emailRowScore(p: { workEmail?: string; emailStatus?: CareerEmailStatus; linkedinUrl?: string; inDrafts?: boolean }): number {
  let score = 0;
  if (p.emailStatus === 'verified' || p.emailStatus === 'published') score += 50;
  else if (p.workEmail && emailValid(p.workEmail)) score += 30;
  if (p.linkedinUrl) score += 10;
  if (p.inDrafts) score += 5;
  return score;
}

export default function ApplicationOutreachPage() {
  return (
    <AppGate>
      <ApplicationOutreach />
    </AppGate>
  );
}

function ApplicationOutreach() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const userId = user?.id;
  const [careerUrl, setCareerUrl] = useState('');
  const [posting, setPosting] = useState<ApplicationOutreachPosting>(blankPosting);
  const [scan, setScan] = useState<CareerOutreachScan | null>(null);
  const [hasScanned, setHasScanned] = useState(false);
  const [roleIndex, setRoleIndex] = useState<number | null>(null);
  const [activity, setActivity] = useState<CareerRunEvent[]>([]);
  const [showActivity, setShowActivity] = useState(false);
  const nextEvent = useRef(0);
  const [key, setKey] = useState('');
  const [contacts, setContacts] = useState<ApplicationOutreachContact[]>([]);
  const [alternates, setAlternates] = useState<ApplicationOutreachContact[]>([]);
  const [altReferrals, setAltReferrals] = useState<ApplicationOutreachContact[]>([]);
  const [chromeSteps, setChromeSteps] = useState<CareerChromeScanStep[]>([]);
  const [companyCandidates, setCompanyCandidates] = useState<CareerCompanyCandidate[]>([]);
  const [scannedPeople, setScannedPeople] = useState<CareerScannedPerson[]>([]);
  const [aiPlan, setAiPlan] = useState<CareerOutreachPlan | null>(null);
  const [companyDomain, setCompanyDomain] = useState('');
  const [enrichment, setEnrichment] = useState<CareerEmailEnrichmentResult | null>(null);
  const [scanPausedForAuth, setScanPausedForAuth] = useState(false);
  const [draftSnapshots, setDraftSnapshots] = useState<Record<string, ContactDraftSnapshot>>({});
  const [showBatchConfirm, setShowBatchConfirm] = useState(false);
  const [excludedBatchIds, setExcludedBatchIds] = useState<string[]>([]);
  const [batchSending, setBatchSending] = useState(false);
  const [sendingSummary, setSendingSummary] = useState(false);
  const [grabbingKey, setGrabbingKey] = useState('');
  const [rrEmailsByPerson, setRrEmailsByPerson] = useState<Record<string, RocketReachEmailEntry[]>>({});
  const [sentOverrides, setSentOverrides] = useState<Record<string, string>>({});
  const enrichSeqRef = useRef(0);
  const [manual, setManual] = useState<ApplicationOutreachContact>(blankContact);
  const [manualOpen, setManualOpen] = useState(false);
  const [browserSelection, setBrowserSelection] = useState<ApplicationOutreachBrowserSelection | null>(null);
  const [browserEmail, setBrowserEmail] = useState('');
  const dismissedSelection = useRef('');
  const [descriptionRevision, setDescriptionRevision] = useState(0);
  const [selectedProfile, setSelectedProfile] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const working = useRef(false);
  const restoredForUser = useRef('');

  // Persist unsent Career Outreach state across accidental refreshes or Gmail OAuth return.
  useEffect(() => {
    if (!userId || restoredForUser.current === userId) return;
    restoredForUser.current = userId;
    try {
      const raw = window.sessionStorage.getItem(`jobspirit_career_outreach_${userId}`);
      if (raw) {
        const saved = JSON.parse(raw) as {
          careerUrl?: string;
          posting?: ApplicationOutreachPosting;
          companyDomain?: string;
          contacts?: ApplicationOutreachContact[];
          alternates?: ApplicationOutreachContact[];
          altReferrals?: ApplicationOutreachContact[];
          scannedPeople?: CareerScannedPerson[];
          companyCandidates?: CareerCompanyCandidate[];
          enrichment?: CareerEmailEnrichmentResult | null;
          aiPlan?: CareerOutreachPlan | null;
          rrEmailsByPerson?: Record<string, RocketReachEmailEntry[]>;
          sentOverrides?: Record<string, string>;
        };
        if (saved.careerUrl) setCareerUrl(saved.careerUrl);
        if (saved.posting?.company) {
          setPosting(saved.posting);
          setHasScanned(true);
        }
        if (saved.companyDomain) setCompanyDomain(saved.companyDomain);
        const dropBadEmail = <T extends { workEmail?: string }>(item: T): T =>
          item.workEmail && !emailValid(item.workEmail) ? { ...item, workEmail: undefined, emailStatus: undefined } : item;
        if (Array.isArray(saved.contacts) && saved.contacts.length) setContacts(saved.contacts.map(dropBadEmail));
        if (Array.isArray(saved.alternates)) setAlternates(saved.alternates.map(dropBadEmail));
        if (Array.isArray(saved.altReferrals)) setAltReferrals(saved.altReferrals.map(dropBadEmail));
        if (Array.isArray(saved.scannedPeople)) setScannedPeople(saved.scannedPeople.map(dropBadEmail));
        if (Array.isArray(saved.companyCandidates)) setCompanyCandidates(saved.companyCandidates);
        if (saved.enrichment) setEnrichment(saved.enrichment);
        if (saved.aiPlan) setAiPlan(saved.aiPlan);
        if (saved.rrEmailsByPerson) {
          const cleanedRr: Record<string, RocketReachEmailEntry[]> = {};
          for (const [k, list] of Object.entries(saved.rrEmailsByPerson)) {
            const validList = list.filter((e) => emailValid(e.email));
            if (validList.length) cleanedRr[k] = validList;
          }
          setRrEmailsByPerson(cleanedRr);
        }
        if (saved.sentOverrides) setSentOverrides(saved.sentOverrides);
      }
    } catch {
      /* ignore corrupt storage */
    }
    try {
      const params = new URLSearchParams(window.location.search);
      const gmailEvent = params.get('gmail');
      if (gmailEvent === 'connected') {
        const email = params.get('email') || '';
        setNotice(`Gmail connected${email ? ` (${email})` : ''} — ready to send emails & summary in 1 click!`);
        void qc.invalidateQueries({ queryKey: ['gmail-status'] });
        window.history.replaceState({}, '', window.location.pathname);
      } else if (gmailEvent === 'error') {
        setError(`Gmail connect failed: ${params.get('reason') || 'Please try again.'}`);
        window.history.replaceState({}, '', window.location.pathname);
      }
    } catch {
      /* ignore */
    }
  }, [userId, qc]);

  useEffect(() => {
    if (!userId || !hasScanned || !posting.company) return;
    try {
      window.sessionStorage.setItem(
        `jobspirit_career_outreach_${userId}`,
        JSON.stringify({
          careerUrl,
          posting,
          companyDomain,
          contacts,
          alternates,
          altReferrals,
          scannedPeople,
          companyCandidates,
          enrichment,
          aiPlan,
          rrEmailsByPerson,
          sentOverrides,
        }),
      );
    } catch {
      /* ignore storage quota */
    }
  }, [
    userId,
    hasScanned,
    careerUrl,
    posting,
    companyDomain,
    contacts,
    alternates,
    altReferrals,
    scannedPeople,
    companyCandidates,
    enrichment,
    aiPlan,
    rrEmailsByPerson,
    sentOverrides,
  ]);

  const connectGmailHere = () =>
    run('Starting Gmail connect…', async () => {
      const res = await apiFetch<{ url: string }>('/outreach/gmail/auth-url?returnTo=/outreach/application');
      if (!res?.url) throw new Error('Could not get Google sign-in link.');
      window.location.assign(res.url);
    });

  const profiles = useQuery({ queryKey: ['profiles'], queryFn: () => apiFetch<CandidateProfileDto[]>('/profiles') });
  const gmail = useQuery({ queryKey: ['gmail-status'], queryFn: () => apiFetch<GmailStatus>('/outreach/gmail/status') });
  const templates = useQuery({ queryKey: ['outreach-templates'], queryFn: () => apiFetch<Template[]>('/outreach/templates') });
  const history = useQuery({
    queryKey: ['outreach-history'],
    queryFn: () =>
      apiFetch<{ items: Array<{ recipientEmail?: string | null; status: string; sentAt?: string | null; subject?: string | null }> }>(
        '/outreach/history?limit=100',
      ),
    staleTime: 60_000,
  });
  const sentHistoryByEmail = useMemo(() => {
    const map = new Map<string, { sentAt: string; subject: string }>();
    for (const row of history.data?.items ?? []) {
      if (row.status !== 'SENT' || !row.recipientEmail) continue;
      const k = row.recipientEmail.trim().toLowerCase();
      if (!map.has(k)) map.set(k, { sentAt: row.sentAt || '', subject: row.subject || '' });
    }
    return map;
  }, [history.data]);
  const starterTemplates = useQuery({
    queryKey: ['outreach-starter-templates'],
    queryFn: () => apiFetch<Template[]>('/outreach/starter-templates'),
    staleTime: 60 * 60 * 1000,
  });

  const profileId = selectedProfile || profiles.data?.find((p) => p.isDefault)?.id || profiles.data?.[0]?.id || '';
  const confirmed = Boolean(posting.company.trim() && posting.role.trim());
  const companyLinkedinUrl = safeHref(posting.companyLinkedin || enrichment?.companyLinkedin);
  const companyWebsiteUrl = safeHref(
    posting.companyWebsite ||
      enrichment?.websiteUrl ||
      (companyDomain.trim() ? `https://${companyDomain.trim().replace(/^https?:\/\//i, '')}` : ''),
  );
  const companyPeopleUrl = companyLinkedinUrl ? `${companyLinkedinUrl.replace(/\/+$/, '')}/people/` : '';

  const record = useCallback((title: string, detail: string, needsAttention = false) => {
    const id = ++nextEvent.current;
    setActivity((events) => [...events, { id, title, detail, needsAttention }].slice(-30));
  }, []);

  const handleSnapshot = useCallback((contactId: string, snap: ContactDraftSnapshot) => {
    setDraftSnapshots((prev) => {
      const cur = prev[contactId];
      if (
        cur &&
        cur.address === snap.address &&
        cur.subject === snap.subject &&
        cur.body === snap.body &&
        cur.attach === snap.attach &&
        cur.resumeId === snap.resumeId &&
        cur.sentTo === snap.sentTo
      ) {
        return prev;
      }
      return { ...prev, [contactId]: snap };
    });
  }, []);

  useEffect(() => {
    setBrowserSelection(null);
    dismissedSelection.current = '';
    if (!userId) return;
    let active = true;
    let newest = 0;
    const refresh = () => {
      const request = ++newest;
      void readOutreachContactSelection(userId)
        .then((pending) => {
          if (!active || request !== newest || !pending || pending.id === dismissedSelection.current) return;
          setBrowserSelection((current) => (current?.id === pending.id ? current : pending));
        })
        .catch(() => undefined);
    };
    const unsubscribe = subscribeOutreachContactSelection(refresh);
    refresh();
    return () => {
      active = false;
      unsubscribe();
    };
  }, [userId]);

  useEffect(() => {
    setBrowserEmail(browserSelection?.workEmails.length === 1 ? browserSelection.workEmails[0] : '');
  }, [browserSelection]);

  const dismissBrowserContact = () => {
    if (!browserSelection || !userId) return;
    dismissedSelection.current = browserSelection.id;
    void dismissOutreachContactSelection(userId, browserSelection.id).catch(() => undefined);
    setBrowserSelection(null);
  };

  const reviewBrowserContact = () => {
    if (!browserSelection) return;
    setManual({
      ...blankContact,
      name: browserSelection.name ?? '',
      title: browserSelection.title ?? '',
      workEmail: browserEmail,
      linkedinUrl: browserSelection.linkedinUrl,
      source: browserSelection.source === 'RocketReach' ? 'RocketReach tab' : 'LinkedIn tab',
    });
    setManualOpen(true);
    setNotice('Check the contact details below and choose Hiring or Referral.');
    record(
      'Contact selected in Chrome',
      `${browserSelection.name || 'Selected contact'} from ${browserSelection.source} is ready to review.`,
    );
    dismissBrowserContact();
  };

  const run = async (label: string, action: () => Promise<void>) => {
    if (working.current) return;
    working.current = true;
    setBusy(label);
    setNotice('');
    setError('');
    try {
      await action();
    } catch (e) {
      const detail = describeError(e);
      setError(detail);
      record('Needs attention', detail, true);
    } finally {
      working.current = false;
      setBusy('');
    }
  };

  const enrichEmails = async (opts?: {
    postingOverride?: ApplicationOutreachPosting;
    contactsOverride?: ApplicationOutreachContact[];
    domainOverride?: string;
    websiteOverride?: string;
  }): Promise<CareerEmailEnrichmentResult | null> => {
    const activePosting = opts?.postingOverride ?? posting;
    if (!activePosting.company.trim()) return null;
    const seq = ++enrichSeqRef.current;
    const activeContacts = opts?.contactsOverride ?? contacts;
    const res = await apiFetch<CareerEmailEnrichmentResult>('/outreach/application/find-emails', {
      method: 'POST',
      body: JSON.stringify({
        company: activePosting.company,
        postingUrl: activePosting.url || undefined,
        description: activePosting.description?.slice(0, 6000) || undefined,
        websiteUrl: opts?.websiteOverride || activePosting.companyWebsite || undefined,
        companyDomain: opts?.domainOverride || companyDomain.trim() || activePosting.companyDomain || undefined,
        includePublicFounders: true,
        contacts: activeContacts.map((c) => ({
          name: c.name,
          title: c.title,
          track: c.track,
          workEmail: c.workEmail,
        })),
      }),
    }).catch(() => null);
    if (!res || seq !== enrichSeqRef.current) return null;
    setEnrichment(res);
    if (res.domain || res.websiteUrl || res.companyLinkedin) {
      if (res.domain) setCompanyDomain(res.domain);
      setPosting((curr) => ({
        ...curr,
        companyDomain: res.domain || curr.companyDomain,
        companyWebsite: res.websiteUrl || curr.companyWebsite,
        companyLinkedin: curr.companyLinkedin || res.companyLinkedin,
      }));
    }
    if (res.results.length && activeContacts.length) {
      const byName = new Map(res.results.map((r) => [normName(r.name), r]));
      const applyResult = (c: ApplicationOutreachContact): ApplicationOutreachContact => {
        const hit = byName.get(normName(c.name));
        if (!hit) return c;
        const keepExisting = Boolean(c.workEmail && hit.status !== 'verified' && hit.status !== 'published');
        return {
          ...c,
          workEmail: keepExisting ? c.workEmail : hit.email || c.workEmail,
          emailStatus: hit.status,
          emailEvidence: hit.evidence,
          emailAlternates: hit.alternates,
          emailConfidence: hit.confidence,
        };
      };
      setContacts((curr) => curr.map(applyResult));
      setAlternates((curr) => curr.map(applyResult));
      setAltReferrals((curr) => curr.map(applyResult));
    }
    let autoLoaded = 0;
    if (activeContacts.length === 0) {
      const autoContacts: ApplicationOutreachContact[] = [];
      const goodFounders = res.publicFounders.filter((f) => f.email && (f.emailStatus === 'verified' || f.emailStatus === 'published'));
      const fallbackFounders = goodFounders.length ? goodFounders : res.publicFounders.filter((f) => f.email);
      for (const f of fallbackFounders.slice(0, 2)) {
        autoContacts.push({
          id: `founder-${f.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24)}`,
          name: f.name,
          title: f.title || 'Founder',
          track: 'HIRING',
          workEmail: f.email,
          emailStatus: f.emailStatus,
          emailEvidence: f.emailEvidence,
          emailAlternates: f.emailAlternates,
          emailConfidence: f.emailConfidence,
          source: 'Company website',
          reason: 'CEO / Founder',
        });
      }
      if (autoContacts.length < 2) {
        const goodInboxes = res.companyInboxes.filter((i) => i.status === 'verified' || i.status === 'published');
        const inboxPool = goodInboxes.length ? goodInboxes : res.companyInboxes;
        for (const inbox of inboxPool) {
          if (autoContacts.length >= 2) break;
          if (autoContacts.some((c) => c.workEmail?.toLowerCase() === inbox.email.toLowerCase())) continue;
          autoContacts.push({
            id: `inbox-${inbox.email.replace(/[^a-z0-9]+/g, '-').slice(0, 28)}`,
            name: `${activePosting.company} ${inbox.label.replace(/\s*\(.*\)\s*$/, '')}`,
            title: inbox.label.replace(/\s*\(.*\)\s*$/, ''),
            track: 'HIRING',
            workEmail: inbox.email,
            emailStatus: inbox.status,
            emailEvidence: inbox.sourceUrl ? `Published on ${inbox.sourceUrl}` : `Verified inbox on ${res.domain || activePosting.companyDomain}`,
            emailConfidence: inbox.confidence,
            source: 'Company website',
            reason: 'Direct company inbox',
          });
        }
      }
      if (autoContacts.length) {
        autoLoaded = autoContacts.length;
        setContacts((curr) => (curr.length === 0 ? autoContacts : curr));
        setDraftSnapshots({});
        setSentOverrides({});
      }
    }
    const verifiedCount =
      res.results.filter((r) => r.status === 'verified' || r.status === 'published').length +
      res.publicFounders.filter((f) => f.emailStatus === 'verified' || f.emailStatus === 'published').length;
    record(
      res.domain ? `Email discovery · ${res.domain}` : 'Email domain needed',
      res.domain
        ? `${verifiedCount} verified/published person email(s) · ${res.companyInboxes.length} inbox(es)${res.companyLinkedin ? ' · LinkedIn matched' : ''}${autoLoaded ? ` · ${autoLoaded} ready to email` : ''}.`
        : res.notes[0] || 'Enter the company domain to verify emails.',
      !res.domain,
    );
    return res;
  };

  const findAndVerifyEmails = () =>
    run('Discovering domain & verifying work emails…', async () => {
      const res = await enrichEmails();
      if (!res) throw new Error('Could not run email verification right now.');
      if (!res.domain) {
        setNotice(res.notes[0] || 'Enter the company domain (e.g. getlokalapp.com) and try again.');
        return;
      }
      setNotice(
        `Checked ${res.domain}: ${res.publicFounders.length} founder(s), ${res.companyInboxes.length} inbox(es)${res.pattern ? `, pattern ${res.pattern}` : ''}.`,
      );
    });

  /** Explicitly runs natural Google -> RocketReach profile -> Work Email cell -> Get Contact Info drawer and grabs ALL unlocked emails. */
  const grabEmailFromRocketReach = async (person: {
    name?: string;
    roleQuery?: string;
    slotLabel?: string;
    title?: string;
    track?: 'HIRING' | 'REFERRAL';
    id?: string;
    linkedinUrl?: string;
    useGoogleLinkedInFirst?: boolean;
  }) => {
    const label = person.name?.trim() || person.roleQuery?.trim() || '';
    if (!userId || !posting.company.trim() || !label || grabbingKey) return;
    const gKey = person.id || (person.name ? normName(person.name) : `slot:${person.roleQuery}`);
    setGrabbingKey(gKey);
    setError('');
    setNotice(
      person.useGoogleLinkedInFirst && person.roleQuery
        ? `Step 1: Google "${posting.company} ${person.roleQuery} linkedin" → Step 2: RocketReach email…`
        : `Searching Google ("${posting.company} ${label} rocketreach") & opening RocketReach in Chrome…`,
    );
    try {
      const ownEmails = [user?.email, gmail.data?.email]
        .filter((e): e is string => Boolean(e))
        .map((e) => e.trim().toLowerCase());
      const res =
        person.useGoogleLinkedInFirst && person.roleQuery
          ? await findLeadershipContactViaExtension(userId, {
              roleQuery: person.roleQuery.trim(),
              company: posting.company,
              companyDomain: companyDomain.trim() || posting.companyDomain || enrichment?.domain,
              excludeEmails: ownEmails,
            })
          : await fetchRocketReachEmailViaExtension(userId, {
              name: person.name?.trim() || undefined,
              roleQuery: person.roleQuery?.trim() || undefined,
              company: posting.company,
              companyDomain: companyDomain.trim() || posting.companyDomain || enrichment?.domain,
              excludeEmails: ownEmails,
            });
      if (res.emailFormat && !enrichment?.pattern) {
        setEnrichment((curr) => (curr ? { ...curr, pattern: res.emailFormat } : curr));
      }
      const fallbackType: 'personal' | 'work' = res.email && /@(gmail|yahoo|outlook|hotmail|icloud|proton)\./i.test(res.email) ? 'personal' : 'work';
      const unlockedList: RocketReachEmailEntry[] = (
        res.allEmails?.length
          ? res.allEmails
          : res.email
            ? [{ email: res.email, type: fallbackType }]
            : []
      ).filter((e) => !ownEmails.includes(e.email.trim().toLowerCase()) && emailValid(e.email));
      const primaryWork = unlockedList.find((e) => e.type === 'work')?.email || unlockedList[0]?.email;
      const resolvedName = person.name?.trim() || res.name?.trim() || (primaryWork ? primaryWork.split('@')[0] : label);
      const resolvedTitle = person.title?.trim() || res.title?.trim() || person.slotLabel || person.roleQuery || 'RocketReach contact';

      if (!res.ok || (!primaryWork && !res.linkedinUrl)) {
        const msg = res.message || `No unlocked email or LinkedIn profile found for ${label}.`;
        setNotice(msg);
        record(
          res.authState === 'NEEDS_LOGIN' || res.authState === 'NEEDS_VERIFICATION' ? 'RocketReach paused' : 'Leadership lookup',
          msg,
          res.authState === 'NEEDS_LOGIN' || res.authState === 'NEEDS_VERIFICATION',
        );
        return { stopBatch: res.authState === 'NEEDS_LOGIN' || res.authState === 'NEEDS_VERIFICATION' || res.authState === 'LIMIT_REACHED' };
      }

      // If Google LinkedIn found a profile but RocketReach had no unlocked email yet, save the LinkedIn profile cleanly so the user can Connect immediately!
      if (!primaryWork && res.linkedinUrl) {
        const liName = res.name?.trim() || label;
        const liTitle = res.title?.trim() || person.slotLabel || person.roleQuery || 'Leadership';
        setScannedPeople((curr) =>
          curr.some((sp) => normName(sp.name) === normName(liName))
            ? curr.map((sp) => (normName(sp.name) === normName(liName) ? { ...sp, linkedinUrl: sp.linkedinUrl || res.linkedinUrl } : sp))
            : [...curr, { name: liName, title: liTitle, company: res.company || posting.company, linkedinUrl: res.linkedinUrl, source: 'LinkedIn tab' }],
        );
        setNotice(`Found ${liName} on LinkedIn (${res.linkedinUrl}) — no unlocked email yet.`);
        record('LinkedIn profile found', `${liName} · ${liTitle} (${res.linkedinUrl})`);
        return { stopBatch: false };
      }

      // AI-evaluate whether this RocketReach profile actually belongs to the target company & assign the accurate role tag!
      let aiTagReason = person.slotLabel || slotBadgeLabel({ title: resolvedTitle, track: person.track ?? 'HIRING' });
      let aiTrack: 'HIRING' | 'REFERRAL' = person.track ?? 'HIRING';
      let aiBadgeNote = '';
      try {
        const targetSlot =
          person.roleQuery === 'CEO'
            ? 'CEO'
            : person.roleQuery === 'CTO'
              ? 'CTO'
              : person.roleQuery === 'HR'
                ? 'HR'
                : person.roleQuery === 'Hiring Manager'
                  ? 'HM'
                  : undefined;
        const ev = await apiFetch<CareerContactEvaluation>('/outreach/application/evaluate-contact', {
          method: 'POST',
          body: JSON.stringify({
            company: posting.company,
            role: posting.role,
            companyDomain: companyDomain.trim() || posting.companyDomain || enrichment?.domain,
            targetSlot,
            candidateName: resolvedName,
            candidateTitle: resolvedTitle,
            candidateCompany: res.company,
            candidateEmail: primaryWork,
          }),
        });
        if (!ev.isRightCompany || ev.tag === 'WRONG') {
          const skipMsg = `Skipped ${resolvedName}${res.company ? ` (${res.company})` : ''} — ${ev.usedAi ? 'AI' : 'check'} flagged wrong match: ${ev.reason}`;
          setNotice(skipMsg);
          record('AI rejected wrong contact', skipMsg, true);
          return { stopBatch: false };
        }
        aiTagReason =
          ev.tag === 'CEO'
            ? 'CEO / Founder'
            : ev.tag === 'CTO'
              ? 'CTO / Eng Lead'
              : ev.tag === 'HM'
                ? 'Hiring Manager'
                : ev.tag === 'HR'
                  ? 'HR / Tech HR'
                  : 'Referral';
        aiTrack = ev.tag === 'REFERRAL' ? 'REFERRAL' : 'HIRING';
        aiBadgeNote = ` · ${ev.usedAi ? 'AI verified' : 'Verified'} ${aiTagReason}`;
      } catch {
        /* keep deterministic slot label if evaluation endpoint unreachable */
      }

      // Save ALL emails returned by RocketReach (work + personal!) keyed by person
      setRrEmailsByPerson((prev) => {
        const k = normName(resolvedName);
        const merged = new Map<string, RocketReachEmailEntry>();
        for (const item of [...(prev[k] ?? []), ...unlockedList]) {
          merged.set(item.email.toLowerCase(), item);
        }
        return { ...prev, [k]: Array.from(merged.values()) };
      });

      // Validate the primary email honestly right away
      let checkedStatus: CareerEmailStatus = 'published';
      let checkedEvidence = `Grabbed from RocketReach${res.profileUrl ? ` (${res.profileUrl})` : ''}${aiBadgeNote}`;
      let checkedConfidence = 75;
      try {
        const check = await apiFetch<{
          email: string;
          status: CareerEmailStatus;
          confidence: number;
          evidence: string;
        }>('/outreach/application/validate-email', {
          method: 'POST',
          body: JSON.stringify({ email: primaryWork }),
        });
        checkedStatus = check.status;
        checkedEvidence = `${check.evidence} · RocketReach${aiBadgeNote}`;
        checkedConfidence = check.confidence;
      } catch {
        /* keep RocketReach published status */
      }

      const altEmailStrings = unlockedList.map((e) => e.email).filter((e) => e.toLowerCase() !== primaryWork.toLowerCase());
      const patchPerson = (c: ApplicationOutreachContact): ApplicationOutreachContact =>
        normName(c.name) === normName(resolvedName) || (person.id && c.id === person.id)
          ? {
              ...c,
              workEmail: primaryWork,
              emailStatus: checkedStatus,
              emailEvidence: checkedEvidence,
              emailConfidence: checkedConfidence,
              emailAlternates: Array.from(new Set([...(c.emailAlternates ?? []), ...altEmailStrings])),
              linkedinUrl: c.linkedinUrl || res.linkedinUrl || person.linkedinUrl,
              source: 'RocketReach tab',
              reason: aiTagReason,
            }
          : c;

      const existsInContacts = contacts.some((c) => normName(c.name) === normName(resolvedName));
      const existsInAlts = [...alternates, ...altReferrals].some((c) => normName(c.name) === normName(resolvedName));
      setContacts((curr) => curr.map(patchPerson));
      setAlternates((curr) => curr.map(patchPerson));
      setAltReferrals((curr) => curr.map(patchPerson));
      setScannedPeople((curr) => {
        const has = curr.some((sp) => normName(sp.name) === normName(resolvedName));
        if (has) {
          return curr.map((sp) =>
            normName(sp.name) === normName(resolvedName)
              ? { ...sp, workEmail: primaryWork, linkedinUrl: sp.linkedinUrl || res.linkedinUrl }
              : sp,
          );
        }
        return [
          ...curr,
          {
            name: resolvedName,
            title: resolvedTitle,
            company: res.company || posting.company,
            workEmail: primaryWork,
            linkedinUrl: res.linkedinUrl || person.linkedinUrl,
            source: 'RocketReach tab',
          },
        ];
      });
      setEnrichment((curr) =>
        curr
          ? {
              ...curr,
              publicFounders: curr.publicFounders.map((f) =>
                normName(f.name) === normName(resolvedName)
                  ? {
                      ...f,
                      email: primaryWork,
                      emailStatus: checkedStatus,
                      emailEvidence: checkedEvidence,
                      emailConfidence: checkedConfidence,
                    }
                  : f,
              ),
            }
          : curr,
      );
      if (!existsInContacts && !existsInAlts) {
        const max = aiTrack === 'HIRING' ? 4 : 2;
        const newContact: ApplicationOutreachContact = {
          id: `rr-${resolvedName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24)}`,
          name: resolvedName,
          title: resolvedTitle,
          track: aiTrack,
          workEmail: primaryWork,
          emailStatus: checkedStatus,
          emailEvidence: checkedEvidence,
          emailAlternates: altEmailStrings,
          emailConfidence: checkedConfidence,
          linkedinUrl: res.linkedinUrl || person.linkedinUrl,
          source: 'RocketReach tab',
          reason: aiTagReason,
        };
        if (contacts.filter((c) => c.track === aiTrack).length < max) {
          setContacts((curr) => [...curr, newContact]);
        } else if (aiTrack === 'HIRING') {
          setAlternates((curr) => [...curr, newContact]);
        } else {
          setAltReferrals((curr) => [...curr, newContact]);
        }
      }
      setNotice(
        `Grabbed ${unlockedList.length} email${unlockedList.length === 1 ? '' : 's'} for ${resolvedName} [${aiTagReason}]: ${unlockedList.map((e) => e.email).join(', ')}`,
      );
      record('RocketReach emails grabbed', `${resolvedName} [${aiTagReason}] → ${unlockedList.map((e) => `${e.email} (${e.type})`).join(', ')}`);
      return { stopBatch: false };
    } catch (e) {
      const msg = describeError(e);
      setError(msg);
      record('RocketReach lookup failed', msg, true);
      return { stopBatch: false };
    } finally {
      setGrabbingKey('');
    }
  };

  const grabAllMissingLeadership = async () => {
    if (!userId || !confirmed || grabbingKey) return;
    const targets = leadershipSlots.filter((s) => !s.match?.workEmail || !s.match?.linkedinUrl);
    if (!targets.length) {
      setNotice('All 4 leadership slots (CEO, CTO, Hiring Manager, HR) already have LinkedIn + email!');
      return;
    }
    for (const slot of targets) {
      const result = await grabEmailFromRocketReach({
        name: slot.match?.name,
        roleQuery: slot.match ? undefined : slot.rrQuery,
        slotLabel: slot.label,
        title: slot.match?.title,
        track: 'HIRING',
        id: slot.match?.id,
        linkedinUrl: slot.match?.linkedinUrl,
        useGoogleLinkedInFirst: !slot.match?.linkedinUrl,
      });
      if (result?.stopBatch) break;
    }
  };

  const quickConnectOnLinkedIn = async (person: { name: string; title?: string; linkedinUrl?: string }) => {
    if (!userId || !person.linkedinUrl) return;
    const first = person.name.split(/\s+/)[0] || person.name;
    const note = `Hi ${first}, saw your work at ${posting.company}. I'm interested in the ${posting.role} role and would love to connect!`.slice(0, 200);
    setNotice(`Opening ${person.name} on LinkedIn & typing connection note (review & click Send)…`);
    try {
      const res = await composeLinkedInViaExtension(userId, person.linkedinUrl, note);
      if (res.ok) {
        setNotice(`Connection note typed for ${person.name} — review it on LinkedIn and click Send.`);
        record('LinkedIn note typed', `${person.name} · Waiting for your Send click`);
      } else {
        await navigator.clipboard?.writeText(note).catch(() => undefined);
        setNotice(res.reason || 'Note copied — paste it into LinkedIn.');
      }
    } catch (err) {
      setError(describeError(err));
    }
  };

  const addPersonToDrafts = (person: {
    id?: string;
    name: string;
    title: string;
    track: 'HIRING' | 'REFERRAL';
    workEmail?: string;
    emailStatus?: CareerEmailStatus;
    emailEvidence?: string;
    emailAlternates?: string[];
    linkedinUrl?: string;
    source?: ApplicationOutreachContact['source'];
    reason?: string;
  }) => {
    setError('');
    if (contacts.some((c) => normName(c.name) === normName(person.name))) {
      setNotice(`${person.name} is already in your drafts below.`);
      return;
    }
    const max = person.track === 'HIRING' ? 4 : 2;
    const currentInTrack = contacts.filter((c) => c.track === person.track);
    const contactObj: ApplicationOutreachContact = {
      id: person.id || `pick-${person.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24)}`,
      name: person.name,
      title: person.title || (person.track === 'HIRING' ? 'Hiring contact' : 'Team member'),
      track: person.track,
      workEmail: person.workEmail,
      emailStatus: person.emailStatus,
      emailEvidence: person.emailEvidence,
      emailAlternates: person.emailAlternates,
      linkedinUrl: person.linkedinUrl,
      source: person.source || 'LinkedIn tab',
      reason: person.reason || slotBadgeLabel({ title: person.title, track: person.track }),
    };
    if (currentInTrack.length >= max) {
      // Swap out the last slot cleanly (preferring to keep verified contacts!)
      const evictCandidate = [...currentInTrack].reverse().find((c) => !c.workEmail) || currentInTrack[currentInTrack.length - 1];
      setContacts((curr) => [...curr.filter((c) => c.id !== evictCandidate.id), contactObj]);
      if (person.track === 'HIRING') {
        setAlternates((curr) => [...curr.filter((a) => normName(a.name) !== normName(person.name)), evictCandidate]);
      } else {
        setAltReferrals((curr) => [...curr.filter((a) => normName(a.name) !== normName(person.name)), evictCandidate]);
      }
      setNotice(`Added ${person.name} to drafts (moved ${evictCandidate.name} to alternates).`);
    } else {
      setContacts((curr) => [...curr, contactObj]);
      if (person.track === 'HIRING') setAlternates((curr) => curr.filter((a) => normName(a.name) !== normName(person.name)));
      else setAltReferrals((curr) => curr.filter((a) => normName(a.name) !== normName(person.name)));
      setNotice(`Added ${person.name} to personalized drafts below.`);
    }
    record('Added to drafts', `${person.name}${person.workEmail ? ` · ${person.workEmail}` : ''}`);
  };

  const addFounderContact = (founder: CareerPublicFounder) =>
    addPersonToDrafts({
      id: `founder-${founder.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24)}`,
      name: founder.name,
      title: founder.title || 'Founder',
      track: 'HIRING',
      workEmail: founder.email,
      emailStatus: founder.emailStatus,
      emailEvidence: founder.emailEvidence,
      emailAlternates: founder.emailAlternates,
      source: 'Company website',
      reason: 'CEO / Founder',
    });

  const addCompanyInboxContact = (inbox: CareerCompanyInbox) => {
    setError('');
    if (contacts.some((c) => c.workEmail?.toLowerCase() === inbox.email.toLowerCase())) {
      setNotice(`${inbox.email} is already in your drafts below.`);
      return;
    }
    addPersonToDrafts({
      id: `inbox-${inbox.email.replace(/[^a-z0-9]+/g, '-').slice(0, 28)}`,
      name: `${posting.company} ${inbox.label.replace(/\s*\(.*\)\s*$/, '')}`,
      title: inbox.label.replace(/\s*\(.*\)\s*$/, ''),
      track: 'HIRING',
      workEmail: inbox.email,
      emailStatus: inbox.status,
      emailEvidence: inbox.sourceUrl ? `Published on ${inbox.sourceUrl}` : `Company inbox on ${enrichment?.domain || companyDomain}`,
      source: 'Company website',
      reason: 'Direct company inbox',
    });
  };

  const prepareContactSearches = async (role: ApplicationOutreachPosting) => {
    if (!role.company || !role.role) return;
    setBusy('Discovering company website, LinkedIn & verifying emails…');
    record('Contact searches ready', `Checking website, LinkedIn page & emails for ${role.company} · ${role.role}.`);
    await enrichEmails({ postingOverride: role, contactsOverride: [] });
  };

  const prepareRole = async (role: ApplicationOutreachPosting, sourceUrl: string) => {
    let selected = role;
    record('Role selected', role.company ? `${role.role} at ${role.company}.` : role.role);
    if ((!role.description || !role.company) && role.url !== sourceUrl) {
      const detail = await apiFetch<ApplicationOutreachPosting>('/outreach/application/posting', {
        method: 'POST',
        body: JSON.stringify({ url: role.url }),
      }).catch(() => null);
      if (detail) {
        selected = {
          ...role,
          company: role.company || detail.company,
          description: role.description || detail.description,
          companyLinkedin: role.companyLinkedin || detail.companyLinkedin,
        };
        setPosting(selected);
        if (!role.company && selected.company) record('Company identified', selected.company);
        if (detail.description) record('Job description read', 'The role requirements are ready to personalize drafts.');
      }
    }
    if (selected.company) await prepareContactSearches(selected);
    else record('Company needs review', 'Enter the company below to scan contacts.', true);
  };

  const loadCareerPage = () =>
    run('Scanning the public career page…', async () => {
      const input = careerUrl.trim();
      enrichSeqRef.current += 1;
      setExcludedBatchIds([]);
      if (userId) {
        try { window.sessionStorage.removeItem(`jobspirit_career_outreach_${userId}`); } catch { /* ignore */ }
      }
      setActivity([]);
      setHasScanned(true);
      setScan(null);
      setRoleIndex(null);
      setPosting({ ...blankPosting, url: input });
      setContacts([]);
      setAlternates([]);
      setAltReferrals([]);
      setChromeSteps([]);
      setCompanyCandidates([]);
      setScannedPeople([]);
      setAiPlan(null);
      setCompanyDomain('');
      setEnrichment(null);
      setScanPausedForAuth(false);
      setDraftSnapshots({});
      setSentOverrides({});
      setRrEmailsByPerson({});
      setShowBatchConfirm(false);
      const result = await apiFetch<CareerOutreachScan>('/outreach/application/scan', {
        method: 'POST',
        body: JSON.stringify({ url: input }),
      });
      const first = result.roles.length === 1 ? result.roles[0] : null;
      setScan(result);
      setRoleIndex(first ? 0 : null);
      setPosting(first ?? { ...result.posting, role: '' });
      record(
        'Career page read',
        `${result.posting.company || first?.company || 'Company needs review'} · ${new URL(result.posting.url).hostname}`,
      );
      if (result.roles.length > 1) record('Open roles found', `${result.roles.length} roles ready to review.`);
      if (first) await prepareRole(first, result.posting.url);
      if (!result.roles.length) {
        record('Role details needed', 'Enter the company and role below to scan contacts.', true);
      }
    });

  const chooseRole = (index: number) => {
    const role = scan?.roles[index];
    if (!scan || !role) return;
    void run('Loading the selected role…', async () => {
      enrichSeqRef.current += 1;
      setRoleIndex(index);
      setContacts([]);
      setAlternates([]);
      setAltReferrals([]);
      setChromeSteps([]);
      setCompanyCandidates([]);
      setScannedPeople([]);
      setAiPlan(null);
      setCompanyDomain('');
      setEnrichment(null);
      setScanPausedForAuth(false);
      setDraftSnapshots({});
      setSentOverrides({});
      setRrEmailsByPerson({});
      setPosting(role);
      await prepareRole(role, scan.posting.url);
    });
  };

  const requestAiPlan = async (extra?: {
    companyLinkedin?: string;
    candidates?: CareerCompanyCandidate[];
    people?: CareerScannedPerson[];
  }): Promise<CareerOutreachPlan | null> => {
    try {
      const plan = await apiFetch<CareerOutreachPlan>('/outreach/application/plan', {
        method: 'POST',
        body: JSON.stringify({
          company: posting.company,
          role: posting.role,
          description: posting.description?.slice(0, 6000) || undefined,
          companyLinkedin: extra?.companyLinkedin || posting.companyLinkedin || undefined,
          companyCandidates: extra?.candidates?.slice(0, 8),
          scannedPeople: extra?.people?.slice(0, 25),
        }),
      });
      setAiPlan(plan);
      if (plan.companyLinkedin) {
        setPosting((curr) => ({ ...curr, companyLinkedin: curr.companyLinkedin || plan.companyLinkedin }));
      }
      return plan;
    } catch {
      return null;
    }
  };

  const askAiGuide = () =>
    run('Asking AI where to click & who to message…', async () => {
      const plan = await requestAiPlan({ candidates: companyCandidates, people: scannedPeople });
      if (!plan) throw new Error('Could not build AI outreach guide right now.');
      record(plan.usedAi ? 'AI outreach guide ready' : 'Outreach guide ready', plan.summary);
      setNotice('AI Click Guide updated on the right.');
    });

  const autoScanChrome = () =>
    run('Planning search with AI & scanning LinkedIn + RocketReach…', async () => {
      if (!userId) throw new Error('Sign in first.');
      setScanPausedForAuth(false);
      const prePlan = await requestAiPlan({ candidates: companyCandidates, people: scannedPeople });
      const hiringQuery = prePlan?.hiringKeywords?.slice(0, 3).join(' OR ');
      const referralQuery = prePlan?.referralKeywords?.slice(0, 2).join(' ');
      const activeLinkedin = posting.companyLinkedin || enrichment?.companyLinkedin || prePlan?.companyLinkedin;
      const activeWebsite = posting.companyWebsite || enrichment?.websiteUrl;
      const activeDomain = companyDomain.trim() || posting.companyDomain || enrichment?.domain;

      const result = await scanCareerContactsViaExtension(userId, posting.company, posting.role, {
        companyLinkedin: activeLinkedin,
        companyWebsite: activeWebsite,
        companyDomain: activeDomain,
        hiringQuery,
        referralQuery,
      });
      setChromeSteps(result.steps);
      setCompanyCandidates(result.companyCandidates ?? []);
      setScannedPeople(result.scannedPeople ?? []);
      setScanPausedForAuth(Boolean(result.pausedForAuth));
      if (result.companyLinkedin || result.companyWebsite || result.companyDomain) {
        setPosting((curr) => ({
          ...curr,
          companyLinkedin: curr.companyLinkedin || result.companyLinkedin,
          companyWebsite: curr.companyWebsite || result.companyWebsite,
          companyDomain: curr.companyDomain || result.companyDomain,
        }));
        if (result.companyDomain) setCompanyDomain(result.companyDomain);
        if (result.companyLinkedin) {
          record('Company LinkedIn found', `${result.companyLinkedin}${result.companyDomain ? ` · domain ${result.companyDomain}` : ''}`);
        }
      }
      for (const s of result.steps) {
        record(
          s.label,
          s.message || `${s.found} found`,
          s.state === 'NEEDS_LOGIN' || s.state === 'NEEDS_VERIFICATION' || s.state === 'FAILED',
        );
      }

      await requestAiPlan({
        companyLinkedin: result.companyLinkedin || posting.companyLinkedin,
        candidates: result.companyCandidates ?? [],
        people: result.scannedPeople ?? [],
      });

      if (result.contacts.length) {
        setContacts(result.contacts);
        setAlternates(result.alternateHiringContacts);
        setAltReferrals(result.alternateReferralContacts);
        setDraftSnapshots({});
        setSentOverrides({});
        const allScanned = [
          ...result.contacts,
          ...result.alternateHiringContacts,
          ...result.alternateReferralContacts,
        ].slice(0, 30);
        await enrichEmails({
          contactsOverride: allScanned,
          domainOverride: result.companyDomain,
          websiteOverride: result.companyWebsite,
        });
        const hCount = result.contacts.filter((c) => c.track === 'HIRING').length;
        const rCount = result.contacts.filter((c) => c.track === 'REFERRAL').length;
        setNotice(
          result.pausedForAuth
            ? `Found ${hCount} hiring & ${rCount} referral contacts. Complete sign-in/verification in the open tab, then resume.`
            : `Shortlisted ${hCount} hiring (CEO/CTO/HM/HR) & ${rCount} referral contacts and checked their work emails.`,
        );
      } else if (result.pausedForAuth) {
        setNotice('Sign in or complete the verification check in the open Chrome tab, then click Resume Auto-scan.');
      } else {
        await enrichEmails({
          contactsOverride: [],
          domainOverride: result.companyDomain,
          websiteOverride: result.companyWebsite,
        });
        setNotice('Pick the exact company LinkedIn page on the right or click Grab RR on any leadership slot.');
      }
    });

  const findContactsApi = () =>
    run('Finding contacts via RocketReach API…', async () => {
      const result = await apiFetch<ApplicationOutreachDiscovery>('/outreach/application/contacts', {
        method: 'POST',
        body: JSON.stringify({ apiKey: key, company: posting.company, role: posting.role }),
      });
      setContacts(result.contacts);
      setAlternates(result.alternateHiringContacts);
      setAltReferrals(result.alternateReferralContacts ?? []);
      setDraftSnapshots({});
      setSentOverrides({});
      setPosting((current) => ({ ...current, companyLinkedin: current.companyLinkedin || result.companyLinkedin }));
      if (result.contacts.length) {
        const allApi = [
          ...result.contacts,
          ...result.alternateHiringContacts,
          ...(result.alternateReferralContacts ?? []),
        ].slice(0, 30);
        await enrichEmails({ contactsOverride: allApi });
      }
      setNotice(
        result.contacts.length
          ? 'Review the leadership slots & drafts below.'
          : 'No matching contacts were found. Try Auto-Scan Chrome or add someone manually.',
      );
      record(
        'RocketReach API complete',
        result.contacts.length ? `${result.contacts.length} shortlisted contacts.` : 'No matching contacts returned.',
        !result.contacts.length,
      );
    });

  const openSearchTabs = () =>
    run('Opening contact searches in Chrome…', async () => {
      if (!userId) return;
      const { opened } = await openOutreachContactSearches(userId, posting.company, posting.role);
      if (!opened) throw new Error('Chrome could not open the search tabs. Use the individual links instead.');
      setNotice(`Opened ${opened} contact search ${opened === 1 ? 'tab' : 'tabs'}.`);
      record('Chrome searches opened', `${opened} search ${opened === 1 ? 'tab' : 'tabs'} for ${posting.company}.`);
    });

  const addContact = () => {
    const name = manual.name.trim();
    const title = manual.title.trim();
    const email = manual.workEmail?.trim().toLowerCase();
    setError('');
    if (!name || !title || (email && !emailValid(email))) {
      setError('Enter the contact’s name and role, and check their work email.');
      return;
    }
    if (
      contacts.some(
        (item) =>
          (email && item.workEmail?.toLowerCase() === email) ||
          (normName(item.name) === normName(name) && normName(item.title) === normName(title)),
      )
    ) {
      setError('This contact is already in the shortlist.');
      return;
    }
    const max = manual.track === 'HIRING' ? 4 : 2;
    if (contacts.filter((item) => item.track === manual.track).length >= max) {
      setError(`Remove one ${manual.track === 'HIRING' ? 'hiring' : 'referral'} contact before adding another (max ${max}).`);
      return;
    }
    const linkedinUrl = safeHref(manual.linkedinUrl);
    if (
      manual.linkedinUrl?.trim() &&
      (!linkedinUrl || !/^https:\/\/(?:[a-z0-9-]+\.)?linkedin\.com\/in\/[\w%-]+/i.test(linkedinUrl))
    ) {
      setError('Enter a valid LinkedIn profile URL (https://www.linkedin.com/in/...).');
      return;
    }
    setContacts([
      ...contacts,
      {
        ...manual,
        id: `manual-${crypto.randomUUID()}`,
        name,
        title,
        workEmail: email,
        linkedinUrl,
        source: manual.source || 'Manual',
      },
    ]);
    setManual(blankContact);
    record('Contact added', `${name} · ${manual.track === 'HIRING' ? 'Hiring contact' : 'Referral contact'}`);
  };

  const editPosting = (field: 'company' | 'role' | 'description', value: string) => {
    setPosting((prev) => ({
      ...prev,
      [field]: value,
      ...(field === 'company' ? { companyLinkedin: undefined, companyWebsite: undefined, companyDomain: undefined } : {}),
    }));
    if (field === 'description') setDescriptionRevision((r) => r + 1);
    else {
      if (field === 'company') {
        enrichSeqRef.current += 1;
        setCompanyDomain('');
        setEnrichment(null);
        setAiPlan(null);
      }
      setContacts([]);
      setAlternates([]);
      setAltReferrals([]);
      setScannedPeople([]);
      setChromeSteps([]);
      setDraftSnapshots({});
      setSentOverrides({});
    }
  };

  const swapContact = (track: 'HIRING' | 'REFERRAL', id: string) => {
    const pool = track === 'HIRING' ? alternates : altReferrals;
    const replacement = pool.find((c) => c.id === id);
    if (!replacement) return;
    addPersonToDrafts({ ...replacement, track });
  };

  // Deduplicated directory of every contact discovered (for Emails panel & LinkedIn panel)
  const unifiedPeople = useMemo<UnifiedPersonRow[]>(() => {
    const map = new Map<string, UnifiedPersonRow>();
    const upsert = (row: UnifiedPersonRow) => {
      const existing = map.get(row.key);
      if (!existing) {
        map.set(row.key, row);
        return;
      }
      const preferNewEmail =
        row.workEmail &&
        (!existing.workEmail ||
          ((row.emailStatus === 'verified' || row.emailStatus === 'published') &&
            existing.emailStatus !== 'verified' &&
            existing.emailStatus !== 'published'));
      map.set(row.key, {
        ...existing,
        id: existing.inDrafts ? existing.id : row.inDrafts ? row.id : existing.id || row.id,
        title: existing.title.length >= row.title.length ? existing.title : row.title,
        workEmail: preferNewEmail ? row.workEmail : existing.workEmail || row.workEmail,
        emailStatus: preferNewEmail ? row.emailStatus : existing.emailStatus || row.emailStatus,
        emailEvidence: preferNewEmail ? row.emailEvidence : existing.emailEvidence || row.emailEvidence,
        emailAlternates: existing.emailAlternates?.length ? existing.emailAlternates : row.emailAlternates,
        linkedinUrl: existing.linkedinUrl || row.linkedinUrl,
        reason: existing.reason || row.reason,
        source: existing.source || row.source,
        inDrafts: existing.inDrafts || row.inDrafts,
        isFounder: existing.isFounder || row.isFounder,
      });
    };

    for (const c of contacts) {
      if (isInboxContact(c)) continue;
      upsert({
        key: normName(c.name),
        id: c.id,
        name: c.name,
        title: c.title,
        track: c.track,
        workEmail: draftSnapshots[c.id]?.address || c.workEmail,
        emailStatus: c.emailStatus,
        emailEvidence: c.emailEvidence,
        emailAlternates: c.emailAlternates,
        linkedinUrl: c.linkedinUrl,
        reason: c.reason,
        source: c.source,
        inDrafts: true,
      });
    }
    for (const c of alternates) {
      if (isInboxContact(c)) continue;
      upsert({
        key: normName(c.name),
        id: c.id,
        name: c.name,
        title: c.title,
        track: 'HIRING',
        workEmail: c.workEmail,
        emailStatus: c.emailStatus,
        emailEvidence: c.emailEvidence,
        emailAlternates: c.emailAlternates,
        linkedinUrl: c.linkedinUrl,
        reason: c.reason,
        source: c.source,
        inDrafts: false,
      });
    }
    for (const c of altReferrals) {
      if (isInboxContact(c)) continue;
      upsert({
        key: normName(c.name),
        id: c.id,
        name: c.name,
        title: c.title,
        track: 'REFERRAL',
        workEmail: c.workEmail,
        emailStatus: c.emailStatus,
        emailEvidence: c.emailEvidence,
        emailAlternates: c.emailAlternates,
        linkedinUrl: c.linkedinUrl,
        reason: c.reason,
        source: c.source,
        inDrafts: false,
      });
    }
    for (const f of enrichment?.publicFounders ?? []) {
      upsert({
        key: normName(f.name),
        id: `founder-${f.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24)}`,
        name: f.name,
        title: f.title || 'Founder',
        track: 'HIRING',
        workEmail: f.email,
        emailStatus: f.emailStatus,
        emailEvidence: f.emailEvidence,
        emailAlternates: f.emailAlternates,
        source: 'Company website',
        reason: 'CEO / Founder',
        inDrafts: false,
        isFounder: true,
      });
    }
    for (const sp of scannedPeople) {
      const isHiringGuess = matchesSlot('CEO', sp) || matchesSlot('CTO', sp) || matchesSlot('HR', sp) || matchesSlot('HM', sp);
      upsert({
        key: normName(sp.name),
        name: sp.name,
        title: sp.title,
        track: isHiringGuess ? 'HIRING' : 'REFERRAL',
        workEmail: sp.workEmail,
        linkedinUrl: sp.linkedinUrl,
        source: sp.source === 'RocketReach tab' ? 'RocketReach tab' : 'LinkedIn tab',
        inDrafts: false,
      });
    }
    return Array.from(map.values()).sort((a, b) => emailRowScore(b) - emailRowScore(a));
  }, [contacts, alternates, altReferrals, enrichment, scannedPeople, draftSnapshots]);

  const emailRows = useMemo(
    () => unifiedPeople.filter((p) => p.workEmail || p.track === 'HIRING' || p.inDrafts),
    [unifiedPeople],
  );
  const linkedInRows = useMemo(
    () => unifiedPeople.filter((p) => Boolean(safeHref(p.linkedinUrl))),
    [unifiedPeople],
  );

  // Guaranteed 4-Slot Leadership Checklist (CEO / CTO / Hiring Manager / HR)
  const leadershipSlots = useMemo(
    () =>
      LEADERSHIP_SLOTS.map((slot) => {
        const match = unifiedPeople
          .filter((p) => matchesSlot(slot.key, p))
          .sort((a, b) => emailRowScore(b) - emailRowScore(a))[0];
        return { ...slot, match };
      }),
    [unifiedPeople],
  );

  const readyEmails = useMemo(() => {
    if (!gmail.data?.connected || !gmail.data.email) return [];
    return contacts
      .map((contact) => {
        const snap = draftSnapshots[contact.id];
        if (!snap || snap.sentTo || sentOverrides[contact.id]) return null;
        if (!emailValid(snap.address) || !snap.subject.trim() || snap.body.trim().length < 10) return null;
        return { contact, snap };
      })
      .filter((item): item is { contact: ApplicationOutreachContact; snap: ContactDraftSnapshot } => Boolean(item));
  }, [contacts, draftSnapshots, sentOverrides, gmail.data]);

  const selectedBatchEmails = useMemo(
    () => readyEmails.filter(({ contact }) => !excludedBatchIds.includes(contact.id)),
    [readyEmails, excludedBatchIds],
  );

  const sendAllReviewedEmails = async () => {
    if (!gmail.data?.email || !selectedBatchEmails.length || batchSending) return;
    setBatchSending(true);
    setError('');
    let sentCount = 0;
    const failed: string[] = [];
    for (const { contact, snap } of selectedBatchEmails) {
      try {
        const result = await apiFetch<{ attached: boolean; warning?: string }>('/outreach/send', {
          method: 'POST',
          body: JSON.stringify({
            to: snap.address.trim(),
            expectedFrom: gmail.data.email,
            recipientName: contact.name,
            recipientLinkedin: contact.linkedinUrl,
            company: posting.company,
            roleTitle: posting.role,
            contextKind: 'JD',
            sourceUrl: posting.url.slice(0, 1000) || undefined,
            subject: snap.subject.trim(),
            body: snap.body.trim(),
            attachResume: Boolean(snap.attach && snap.resumeId),
            resumeId: snap.attach ? snap.resumeId : undefined,
          }),
        });
        sentCount += 1;
        setSentOverrides((prev) => ({ ...prev, [contact.id]: snap.address.trim() }));
        record(
          contact.track === 'HIRING' ? 'Application email sent' : 'Referral email sent',
          `${contact.name} (${snap.address.trim()})${result.attached ? ' · Resume included' : ''}.`,
        );
      } catch (err) {
        const msg = describeError(err);
        failed.push(`${contact.name}: ${msg}`);
        record(`${contact.name} email failed`, msg, true);
      }
    }
    setBatchSending(false);
    setShowBatchConfirm(false);
    void qc.invalidateQueries({ queryKey: ['outreach-history'] });
    if (failed.length) {
      setError(`Sent ${sentCount}/${selectedBatchEmails.length}. Failed: ${failed.join(' | ')}`);
    } else {
      setNotice(`Sent ${sentCount} separate personalized email${sentCount === 1 ? '' : 's'} via ${gmail.data.email}.`);
    }
  };

  /** Sends a single clean summary report (Links + Leadership Slots + Verified Emails + LinkedIn Profiles) to the user's connected Gmail. */
  const sendSummaryToMe = async () => {
    if (!gmail.data?.connected || !gmail.data.email || !confirmed || sendingSummary) return;
    setSendingSummary(true);
    setError('');
    try {
      const lines: string[] = [
        `JobSpirit Career Outreach Summary`,
        `Company: ${posting.company}`,
        `Role: ${posting.role}`,
        posting.url ? `Posting URL: ${posting.url}` : '',
        companyWebsiteUrl ? `Website: ${companyWebsiteUrl}` : '',
        enrichment?.domain ? `Domain: ${enrichment.domain}${enrichment.pattern ? ` (Pattern: ${enrichment.pattern})` : ''}` : '',
        companyLinkedinUrl ? `Company LinkedIn: ${companyLinkedinUrl}` : '',
        companyPeopleUrl ? `LinkedIn People: ${companyPeopleUrl}` : '',
        '',
        'REQUIRED LEADERSHIP CONTACTS (CEO / CTO / Hiring Manager / HR)',
        '----------------------------------------------------------------',
      ].filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''));

      for (const slot of leadershipSlots) {
        if (slot.match) {
          lines.push(
            `- ${slot.label}: ${slot.match.name} (${slot.match.title})` +
              (slot.match.workEmail ? ` | Email: ${slot.match.workEmail}${slot.match.emailStatus ? ` [${slot.match.emailStatus}]` : ''}` : ' | Email: pending') +
              (slot.match.linkedinUrl ? ` | LinkedIn: ${slot.match.linkedinUrl}` : ''),
          );
        } else {
          lines.push(`- ${slot.label}: Not found yet | Search: ${linkedInSearch('people', slot.liQuery(posting.company, posting.role))}`);
        }
      }

      const referrals = unifiedPeople.filter((p) => p.track === 'REFERRAL');
      if (referrals.length) {
        lines.push('', 'REFERRAL PEERS', '--------------');
        for (const p of referrals.slice(0, 8)) {
          lines.push(
            `- ${p.name} (${p.title})` +
              (p.workEmail ? ` | Email: ${p.workEmail}${p.emailStatus ? ` [${p.emailStatus}]` : ''}` : '') +
              (p.linkedinUrl ? ` | LinkedIn: ${p.linkedinUrl}` : ''),
          );
        }
      }

      if (enrichment?.companyInboxes?.length) {
        lines.push('', 'COMPANY INBOXES', '---------------');
        for (const inbox of enrichment.companyInboxes) {
          lines.push(`- ${inbox.email} (${inbox.label}) [${inbox.status}]`);
        }
      }

      const allEmailList = Array.from(
        new Set(
          [
            ...unifiedPeople.map((p) => p.workEmail),
            ...Object.values(rrEmailsByPerson).flat().map((e) => e.email),
            ...(enrichment?.companyInboxes.map((i) => i.email) ?? []),
          ].filter((e): e is string => Boolean(e && emailValid(e))),
        ),
      );
      if (allEmailList.length) {
        lines.push('', 'ALL DISCOVERED EMAILS (COPY-PASTE READY)', '----------------------------------------', allEmailList.join(', '));
      }

      if (linkedInRows.length) {
        lines.push('', 'LINKEDIN PROFILES', '-----------------');
        for (const p of linkedInRows.slice(0, 15)) {
          lines.push(`- ${p.name} (${slotBadgeLabel(p)}): ${p.linkedinUrl}`);
        }
      }

      const rawSubject = `Career Outreach Summary: ${posting.company} - ${posting.role}`.replace(/\{\{|\}\}/g, '').slice(0, 190);
      const rawBody = lines.join('\n').replace(/\{\{|\}\}/g, '').slice(0, 7900);

      await apiFetch('/outreach/test-send', {
        method: 'POST',
        body: JSON.stringify({
          subject: rawSubject,
          body: rawBody,
          attachResume: false,
          company: posting.company,
          roleTitle: posting.role,
        }),
      });
      setNotice(`Summary sent to your Gmail (${gmail.data.email}) ✓`);
      record('Summary sent to your email', `${gmail.data.email} · ${allEmailList.length} email(s), ${linkedInRows.length} LinkedIn profile(s).`);
    } catch (err) {
      const msg = describeError(err);
      setError(msg);
      record('Summary send failed', msg, true);
    } finally {
      setSendingSummary(false);
    }
  };

  const copyAllDiscoveredEmails = async () => {
    const emails = Array.from(
      new Set(
        [
          ...unifiedPeople.map((p) => p.workEmail),
          ...Object.values(rrEmailsByPerson).flat().map((e) => e.email),
          ...(enrichment?.companyInboxes.map((i) => i.email) ?? []),
        ]
          .filter((e): e is string => Boolean(e && emailValid(e)))
          .map((e) => e.toLowerCase()),
      ),
    );
    if (!emails.length) {
      setNotice('No verified or found emails to copy yet.');
      return;
    }
    await navigator.clipboard?.writeText(emails.join(', '));
    setNotice(`Copied ${emails.length} email${emails.length === 1 ? '' : 's'} to clipboard.`);
  };

  const exportContactsCsv = () => {
    const csvCell = (val: unknown) => {
      const s = String(val ?? '');
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const rows: Array<string[]> = [['Name', 'Title', 'Slot', 'Email', 'Status', 'Evidence', 'LinkedIn']];
    for (const p of unifiedPeople) {
      const extras = (rrEmailsByPerson[p.key] ?? [])
        .map((e) => e.email)
        .filter((e) => e.toLowerCase() !== (p.workEmail || '').toLowerCase());
      const allForRow = [p.workEmail || '', ...extras].filter(Boolean).join('; ');
      rows.push([p.name, p.title, slotBadgeLabel(p), allForRow, p.emailStatus || '', p.emailEvidence || '', p.linkedinUrl || '']);
    }
    for (const i of enrichment?.companyInboxes ?? []) {
      rows.push([`${posting.company} ${i.label}`, i.label, 'INBOX', i.email, i.status, i.sourceUrl || '', '']);
    }
    const csv = rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(posting.company || 'company').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-outreach.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setNotice(`Exported ${rows.length - 1} rows to CSV.`);
  };

  const hiringCount = contacts.filter((c) => c.track === 'HIRING').length;
  const referralCount = contacts.filter((c) => c.track === 'REFERRAL').length;
  const emailReadyCount = contacts.filter((c) => emailValid(draftSnapshots[c.id]?.address ?? c.workEmail ?? '')).length;
  const totalDiscoveredEmails = useMemo(() => {
    return new Set(
      [
        ...unifiedPeople.map((p) => p.workEmail),
        ...Object.values(rrEmailsByPerson).flat().map((e) => e.email),
        ...(enrichment?.companyInboxes.map((i) => i.email) ?? []),
      ]
        .filter((e): e is string => Boolean(e && emailValid(e)))
        .map((e) => e.toLowerCase()),
    ).size;
  }, [unifiedPeople, rrEmailsByPerson, enrichment]);

  return (
    <div className="mx-auto max-w-7xl space-y-5 pb-10">
      {/* ── Top Header: URL Input + Company Pills + 1-Click Actions ─────────────────────────── */}
      <header className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 rounded-xl bg-primary/10 p-2.5 text-primary">
              <FileSearch className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Career Outreach</h1>
              <p className="mt-0.5 max-w-2xl text-sm text-muted-foreground">
                Paste a job link to find CEO / Founder, CTO, Hiring Manager, HR &amp; referrals with verified emails on the left and LinkedIn profiles on the right.
              </p>
            </div>
          </div>
          <Button
            type="button"
            size="sm"
            variant={showActivity ? 'secondary' : 'outline'}
            onClick={() => setShowActivity((v) => !v)}
          >
            <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
            Activity{activity.length ? ` (${activity.length})` : ''}
          </Button>
        </div>

        <form
          className="mt-4"
          onSubmit={(e) => {
            e.preventDefault();
            void loadCareerPage();
          }}
        >
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id="career-page-url"
              type="url"
              aria-label="Career page or job link"
              className="h-11 min-w-0 flex-1"
              value={careerUrl}
              disabled={Boolean(busy) || batchSending}
              maxLength={2000}
              onChange={(e) => setCareerUrl(e.target.value)}
              placeholder="https://apply.workable.com/company/j/... or https://company.com/careers"
              required
            />
            <Button type="submit" className="h-11 shrink-0 px-5" disabled={Boolean(busy) || batchSending || !careerUrl.trim()}>
              {busy.startsWith('Scanning') ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              Scan Job &amp; Find Contacts
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </form>

        {/* Company banner + clickable link pills + role dropdown */}
        {hasScanned && (
          <div className="mt-4 space-y-3 border-t border-border pt-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold">
                  {posting.company || 'Company needed'}
                  {posting.role ? <span className="font-normal text-muted-foreground"> · {posting.role}</span> : null}
                </h2>
                {scan?.roles.length ? (
                  <Badge tone="blue">
                    {scan.roles.length} {scan.roles.length === 1 ? 'role' : 'roles'}
                  </Badge>
                ) : null}
                {enrichment?.domain && <Badge tone="neutral">{enrichment.domain}</Badge>}
              </div>
              {scan && scan.roles.length > 1 && (
                <select
                  aria-label="Role to pursue"
                  className="h-9 max-w-xs rounded-lg border border-border bg-background px-2.5 text-xs"
                  value={roleIndex ?? ''}
                  disabled={Boolean(busy)}
                  onChange={(e) => {
                    if (e.target.value !== '') chooseRole(Number(e.target.value));
                  }}
                >
                  <option value="" disabled>
                    Choose a role
                  </option>
                  {scan.roles.map((role, index) => (
                    <option key={`${role.url}:${index}`} value={index}>
                      {role.role}
                      {role.company && role.company !== posting.company ? ` · ${role.company}` : ''}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {confirmed && (
              <div className="flex flex-wrap items-center gap-2">
                {safeHref(posting.url) && (
                  <a className={pillLinkClass} href={safeHref(posting.url)} target="_blank" rel="noreferrer">
                    Open posting <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                )}
                {companyWebsiteUrl && (
                  <a className={pillLinkClass} href={companyWebsiteUrl} target="_blank" rel="noreferrer">
                    <Globe className="h-3 w-3 text-primary" aria-hidden="true" />
                    Website{companyDomain ? ` (${companyDomain})` : ''} <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                )}
                <a
                  className={pillLinkClass}
                  href={companyLinkedinUrl || linkedInSearch('companies', posting.company)}
                  target="_blank"
                  rel="noreferrer"
                >
                  <Linkedin className="h-3 w-3 text-[#0A66C2]" aria-hidden="true" />
                  {companyLinkedinUrl ? 'LinkedIn Page ✓' : 'Find LinkedIn Page'} <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
                {companyPeopleUrl && (
                  <a className={pillLinkClass} href={companyPeopleUrl} target="_blank" rel="noreferrer">
                    <Linkedin className="h-3 w-3 text-[#0A66C2]" aria-hidden="true" />
                    LinkedIn People <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                )}
                <a
                  className={pillLinkClass}
                  href={rocketReachGoogleSearch(posting.company, 'CEO')}
                  target="_blank"
                  rel="noreferrer"
                >
                  <Mail className="h-3 w-3 text-primary" aria-hidden="true" />
                  RocketReach Search <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              </div>
            )}

            <details open={!busy && (!scan || scan.source === 'manual' || (roleIndex !== null && !posting.company)) || undefined}>
              <summary className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground">
                Edit company, role, domain, candidate profile or JD
              </summary>
              <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="block space-y-1 text-xs font-medium">
                  Company
                  <Input value={posting.company} maxLength={160} disabled={Boolean(busy)} onChange={(e) => editPosting('company', e.target.value)} />
                </label>
                <label className="block space-y-1 text-xs font-medium">
                  Role
                  <Input value={posting.role} maxLength={160} disabled={Boolean(busy)} onChange={(e) => editPosting('role', e.target.value)} />
                </label>
                <label className="block space-y-1 text-xs font-medium">
                  Website / domain
                  <Input
                    value={companyDomain}
                    maxLength={200}
                    disabled={Boolean(busy)}
                    placeholder="e.g. getlokalapp.com"
                    onChange={(e) => setCompanyDomain(e.target.value)}
                  />
                </label>
                <label className="block space-y-1 text-xs font-medium">
                  Candidate profile
                  <select className={selectClass} value={profileId} onChange={(e) => setSelectedProfile(e.target.value)}>
                    <option value="">Choose a profile</option>
                    {profiles.data?.map((profile) => (
                      <option key={profile.id} value={profile.id}>
                        {profile.fullName}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1 text-xs font-medium sm:col-span-2 lg:col-span-4">
                  Job description
                  <Textarea
                    rows={3}
                    maxLength={10000}
                    disabled={Boolean(busy)}
                    value={posting.description}
                    onChange={(e) => editPosting('description', e.target.value)}
                    placeholder="Paste requirements from the listing if the page could not be read."
                  />
                </label>
              </div>
            </details>
          </div>
        )}

        {/* Prominent 1-Click Action Strip */}
        {confirmed && (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-4">
            <Button type="button" disabled={Boolean(busy) || !userId} onClick={() => void autoScanChrome()}>
              {busy.startsWith('Planning search') ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="h-4 w-4" aria-hidden="true" />
              )}
              {scanPausedForAuth ? 'Resume Auto-Scan' : 'Auto-Scan LinkedIn + RocketReach'}
            </Button>
            <Button type="button" variant="secondary" disabled={Boolean(busy)} onClick={() => void findAndVerifyEmails()}>
              {busy.startsWith('Discovering domain') ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Mail className="h-4 w-4" aria-hidden="true" />
              )}
              Find &amp; Verify Emails
            </Button>
            {gmail.data?.connected ? (
              <>
                <Button
                  type="button"
                  disabled={Boolean(busy) || batchSending || readyEmails.length === 0}
                  onClick={() => setShowBatchConfirm((v) => !v)}
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  Send All Ready ({readyEmails.length})
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={Boolean(busy) || sendingSummary}
                  onClick={() => void sendSummaryToMe()}
                >
                  {sendingSummary ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Mail className="h-4 w-4" aria-hidden="true" />}
                  Send Summary to My Email
                </Button>
              </>
            ) : (
              <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void connectGmailHere()}>
                <Mail className="h-4 w-4" aria-hidden="true" />
                Connect Gmail for 1-Click Send
              </Button>
            )}
          </div>
        )}

        {(busy || notice) && (
          <p role="status" className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" aria-hidden="true" /> : null}
            <span>{busy || notice}</span>
          </p>
        )}
        {error && (
          <p role="alert" className="mt-3 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        )}
      </header>

      {/* Collapsible Activity Log Drawer */}
      {showActivity && (
        <CareerRunActivity events={activity} busy={busy || (batchSending ? 'Sending reviewed emails…' : '')} />
      )}

      {/* Chrome Right-Click Selection Prompt */}
      {browserSelection && (
        <Card className="space-y-3 border-primary/40 bg-primary/5 p-4">
          <h3 className="text-sm font-semibold">Selected on {browserSelection.source}</h3>
          <p className="max-h-28 overflow-y-auto whitespace-pre-wrap break-words text-xs">{browserSelection.text}</p>
          {browserSelection.workEmails.length > 1 && (
            <select className={`${selectClass} max-w-sm`} value={browserEmail} onChange={(e) => setBrowserEmail(e.target.value)}>
              <option value="">Choose an email</option>
              {browserSelection.workEmails.map((email) => (
                <option key={email}>{email}</option>
              ))}
            </select>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={reviewBrowserContact}>
              Review contact details
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={dismissBrowserContact}>
              Dismiss
            </Button>
          </div>
        </Card>
      )}

      {/* ── Required Leadership Checklist (CEO / CTO / Hiring Manager / HR) ─────────────────── */}
      {confirmed && (
        <section aria-label="Required leadership contacts" className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold tracking-tight text-foreground">
              Required Leadership Contacts
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">
                {leadershipSlots.filter((s) => Boolean(s.match?.workEmail)).length}/4 with email ·{' '}
                {leadershipSlots.filter((s) => Boolean(s.match)).length}/4 identified
              </span>
              {leadershipSlots.some((s) => !s.match?.workEmail || !s.match?.linkedinUrl) && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2.5 text-[11px]"
                  disabled={!userId || Boolean(grabbingKey) || Boolean(busy)}
                  onClick={() => void grabAllMissingLeadership()}
                >
                  {grabbingKey ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Sparkles className="mr-1 h-3 w-3" />}
                  Find CEO → CTO → HM → HR (Google + LI)
                </Button>
              )}
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {leadershipSlots.map((slot) => {
              const m = slot.match;
              const badge = m ? emailStatusMeta(m.emailStatus) : null;
              const isGrabbing = Boolean(m && grabbingKey && (grabbingKey === m.id || grabbingKey === normName(m.name)));
              const profileHref = safeHref(m?.linkedinUrl) || linkedInSearch('people', slot.liQuery(posting.company, posting.role));
              return (
                <Card
                  key={slot.key}
                  className={`flex flex-col justify-between gap-3 p-4 ${
                    m?.workEmail
                      ? 'border-emerald-500/40 bg-emerald-500/[0.03]'
                      : m
                        ? 'border-primary/30'
                        : 'border-dashed'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        {slot.label}
                      </span>
                      {m?.workEmail ? (
                        <Badge tone={badge?.tone === 'amber' ? 'amber' : 'green'}>
                          {badge ? badge.label : 'Email ✓'}
                        </Badge>
                      ) : m ? (
                        <Badge tone="blue">Profile found</Badge>
                      ) : (
                        <Badge tone="amber">Missing</Badge>
                      )}
                    </div>
                    {m ? (
                      <>
                        <p className="truncate text-sm font-semibold text-foreground">{m.name}</p>
                        <p className="truncate text-xs text-muted-foreground" title={m.title}>
                          {m.title}
                        </p>
                        <p className="truncate font-mono text-[11px] text-foreground/90">
                          {m.workEmail || 'No unlocked email yet'}
                        </p>
                        {(rrEmailsByPerson[m.key] ?? []).filter((e) => e.email.toLowerCase() !== (m.workEmail || '').toLowerCase()).length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {(rrEmailsByPerson[m.key] ?? [])
                              .filter((e) => e.email.toLowerCase() !== (m.workEmail || '').toLowerCase())
                              .map((e) => (
                                <button
                                  key={e.email}
                                  type="button"
                                  onClick={() => {
                                    void navigator.clipboard?.writeText(e.email);
                                    setNotice(`Copied ${e.email}`);
                                  }}
                                  className="truncate rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground hover:border-primary/50 hover:text-foreground"
                                  title={`Click to copy (${e.type})`}
                                >
                                  {e.email}
                                </button>
                              ))}
                          </div>
                        )}
                      </>
                    ) : (
                      <p className="py-2 text-xs text-muted-foreground">
                        Run Auto-Scan or search on LinkedIn / RocketReach below.
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <a className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-[11px] font-medium hover:border-primary/50 hover:text-primary" href={profileHref} target="_blank" rel="noreferrer">
                      <Linkedin className="h-3 w-3 text-[#0A66C2]" aria-hidden="true" />
                      {m?.linkedinUrl ? 'Profile' : 'Find'}
                    </a>
                    {m ? (
                      <>
                        {m.linkedinUrl && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-8 px-2.5 text-[11px]"
                            disabled={!userId || Boolean(grabbingKey)}
                            onClick={() => void quickConnectOnLinkedIn({ name: m.name, title: m.title, linkedinUrl: m.linkedinUrl })}
                          >
                            <Send className="h-3 w-3 text-[#0A66C2]" />
                            Connect
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-8 px-2.5 text-[11px]"
                          disabled={!userId || Boolean(grabbingKey)}
                          onClick={() =>
                            void grabEmailFromRocketReach({
                              name: m.name,
                              title: m.title,
                              track: 'HIRING',
                              id: m.id,
                              linkedinUrl: m.linkedinUrl,
                            })
                          }
                        >
                          {isGrabbing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Mail className="h-3 w-3" />}
                          Grab RR
                        </Button>
                        {!m.inDrafts && (
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            className="h-8 px-2.5 text-[11px]"
                            onClick={() =>
                              addPersonToDrafts({
                                ...m,
                                track: 'HIRING',
                                reason: slot.label,
                              })
                            }
                          >
                            + Draft
                          </Button>
                        )}
                      </>
                    ) : (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-8 px-2.5 text-[11px]"
                          disabled={!userId || Boolean(grabbingKey)}
                          onClick={() =>
                            void grabEmailFromRocketReach({
                              roleQuery: slot.rrQuery,
                              slotLabel: slot.label,
                              track: 'HIRING',
                              useGoogleLinkedInFirst: true,
                            })
                          }
                        >
                          {grabbingKey === `slot:${slot.rrQuery}` ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Sparkles className="h-3 w-3" />
                          )}
                          Find LI + Email
                        </Button>
                        <a
                          className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-[11px] font-medium hover:border-primary/50 hover:text-primary"
                          href={rocketReachGoogleSearch(posting.company, slot.rrQuery)}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Search <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                        </a>
                      </>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        </section>
      )}

      {/* ── Clean 2-Column Split: LEFT = Emails & Verification | RIGHT = LinkedIn & Click Map ── */}
      {confirmed && (
        <div className="grid items-start gap-5 lg:grid-cols-2">
          {/* LEFT: Emails & Verification */}
          <Card className="space-y-4 p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-2 text-base font-semibold">
                  <Mail className="h-4 w-4 text-primary" aria-hidden="true" />
                  Emails &amp; Verification
                  <Badge tone={totalDiscoveredEmails > 0 ? 'green' : 'neutral'}>{totalDiscoveredEmails}</Badge>
                </h2>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  {enrichment?.pattern && <Badge tone="blue">Pattern: {enrichment.pattern}</Badge>}
                  {enrichment?.acceptAll === false && <Badge tone="green">Non-catch-all ✓</Badge>}
                  {enrichment?.acceptAll === true && <Badge tone="amber">Catch-all</Badge>}
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Button type="button" size="sm" variant="outline" onClick={() => void copyAllDiscoveredEmails()}>
                  <ClipboardCopy className="h-3.5 w-3.5" aria-hidden="true" />
                  Copy
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={exportContactsCsv}>
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  CSV
                </Button>
              </div>
            </div>

            {emailRows.length > 0 ? (
              <div className="max-h-[26rem] space-y-2 overflow-y-auto pr-1">
                {emailRows.map((p) => {
                  const badge = emailStatusMeta(p.emailStatus);
                  const isGrabbing = Boolean(grabbingKey && (grabbingKey === p.id || grabbingKey === normName(p.name)));
                  return (
                    <div
                      key={p.key}
                      className="flex flex-col gap-2 rounded-lg border border-border bg-background p-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-foreground">{p.name}</span>
                          <Badge tone={p.track === 'HIRING' ? 'blue' : 'neutral'}>{slotBadgeLabel(p)}</Badge>
                          {badge && <Badge tone={badge.tone}>{badge.label}</Badge>}
                        </div>
                        <p className="truncate text-[11px] text-muted-foreground">{p.title}</p>
                        <p className={`truncate font-mono text-[11px] ${p.workEmail ? 'text-foreground' : 'text-muted-foreground italic'}`}>
                          {p.workEmail || 'No email found — click Grab RR'}
                        </p>
                        {(rrEmailsByPerson[p.key] ?? []).filter((e) => e.email.toLowerCase() !== (p.workEmail || '').toLowerCase()).length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {(rrEmailsByPerson[p.key] ?? [])
                              .filter((e) => e.email.toLowerCase() !== (p.workEmail || '').toLowerCase())
                              .map((e) => (
                                <button
                                  key={e.email}
                                  type="button"
                                  onClick={() => {
                                    void navigator.clipboard?.writeText(e.email);
                                    setNotice(`Copied ${e.email}`);
                                  }}
                                  className="inline-flex items-center gap-1 rounded border border-border bg-muted/40 px-1.5 py-0.5 font-mono text-[10px] hover:border-primary/50"
                                  title={`Click to copy (${e.type})`}
                                >
                                  <span>{e.email}</span>
                                  <span className="font-sans text-[9px] uppercase text-muted-foreground">{e.type}</span>
                                </button>
                              ))}
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-[11px]"
                          disabled={!userId || Boolean(grabbingKey)}
                          onClick={() =>
                            void grabEmailFromRocketReach({
                              name: p.name,
                              title: p.title,
                              track: p.track,
                              id: p.id,
                              linkedinUrl: p.linkedinUrl,
                            })
                          }
                        >
                          {isGrabbing ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Grab RR'}
                        </Button>
                        {p.workEmail && emailValid(p.workEmail) && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-[11px]"
                            onClick={() => {
                              void navigator.clipboard?.writeText(p.workEmail!);
                              setNotice(`Copied ${p.workEmail}`);
                            }}
                          >
                            Copy
                          </Button>
                        )}
                        {!p.inDrafts && (
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            className="h-7 px-2 text-[11px]"
                            onClick={() => (p.isFounder ? addFounderContact({ name: p.name, title: p.title, email: p.workEmail, emailStatus: p.emailStatus, emailEvidence: p.emailEvidence, emailAlternates: p.emailAlternates, emailConfidence: 0 }) : addPersonToDrafts(p))}
                          >
                            + Draft
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground">
                No contacts loaded yet. Click <strong>Auto-Scan LinkedIn + RocketReach</strong> or <strong>Find &amp; Verify Emails</strong> above.
              </p>
            )}

            {enrichment?.companyInboxes && enrichment.companyInboxes.length > 0 && (
              <div className="space-y-1.5 border-t border-border pt-3">
                <p className="text-xs font-semibold text-foreground">Company hiring &amp; founder inboxes</p>
                <div className="flex flex-wrap gap-1.5">
                  {enrichment.companyInboxes.map((inbox) => {
                    const badge = emailStatusMeta(inbox.status);
                    return (
                      <button
                        key={inbox.email}
                        type="button"
                        onClick={() => addCompanyInboxContact(inbox)}
                        title={`${inbox.label} — click to add to drafts`}
                        className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/40 px-2.5 py-1 font-mono text-[11px] hover:border-primary/50"
                      >
                        <span className="font-medium">{inbox.email}</span>
                        {badge && (
                          <span className={badge.tone === 'green' ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}>
                            {badge.label}
                          </span>
                        )}
                        <span className="font-sans text-primary">+</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {enrichment?.notes && enrichment.notes.length > 0 && (
              <ul className="space-y-0.5 text-[11px] text-muted-foreground">
                {enrichment.notes.map((n, i) => (
                  <li key={i}>• {n}</li>
                ))}
              </ul>
            )}
            {(enrichment?.acceptAll === true || enrichment?.blockedReason === 'ip_policy') && (
              <p className="text-[11px] text-muted-foreground">
                Catch-all or blocked domain? Connect Hunter / ZeroBounce / Reacher in{' '}
                <a href="/settings" className="font-medium text-primary underline underline-offset-2">
                  Settings →
                </a>
              </p>
            )}
          </Card>

          {/* RIGHT: LinkedIn Profiles & Click Map */}
          <Card className="space-y-4 p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-2 text-base font-semibold">
                  <Linkedin className="h-4 w-4 text-[#0A66C2]" aria-hidden="true" />
                  LinkedIn Profiles &amp; Click Map
                  <Badge tone={linkedInRows.length > 0 ? 'blue' : 'neutral'}>{linkedInRows.length}</Badge>
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Open profiles directly, add to drafts, or run quick role searches in Chrome.
                </p>
              </div>
              <Button type="button" size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => void askAiGuide()}>
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                AI Guide
              </Button>
            </div>

            {/* Quick Role Search Links */}
            <div className="flex flex-wrap gap-1.5">
              {LEADERSHIP_SLOTS.map((s) => (
                <a
                  key={s.key}
                  href={linkedInSearch('people', s.liQuery(posting.company, posting.role))}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 px-2.5 py-1 text-[11px] font-medium hover:border-primary/50 hover:text-primary"
                >
                  {s.label} <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                </a>
              ))}
              {applicationContactSearches(posting.company, posting.role)
                .slice(0, 2)
                .map((search) => (
                  <a
                    key={search.url}
                    href={search.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 px-2.5 py-1 text-[11px] font-medium hover:border-primary/50 hover:text-primary"
                  >
                    {search.label.replace(/^Search /, '')} <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                  </a>
                ))}
              <button
                type="button"
                disabled={Boolean(busy) || !userId}
                onClick={() => void openSearchTabs()}
                className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/5 px-2.5 py-1 text-[11px] font-medium text-primary hover:bg-primary/10 disabled:opacity-50"
              >
                Open tabs only
              </button>
            </div>

            {/* Company Page Disambiguator */}
            {companyCandidates.length > 0 && !posting.companyLinkedin && (
              <div className="space-y-1.5 rounded-lg border border-primary/30 bg-primary/5 p-3">
                <p className="text-xs font-semibold">Pick the right LinkedIn company page:</p>
                <div className="flex flex-wrap gap-1.5">
                  {companyCandidates.slice(0, 5).map((cand) => (
                    <button
                      key={cand.url}
                      type="button"
                      onClick={() => {
                        setPosting((curr) => ({ ...curr, companyLinkedin: cand.url }));
                        record('Company page selected', `${cand.label} (${cand.url})`);
                        setNotice(`Selected ${cand.label}. Click Auto-Scan to scan its People tab.`);
                      }}
                      className="rounded-full border border-border bg-background px-2.5 py-1 text-xs font-medium hover:border-primary/50 hover:text-primary"
                    >
                      {cand.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Every LinkedIn Profile Found */}
            {linkedInRows.length > 0 ? (
              <div className="max-h-[26rem] space-y-2 overflow-y-auto pr-1">
                {linkedInRows.map((p) => (
                  <div
                    key={p.key}
                    className="flex flex-col gap-2 rounded-lg border border-border bg-background p-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-foreground">{p.name}</span>
                        <Badge tone={p.track === 'HIRING' ? 'blue' : 'neutral'}>{slotBadgeLabel(p)}</Badge>
                        {p.inDrafts && <Badge tone="green">In drafts</Badge>}
                      </div>
                      <p className="truncate text-[11px] text-muted-foreground">{p.title}</p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <a
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2 text-[11px] font-medium hover:border-primary/50 hover:text-primary"
                        href={safeHref(p.linkedinUrl)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <Linkedin className="h-3 w-3 text-[#0A66C2]" aria-hidden="true" />
                        Profile
                      </a>
                      {!p.inDrafts && (
                        <Button type="button" size="sm" variant="secondary" className="h-7 px-2 text-[11px]" onClick={() => addPersonToDrafts(p)}>
                          + Draft
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground">
                No LinkedIn profiles scanned yet. Make sure you are signed into LinkedIn in Chrome, then click <strong>Auto-Scan LinkedIn + RocketReach</strong>.
              </p>
            )}

            {/* Chrome Scan Step Badges */}
            {chromeSteps.length > 0 && (
              <div className="grid gap-1.5 border-t border-border pt-3 sm:grid-cols-2">
                {chromeSteps.map((s) => (
                  <div
                    key={s.step}
                    className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/30 px-2.5 py-1.5 text-[11px]"
                  >
                    <span className="truncate font-medium">{s.label}</span>
                    <Badge
                      tone={
                        s.state === 'DONE'
                          ? 'green'
                          : s.state === 'FAILED'
                            ? 'red'
                            : s.state === 'NEEDS_LOGIN' || s.state === 'NEEDS_VERIFICATION'
                              ? 'amber'
                              : 'neutral'
                      }
                      className="shrink-0"
                    >
                      {s.state === 'DONE' ? `${s.found}` : s.state.replace('_', ' ').toLowerCase()}
                    </Badge>
                  </div>
                ))}
              </div>
            )}

            {/* Collapsible AI Click Guide */}
            {aiPlan && (
              <details open className="rounded-lg border border-primary/25 bg-primary/[0.04] p-3">
                <summary className="flex cursor-pointer items-center justify-between gap-2 text-xs font-semibold">
                  <span className="flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                    AI Click Guide
                  </span>
                  <Badge tone={aiPlan.usedAi ? 'blue' : 'neutral'}>{aiPlan.usedAi ? 'AI planned' : 'Smart guide'}</Badge>
                </summary>
                <div className="mt-2.5 space-y-2.5 text-xs">
                  <p className="text-muted-foreground">{aiPlan.summary}</p>
                  <ol className="space-y-1.5">
                    {aiPlan.whereToClick.map((step) => (
                      <li key={step.step} className="flex items-start justify-between gap-2 rounded-md border border-border bg-background px-2.5 py-1.5">
                        <div className="min-w-0">
                          <p className="font-medium text-foreground">
                            {step.step}. {step.label}
                          </p>
                          <p className="text-[11px] text-muted-foreground">{step.reason}</p>
                        </div>
                        {safeHref(step.url) && (
                          <a href={safeHref(step.url)} target="_blank" rel="noreferrer" className="shrink-0 text-[11px] font-medium text-primary hover:underline">
                            Open ↗
                          </a>
                        )}
                      </li>
                    ))}
                  </ol>
                  {aiPlan.whoToContact.length > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const apply = aiPlan.whoToContact.filter((w) => w.action === 'APPLY_COLD').slice(0, 4);
                        const ref = aiPlan.whoToContact.filter((w) => w.action === 'REFERRAL').slice(0, 2);
                        const picked: ApplicationOutreachContact[] = [
                          ...apply.map((w, i) => ({
                            id: `ai-hiring-${i}-${w.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 20)}`,
                            name: w.name,
                            title: w.title,
                            track: 'HIRING' as const,
                            linkedinUrl: w.linkedinUrl,
                            workEmail: w.workEmail,
                            source: 'LinkedIn tab' as const,
                            reason: w.reason,
                          })),
                          ...ref.map((w, i) => ({
                            id: `ai-ref-${i}-${w.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 20)}`,
                            name: w.name,
                            title: w.title,
                            track: 'REFERRAL' as const,
                            linkedinUrl: w.linkedinUrl,
                            workEmail: w.workEmail,
                            source: 'LinkedIn tab' as const,
                            reason: w.reason,
                          })),
                        ];
                        if (picked.length) {
                          setContacts(picked);
                          setDraftSnapshots({});
                          setSentOverrides({});
                          setNotice(`Loaded ${picked.length} AI-recommended contacts into drafts.`);
                        }
                      }}
                    >
                      Load AI picks into drafts
                    </Button>
                  )}
                </div>
              </details>
            )}
          </Card>
        </div>
      )}

      {/* Compact Optional Tools (Add Manually & RocketReach API) */}
      {confirmed && (
        <div className="grid gap-3 md:grid-cols-2">
          <Card className="p-4">
            <details open={manualOpen} onToggle={(e) => setManualOpen(e.currentTarget.open)}>
              <summary className="flex cursor-pointer items-center gap-2 text-xs font-semibold">
                <UserPlus className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                Add a contact manually
              </summary>
              <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                <Input placeholder="Full name" value={manual.name} maxLength={120} onChange={(e) => setManual({ ...manual, name: e.target.value })} />
                <Input placeholder="Role / title" value={manual.title} maxLength={160} onChange={(e) => setManual({ ...manual, title: e.target.value })} />
                <Input type="email" placeholder="Work email (optional)" value={manual.workEmail ?? ''} onChange={(e) => setManual({ ...manual, workEmail: e.target.value })} />
                <Input type="url" placeholder="https://www.linkedin.com/in/..." value={manual.linkedinUrl ?? ''} onChange={(e) => setManual({ ...manual, linkedinUrl: e.target.value })} />
                <select
                  className={selectClass}
                  value={manual.track}
                  onChange={(e) => setManual({ ...manual, track: e.target.value === 'HIRING' ? 'HIRING' : 'REFERRAL' })}
                >
                  <option value="HIRING">Hiring (CEO / CTO / HM / HR)</option>
                  <option value="REFERRAL">Referral peer</option>
                </select>
                <Button type="button" variant="outline" disabled={!confirmed || Boolean(busy)} onClick={addContact}>
                  Add contact
                </Button>
              </div>
              <p className="mt-2 text-[11px] text-muted-foreground">
                Tip: Highlight any contact on LinkedIn/RocketReach in Chrome → right-click → <strong>JobSpirit: Review selected contact</strong>.
              </p>
            </details>
          </Card>

          <Card className="p-4">
            <details>
              <summary className="cursor-pointer text-xs font-semibold">RocketReach API lookup · optional fallback</summary>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Input
                  type="password"
                  className="min-w-48 flex-1"
                  placeholder="Paste RocketReach API key"
                  value={key}
                  maxLength={256}
                  autoComplete="off"
                  disabled={Boolean(busy)}
                  onChange={(e) => setKey(e.target.value)}
                />
                <Button type="button" variant="outline" disabled={Boolean(busy) || !confirmed || !key.trim()} onClick={() => void findContactsApi()}>
                  Find via API
                </Button>
              </div>
            </details>
          </Card>
        </div>
      )}

      {/* ── Section 3: Drafts & 1-Click Send ────────────────────────────────────────────────── */}
      {(contacts.length > 0 || alternates.length > 0 || altReferrals.length > 0) && (
        <section aria-label="Personalized drafts and send" className="space-y-4">
          <Card className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold">Drafts &amp; 1-Click Send</h2>
                <p className="text-xs text-muted-foreground">
                  {hiringCount} hiring · {referralCount} referral · {emailReadyCount} with email ·{' '}
                  {gmail.data?.connected ? `Gmail: ${gmail.data.email}` : 'Gmail not connected'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {gmail.data?.connected ? (
                  <>
                    <Button
                      type="button"
                      disabled={Boolean(busy) || batchSending || readyEmails.length === 0}
                      onClick={() => setShowBatchConfirm((v) => !v)}
                    >
                      <Mail className="h-4 w-4" aria-hidden="true" />
                      Send All Ready ({readyEmails.length})
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={Boolean(busy) || sendingSummary}
                      onClick={() => void sendSummaryToMe()}
                    >
                      {sendingSummary ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                      Email Me Summary
                    </Button>
                  </>
                ) : (
                  <Button type="button" variant="outline" onClick={() => void connectGmailHere()}>
                    Connect Gmail →
                  </Button>
                )}
              </div>
            </div>

            {showBatchConfirm && readyEmails.length > 0 && gmail.data?.email && (
              <div className="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-3">
                <p className="text-xs font-semibold">
                  Review before sending {selectedBatchEmails.length} of {readyEmails.length} separate email{selectedBatchEmails.length === 1 ? '' : 's'} from {gmail.data.email}
                </p>
                <ul className="space-y-1.5 text-xs">
                  {readyEmails.map(({ contact, snap }) => {
                    const checked = !excludedBatchIds.includes(contact.id);
                    return (
                      <li key={contact.id} className="flex flex-wrap items-center justify-between gap-2 rounded bg-background px-2.5 py-1.5">
                        <label className="flex cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setExcludedBatchIds((prev) =>
                                e.target.checked ? prev.filter((id) => id !== contact.id) : [...prev, contact.id],
                              )
                            }
                          />
                          <span>
                            <strong>{contact.name}</strong> ({contact.track === 'HIRING' ? 'Application' : 'Referral'}) → {snap.address}
                          </span>
                        </label>
                        <span className="max-w-xs truncate text-muted-foreground">
                          {snap.subject}
                          {snap.attach && snap.resumeName ? ` · 📎 ${snap.resumeName}` : ''}
                        </span>
                      </li>
                    );
                  })}
                </ul>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" disabled={batchSending || selectedBatchEmails.length === 0} onClick={() => void sendAllReviewedEmails()}>
                    {batchSending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                    Confirm &amp; send {selectedBatchEmails.length} email{selectedBatchEmails.length === 1 ? '' : 's'}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" disabled={batchSending} onClick={() => setShowBatchConfirm(false)}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}

            {(alternates.length > 0 || altReferrals.length > 0) && (
              <div className="grid gap-3 pt-1 sm:grid-cols-2">
                {alternates.length > 0 && (
                  <label className="block space-y-1 text-xs">
                    Swap a hiring contact
                    <select className={selectClass} value="" onChange={(e) => { if (e.target.value) swapContact('HIRING', e.target.value); }}>
                      <option value="">Choose alternate CEO / CTO / HM / HR…</option>
                      {alternates.map(({ id, name, title, workEmail }) => (
                        <option key={id} value={id}>
                          {name} · {title} {workEmail ? '✓ email' : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {altReferrals.length > 0 && (
                  <label className="block space-y-1 text-xs">
                    Swap a referral contact
                    <select className={selectClass} value="" onChange={(e) => { if (e.target.value) swapContact('REFERRAL', e.target.value); }}>
                      <option value="">Choose alternate referral peer…</option>
                      {altReferrals.map(({ id, name, title, workEmail }) => (
                        <option key={id} value={id}>
                          {name} · {title} {workEmail ? '✓ email' : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            )}
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            {contacts.map((contact) => (
              <ContactDrafts
                key={`${contact.id}:${profileId}:${descriptionRevision}`}
                userId={userId}
                contact={contact}
                posting={posting}
                profileId={profileId}
                gmail={gmail.data}
                apiKey={key}
                savedTemplates={templates.data ?? []}
                starterTemplates={starterTemplates.data ?? []}
                externalSentTo={sentOverrides[contact.id]}
                sentHistoryByEmail={sentHistoryByEmail}
                grabbing={Boolean(grabbingKey && (grabbingKey === contact.id || grabbingKey === normName(contact.name)))}
                onGrabRocketReach={() =>
                  void grabEmailFromRocketReach({
                    name: contact.name,
                    title: contact.title,
                    track: contact.track,
                    id: contact.id,
                    linkedinUrl: contact.linkedinUrl,
                  })
                }
                onSnapshot={(snap) => handleSnapshot(contact.id, snap)}
                onRemove={() => {
                  setContacts((current) => current.filter((item) => item.id !== contact.id));
                  setDraftSnapshots((prev) => {
                    const next = { ...prev };
                    delete next[contact.id];
                    return next;
                  });
                }}
                onActivity={record}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function ContactDrafts({
  userId,
  contact,
  posting,
  profileId,
  gmail,
  apiKey,
  savedTemplates,
  starterTemplates,
  externalSentTo,
  sentHistoryByEmail,
  grabbing,
  onGrabRocketReach,
  onSnapshot,
  onRemove,
  onActivity,
}: {
  userId?: string;
  contact: ApplicationOutreachContact;
  posting: ApplicationOutreachPosting;
  profileId: string;
  gmail?: GmailStatus;
  apiKey: string;
  savedTemplates: Template[];
  starterTemplates: Template[];
  externalSentTo?: string;
  sentHistoryByEmail: Map<string, { sentAt: string; subject: string }>;
  grabbing: boolean;
  onGrabRocketReach: () => void;
  onSnapshot: (snap: ContactDraftSnapshot) => void;
  onRemove: () => void;
  onActivity: (title: string, detail: string, needsAttention?: boolean) => void;
}) {
  const qc = useQueryClient();
  const [medium, setMedium] = useState<Medium>(contact.workEmail ? 'EMAIL' : 'NOTE');
  const [drafts, setDrafts] = useState<Partial<Record<Medium, Draft>>>({});
  const [address, setAddress] = useState(contact.workEmail ?? '');
  const [liveStatus, setLiveStatus] = useState<CareerEmailStatus | undefined>(contact.emailStatus);
  const [liveEvidence, setLiveEvidence] = useState<string | undefined>(contact.emailEvidence);
  const [typoSuggestion, setTypoSuggestion] = useState<string | undefined>(undefined);
  const [validating, setValidating] = useState(false);
  const [lookupPending, setLookupPending] = useState(false);
  const [attach, setAttach] = useState(true);
  const [sentTo, setSentTo] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [templateSubject, setTemplateSubject] = useState('');
  const [templateBody, setTemplateBody] = useState('');
  const [templateName, setTemplateName] = useState('');
  const [templateRoleTag, setTemplateRoleTag] = useState(posting.role);
  const [templateMode, setTemplateMode] = useState<'asis' | 'improve'>('improve');
  const [busy, setBusy] = useState('');
  const [preparing, setPreparing] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const working = useRef(false);

  const intent = contact.track === 'HIRING' ? 'COLD' : 'REFERRAL';
  const effectiveSentTo = externalSentTo || sentTo;
  const draft = drafts[medium] ?? { subject: '', body: '' };
  const emailDraft = drafts.EMAIL ?? { subject: '', body: '' };
  const isEmail = medium === 'EMAIL';
  const limit = medium === 'NOTE' ? 200 : medium === 'DM' ? 900 : 8000;
  const selectedSaved = savedTemplates.find((item) => item.id === templateId && item.intent === intent);

  const matchingStarters = useMemo(
    () =>
      starterTemplates.filter((item) => {
        if (item.intent !== intent) return false;
        if (medium === 'EMAIL') return item.channel === 'EMAIL';
        if (medium === 'NOTE') return item.channel === 'LINKEDIN' && item.variant === 'note';
        return item.channel === 'LINKEDIN' && item.variant !== 'note';
      }),
    [starterTemplates, intent, medium],
  );

  const matchingSaved = useMemo(
    () => savedTemplates.filter((item) => item.intent === intent),
    [savedTemplates, intent],
  );

  const setDraft = (newDraft: Draft) => setDrafts((current) => ({ ...current, [medium]: newDraft }));

  const prevContactEmail = useRef(contact.workEmail ?? '');
  useEffect(() => {
    const incoming = contact.workEmail ?? '';
    if (incoming && (!address || address === prevContactEmail.current)) {
      setAddress(incoming);
    }
    prevContactEmail.current = incoming;
    if (contact.emailStatus) setLiveStatus(contact.emailStatus);
    if (contact.emailEvidence) setLiveEvidence(contact.emailEvidence);
  }, [contact.workEmail, contact.emailStatus, contact.emailEvidence, address]);

  useEffect(() => {
    onSnapshot({
      address,
      subject: emailDraft.subject,
      body: emailDraft.body,
      attach,
      resumeId: emailDraft.resume?.id,
      resumeName: emailDraft.resume?.fileName,
      sentTo: effectiveSentTo,
    });
  }, [address, emailDraft.subject, emailDraft.body, emailDraft.resume?.id, emailDraft.resume?.fileName, attach, effectiveSentTo, onSnapshot]);

  useEffect(() => {
    if (!profileId) return;
    const controller = new AbortController();
    setPreparing(true);
    const formats = ['EMAIL', 'DM', 'NOTE'] as const;
    void Promise.allSettled(
      formats.map((format) =>
        apiFetch<Draft>('/outreach/generate', {
          method: 'POST',
          signal: controller.signal,
          body: JSON.stringify({ ...draftRequest(contact, posting, profileId, format, true), instant: true }),
        }),
      ),
    )
      .then((results) => {
        if (controller.signal.aborted) return;
        const available: Partial<Record<Medium, Draft>> = {};
        results.forEach((result, index) => {
          if (result.status === 'fulfilled' && result.value.body.trim()) available[formats[index]] = result.value;
        });
        const count = Object.keys(available).length;
        setDrafts((current) => ({ ...available, ...current }));
        onActivity(
          count ? 'Starter drafts prepared' : 'Drafts need attention',
          `${contact.name} · ${count}/${formats.length} ready (Email, DM, Note).`,
          count < formats.length,
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setPreparing(false);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileId, contact.id, contact.name, contact.title, contact.track, posting.company, posting.role, posting.url, posting.description, onActivity]);

  const validateTypedEmail = async () => {
    const cleanEmail = address.trim().toLowerCase();
    if (!emailValid(cleanEmail) || validating) return;
    setValidating(true);
    setError('');
    try {
      const res = await apiFetch<{
        email: string;
        status: CareerEmailStatus;
        confidence: number;
        evidence: string;
        deliverable: string;
        suggestion?: string;
      }>('/outreach/application/validate-email', {
        method: 'POST',
        body: JSON.stringify({ email: cleanEmail }),
      });
      setLiveStatus(res.status);
      setTypoSuggestion(res.suggestion);
      setLiveEvidence(res.evidence);
      setNotice(
        res.suggestion
          ? `Possible typo — did you mean ${res.suggestion}?`
          : res.status === 'verified'
            ? `${res.email} verified live ✓`
            : res.status === 'unavailable'
              ? `${res.email} was rejected by the mail server.`
              : `${res.email}: ${res.status.replace('_', ' ')}`,
      );
      onActivity('Email checked', `${res.email} · ${res.status}`, res.status === 'unavailable');
    } catch (err) {
      setError(describeError(err));
    } finally {
      setValidating(false);
    }
  };

  const run = async (label: string, action: () => Promise<void>) => {
    if (working.current) return;
    working.current = true;
    setBusy(label);
    setNotice('');
    setError('');
    try {
      await action();
    } catch (e) {
      const detail = describeError(e);
      setError(detail);
      onActivity(`${contact.name} needs review`, detail, true);
    } finally {
      working.current = false;
      setBusy('');
    }
  };

  const lookupEmail = () =>
    run('Checking RocketReach…', async () => {
      const result = await apiFetch<{ pending: boolean; workEmail?: string }>('/outreach/application/contact-email', {
        method: 'POST',
        body: JSON.stringify({ apiKey, company: posting.company, id: contact.id, checkStatus: lookupPending }),
      });
      setLookupPending(result.pending);
      if (result.workEmail) setAddress(result.workEmail);
      setNotice(
        result.pending
          ? 'Lookup is still processing. Check status in a moment.'
          : result.workEmail
            ? 'Work email found.'
            : 'RocketReach did not return a work email for this contact.',
      );
      if (!result.pending) onActivity(result.workEmail ? 'Work email found' : 'Work email unavailable', contact.name, !result.workEmail);
    });

  const generate = (overrideIntent?: 'FOLLOW_UP') =>
    run(overrideIntent === 'FOLLOW_UP' ? 'Writing follow-up draft…' : 'Writing tailored draft…', async () => {
      const template =
        !overrideIntent && templateBody.trim().length >= 10 ? { subject: templateSubject, body: templateBody.trim() } : undefined;
      const result = await apiFetch<Draft>('/outreach/generate', {
        method: 'POST',
        body: JSON.stringify({
          ...draftRequest(contact, posting, profileId, medium, attach),
          ...(overrideIntent ? { intent: overrideIntent } : {}),
          template,
          templateId: template || overrideIntent ? undefined : selectedSaved?.id,
          templateMode,
        }),
      });
      setDraft(result);
      setNotice(overrideIntent === 'FOLLOW_UP' ? 'Follow-up draft ready to review.' : 'Personalized draft ready to review.');
    });

  const saveTemplate = () =>
    run('Saving role-wise template…', async () => {
      const fullName = formatRoleTemplateName(templateName.trim(), templateRoleTag);
      const saved = await apiFetch<Template>('/outreach/templates', {
        method: 'POST',
        body: JSON.stringify({
          name: fullName,
          intent,
          subject: templateSubject,
          body: templateBody.trim(),
        }),
      });
      await qc.invalidateQueries({ queryKey: ['outreach-templates'] });
      setTemplateId(saved.id);
      setTemplateName('');
      setNotice(`Saved template "${fullName}".`);
    });

  const deleteSavedTemplate = (id: string) =>
    run('Deleting template…', async () => {
      await apiFetch(`/outreach/templates/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await qc.invalidateQueries({ queryKey: ['outreach-templates'] });
      if (templateId === id) {
        setTemplateId('');
        setTemplateBody('');
        setTemplateSubject('');
      }
      setNotice('Template deleted.');
    });

  const sendEmail = () =>
    run('Sending via connected Gmail…', async () => {
      if (!gmail?.email || effectiveSentTo || !emailValid(address)) return;
      const to = address.trim();
      const result = await apiFetch<{ attached: boolean; warning?: string }>('/outreach/send', {
        method: 'POST',
        body: JSON.stringify({
          to,
          expectedFrom: gmail.email,
          recipientName: contact.name,
          recipientLinkedin: contact.linkedinUrl,
          company: posting.company,
          roleTitle: posting.role,
          contextKind: 'JD',
          sourceUrl: posting.url.slice(0, 1000) || undefined,
          subject: draft.subject.trim(),
          body: draft.body.trim(),
          attachResume: Boolean(attach && draft.resume),
          resumeId: attach ? draft.resume?.id : undefined,
        }),
      });
      setSentTo(to);
      setNotice(`Email sent to ${to}${result.attached ? ' with your resume' : ''}.${result.warning ? ` ${result.warning}` : ''}`);
      onActivity('Email sent through Gmail', `${contact.name}${result.attached ? ' · Resume included' : ''}.`);
      void qc.invalidateQueries({ queryKey: ['outreach-history'] });
    });

  const typeOnLinkedIn = () =>
    run('Opening LinkedIn & typing draft…', async () => {
      if (!userId || !contact.linkedinUrl) {
        throw new Error('Add this contact’s LinkedIn profile URL first.');
      }
      const res = await composeLinkedInViaExtension(userId, contact.linkedinUrl, draft.body);
      if (res.ok) {
        const label = res.stage === 'connect-note' ? 'Connection note typed' : 'LinkedIn DM typed';
        setNotice(`${label} in Chrome — review it and press Send on LinkedIn.`);
        onActivity(label, `${contact.name} · Waiting for your Send click`);
      } else {
        await navigator.clipboard?.writeText(draft.body).catch(() => undefined);
        throw new Error(res.reason || 'Could not type automatically. Draft copied to clipboard — paste it in the open tab.');
      }
    });

  const copy = () =>
    run('Copying message…', async () => {
      await navigator.clipboard.writeText(draft.body);
      setNotice(medium === 'NOTE' ? 'Connection note copied.' : 'LinkedIn DM copied.');
    });

  const hasEmail = emailValid(address);
  const priorSent = hasEmail ? sentHistoryByEmail.get(address.trim().toLowerCase()) : undefined;

  return (
    <Card className="space-y-3.5 p-5" aria-label={`${contact.name} outreach`}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone={intent === 'REFERRAL' ? 'neutral' : 'blue'}>{slotBadgeLabel(contact)}</Badge>
            {effectiveSentTo ? (
              <Badge tone="green">
                <CheckCircle2 className="mr-1 h-3 w-3" /> Sent
              </Badge>
            ) : priorSent ? (
              <Badge tone="amber">
                Emailed{priorSent.sentAt ? ` · ${new Date(priorSent.sentAt).toLocaleDateString()}` : ''}
              </Badge>
            ) : hasEmail ? (
              <Badge tone="green">Email ready</Badge>
            ) : (
              <Badge tone="amber">LinkedIn ready</Badge>
            )}
          </div>
          <h3 className="truncate font-semibold">{contact.name}</h3>
          <p className="truncate text-xs text-muted-foreground">
            {contact.title} · {posting.company}
          </p>
        </div>
        <Button type="button" variant="ghost" size="sm" disabled={Boolean(busy)} onClick={onRemove}>
          Remove
        </Button>
      </header>

      <div className="flex flex-wrap gap-1.5" aria-label="Draft channel">
        {(['EMAIL', 'DM', 'NOTE'] as const).map((choice) => (
          <Button
            key={choice}
            type="button"
            size="sm"
            variant={medium === choice ? 'primary' : 'outline'}
            aria-pressed={medium === choice}
            disabled={Boolean(busy)}
            onClick={() => setMedium(choice)}
          >
            {choice === 'EMAIL' ? 'Email' : choice === 'DM' ? 'LinkedIn DM' : 'Connect Note'}
          </Button>
        ))}
      </div>

      {isEmail && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-48 flex-1 space-y-1 text-xs font-medium">
              <span className="flex flex-wrap items-center gap-1.5">
                <span>Work email</span>
                {emailStatusMeta(liveStatus) && (
                  <Badge tone={emailStatusMeta(liveStatus)!.tone}>{emailStatusMeta(liveStatus)!.label}</Badge>
                )}
              </span>
              <Input
                type="email"
                value={address}
                disabled={Boolean(busy) || Boolean(effectiveSentTo)}
                placeholder="name@company.com"
                onChange={(e) => {
                  setAddress(e.target.value);
                  setLiveStatus(undefined);
                }}
              />
            </label>
            {!effectiveSentTo && !isInboxContact(contact) && (
              <Button
                type="button"
                variant="outline"
                className="h-10 shrink-0 text-xs"
                disabled={!userId || Boolean(busy) || grabbing}
                onClick={onGrabRocketReach}
              >
                {grabbing ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
                Grab on RocketReach
              </Button>
            )}
            {!effectiveSentTo && hasEmail && (
              <Button
                type="button"
                variant="outline"
                className="h-10 shrink-0 text-xs"
                disabled={Boolean(busy) || validating}
                onClick={() => void validateTypedEmail()}
              >
                {validating ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
                Validate
              </Button>
            )}
            {!address && apiKey && /^\d+$/.test(contact.id) && (
              <Button type="button" variant="outline" className="h-10 text-xs" disabled={Boolean(busy)} onClick={() => void lookupEmail()}>
                {lookupPending ? 'Check status' : 'API Lookup'}
              </Button>
            )}
          </div>
          {liveEvidence && (
            <p className="text-[11px] text-muted-foreground">
              {liveEvidence}{' '}
              {typoSuggestion && !effectiveSentTo && (
                <button
                  type="button"
                  onClick={() => {
                    setAddress(typoSuggestion);
                    setTypoSuggestion(undefined);
                    setLiveStatus(undefined);
                  }}
                  className="font-medium text-primary underline underline-offset-2"
                >
                  Use {typoSuggestion}
                </button>
              )}
            </p>
          )}
          {contact.emailAlternates && contact.emailAlternates.length > 0 && !effectiveSentTo && (
            <div className="flex flex-wrap items-center gap-1 text-[11px]">
              <span className="text-muted-foreground">Alternates:</span>
              {contact.emailAlternates.map((alt) => (
                <button
                  key={alt}
                  type="button"
                  onClick={() => {
                    setAddress(alt);
                    setLiveStatus(undefined);
                  }}
                  className={`rounded-full border px-2 py-0.5 ${
                    address === alt
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border bg-background text-muted-foreground hover:border-primary/40'
                  }`}
                >
                  {alt}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Role-wise Template Studio */}
      <details>
        <summary className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground">
          Role-wise templates &amp; custom wording
        </summary>
        <div className="mt-2.5 space-y-2.5 rounded-lg border border-border bg-muted/30 p-3">
          {matchingStarters.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {matchingStarters.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  className="rounded-full border border-border bg-background px-2.5 py-0.5 text-[11px] font-medium hover:border-primary/50 hover:text-primary"
                  onClick={() => {
                    setTemplateId('');
                    setTemplateSubject(st.subject);
                    setTemplateBody(st.body);
                    setTemplateName(st.name);
                    setTemplateRoleTag(posting.role);
                  }}
                >
                  {st.name}
                </button>
              ))}
            </div>
          )}
          <div className="flex items-end gap-2">
            <select
              className={selectClass}
              disabled={Boolean(busy)}
              value={templateId}
              onChange={(e) => {
                const id = e.target.value;
                setTemplateId(id);
                const found = matchingSaved.find((t) => t.id === id);
                if (found) {
                  const parsed = parseRoleTemplateName(found.name);
                  setTemplateSubject(found.subject);
                  setTemplateBody(found.body);
                  setTemplateName(parsed.label);
                  setTemplateRoleTag(parsed.roleTag || posting.role);
                }
              }}
            >
              <option value="">Choose saved template…</option>
              {matchingSaved.map((item) => {
                const parsed = parseRoleTemplateName(item.name);
                return (
                  <option key={item.id} value={item.id}>
                    {parsed.roleTag ? `[${parsed.roleTag}] ${parsed.label}` : parsed.label}
                  </option>
                );
              })}
            </select>
            {selectedSaved && (
              <Button type="button" variant="outline" size="sm" className="h-10 shrink-0" disabled={Boolean(busy)} onClick={() => void deleteSavedTemplate(selectedSaved.id)}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
          {isEmail && (
            <Input maxLength={200} placeholder="Template subject" disabled={Boolean(busy)} value={templateSubject} onChange={(e) => setTemplateSubject(e.target.value)} />
          )}
          <Textarea
            rows={3}
            maxLength={4000}
            disabled={Boolean(busy)}
            value={templateBody}
            placeholder="Write your own template with {{recruiter_first_name}}, {{company}}, {{role}}, {{top_experience}}, {{top_project}}, {{application_url}}..."
            onChange={(e) => setTemplateBody(e.target.value)}
          />
          <div className="grid gap-2 sm:grid-cols-3">
            <Input placeholder="Role tag" maxLength={40} value={templateRoleTag} onChange={(e) => setTemplateRoleTag(e.target.value)} />
            <Input placeholder="Template name" maxLength={50} value={templateName} onChange={(e) => setTemplateName(e.target.value)} />
            <select className={selectClass} value={templateMode} onChange={(e) => setTemplateMode(e.target.value === 'asis' ? 'asis' : 'improve')}>
              <option value="improve">Adapt to role</option>
              <option value="asis">Fill details only</option>
            </select>
          </div>
          <Button type="button" variant="outline" size="sm" disabled={Boolean(busy) || !templateName.trim() || templateBody.trim().length < 10} onClick={() => void saveTemplate()}>
            Save template
          </Button>
        </div>
      </details>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="secondary" disabled={!profileId || Boolean(busy) || preparing || Boolean(isEmail && effectiveSentTo)} onClick={() => void generate()}>
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          Write {isEmail ? 'email' : medium === 'NOTE' ? 'note' : 'DM'}
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={!profileId || Boolean(busy) || preparing || Boolean(isEmail && effectiveSentTo)} onClick={() => void generate('FOLLOW_UP')}>
          Write follow-up
        </Button>
        {isEmail && (
          <label className="flex items-center gap-1.5 text-xs">
            <input type="checkbox" checked={attach} disabled={Boolean(busy) || Boolean(effectiveSentTo)} onChange={(e) => setAttach(e.target.checked)} />
            Include resume
          </label>
        )}
      </div>

      {isEmail && (
        <Input
          maxLength={200}
          aria-label="Subject"
          placeholder="Email subject"
          value={draft.subject}
          disabled={Boolean(busy) || Boolean(effectiveSentTo)}
          onChange={(e) => setDraft({ ...draft, subject: e.target.value })}
        />
      )}

      <div className="space-y-1">
        {!isEmail && (
          <div className="flex justify-end text-[11px] tabular-nums text-muted-foreground">
            <span className={draft.body.length > limit ? 'text-destructive' : ''}>
              {draft.body.length}/{limit}
            </span>
          </div>
        )}
        <Textarea
          rows={isEmail ? 6 : 4}
          maxLength={limit}
          value={draft.body}
          disabled={Boolean(busy) || Boolean(isEmail && effectiveSentTo)}
          onChange={(e) => setDraft({ ...draft, body: e.target.value })}
        />
      </div>

      {draft.userClaimWarnings?.length ? (
        <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-amber-600 dark:text-amber-400">
          {draft.userClaimWarnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      ) : null}

      {isEmail ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            disabled={
              Boolean(busy) ||
              Boolean(effectiveSentTo) ||
              !gmail?.email ||
              !hasEmail ||
              !draft.subject.trim() ||
              draft.body.trim().length < 10
            }
            onClick={() => void sendEmail()}
          >
            <Mail className="h-3.5 w-3.5" aria-hidden="true" />
            {effectiveSentTo ? 'Email sent ✓' : 'Send email (1 click)'}
          </Button>
          {hasEmail && draft.subject.trim() && draft.body.trim().length >= 10 && !effectiveSentTo && (
            <a
              className="inline-flex h-9 items-center gap-1 rounded-lg border border-border bg-background px-3 text-xs font-medium hover:border-primary/50 hover:text-primary"
              href={`https://mail.google.com/mail/?${new URLSearchParams({
                view: 'cm',
                fs: '1',
                to: address.trim(),
                su: draft.subject.trim(),
                body: draft.body.trim(),
              }).toString()}`}
              target="_blank"
              rel="noreferrer"
            >
              Open in Gmail <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {contact.linkedinUrl && (
            <Button type="button" size="sm" disabled={!userId || !draft.body.trim() || Boolean(busy)} onClick={() => void typeOnLinkedIn()}>
              {busy.startsWith('Opening LinkedIn') ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              Open &amp; type {medium === 'NOTE' ? 'note' : 'DM'}
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" disabled={!draft.body.trim() || Boolean(busy)} onClick={() => void copy()}>
            Copy
          </Button>
          <a
            className="inline-flex h-9 items-center gap-1 rounded-lg border border-border bg-background px-3 text-xs font-medium hover:border-primary/50 hover:text-primary"
            href={safeHref(contact.linkedinUrl) || linkedInSearch('people', `${contact.name} ${posting.company}`)}
            target="_blank"
            rel="noreferrer"
          >
            <Linkedin className="h-3 w-3 text-[#0A66C2]" aria-hidden="true" />
            {contact.linkedinUrl ? 'Open profile' : 'Find on LinkedIn'}
          </a>
        </div>
      )}

      {(busy || preparing || notice) && (
        <p role="status" className="text-[11px] text-muted-foreground">
          {busy || (preparing ? 'Preparing Email, DM & Note starters…' : notice)}
        </p>
      )}
      {error && (
        <p role="alert" className="text-[11px] text-destructive">
          {error}
        </p>
      )}
    </Card>
  );
}
