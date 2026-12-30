'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  FileSearch,
  Loader2,
  Mail,
  Send,
  Sparkles,
  Trash2,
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
  CareerEmailEnrichmentResult,
  CareerEmailStatus,
  CareerOutreachPlan,
  CareerOutreachScan,
  CareerPublicFounder,
  CareerScannedPerson,
} from '@applypilot/shared-types';
import { AppGate } from '@/components/app-gate';
import { useAuth } from '@/components/providers';
import { Badge, Button, Card, Input, Textarea } from '@/components/ui';
import { apiFetch } from '@/lib/api';
import { safeHref } from '@/lib/safe-url';
import {
  composeLinkedInViaExtension,
  dismissOutreachContactSelection,
  openOutreachContactSearches,
  readOutreachContactSelection,
  scanCareerContactsViaExtension,
  subscribeOutreachContactSelection,
} from '@/lib/extension-bridge';
import { CareerRunActivity, type CareerRunEvent } from './career-run-activity';

const blankPosting: ApplicationOutreachPosting = { url: '', company: '', role: '', description: '' };
const blankContact: ApplicationOutreachContact = { id: '', name: '', title: '', track: 'REFERRAL' };
const select = 'h-10 w-full rounded-lg border border-border bg-background px-3 text-sm';
const linkStyle = 'text-sm font-medium text-primary underline underline-offset-4';
const emailValid = (value: string) => /^[^\s<>,@]+@[^\s<>,@]+\.[^\s<>,@]+$/.test(value.trim());
const describeError = (e: unknown) => (e instanceof Error ? e.message : 'The action could not be completed.');
const emailStatusMeta = (status?: CareerEmailStatus): { label: string; tone: 'green' | 'amber' | 'neutral' } | null => {
  if (status === 'verified') return { label: 'Verified ✓', tone: 'green' };
  if (status === 'published') return { label: 'Published', tone: 'green' };
  if (status === 'catch_all') return { label: 'Catch-all · Likely', tone: 'amber' };
  if (status === 'likely_pattern') return { label: 'Pattern · Unverified', tone: 'amber' };
  if (status === 'unavailable') return { label: 'Not found', tone: 'neutral' };
  return null;
};
const linkedInSearch = (type: 'people' | 'companies', terms: string) =>
  `https://www.linkedin.com/search/results/${type}/?keywords=${encodeURIComponent(terms)}`;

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
          enrichment?: CareerEmailEnrichmentResult | null;
          aiPlan?: CareerOutreachPlan | null;
          sentOverrides?: Record<string, string>;
        };
        if (saved.careerUrl) setCareerUrl(saved.careerUrl);
        if (saved.posting?.company) {
          setPosting(saved.posting);
          setHasScanned(true);
        }
        if (saved.companyDomain) setCompanyDomain(saved.companyDomain);
        if (Array.isArray(saved.contacts) && saved.contacts.length) setContacts(saved.contacts);
        if (Array.isArray(saved.alternates)) setAlternates(saved.alternates);
        if (Array.isArray(saved.altReferrals)) setAltReferrals(saved.altReferrals);
        if (saved.enrichment) setEnrichment(saved.enrichment);
        if (saved.aiPlan) setAiPlan(saved.aiPlan);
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
        setNotice(`Gmail connected${email ? ` (${email})` : ''} — ready to send emails in 1 click!`);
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
          enrichment,
          aiPlan,
          sentOverrides,
        }),
      );
    } catch {
      /* ignore storage quota */
    }
  }, [userId, hasScanned, careerUrl, posting, companyDomain, contacts, alternates, altReferrals, enrichment, aiPlan, sentOverrides]);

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
      const key = row.recipientEmail.trim().toLowerCase();
      if (!map.has(key)) map.set(key, { sentAt: row.sentAt || '', subject: row.subject || '' });
    }
    return map;
  }, [history.data]);
  const starterTemplates = useQuery({
    queryKey: ['outreach-starter-templates'],
    queryFn: () => apiFetch<Template[]>('/outreach/starter-templates'),
    staleTime: 60 * 60 * 1000,
  });

  const profileId = selectedProfile || profiles.data?.find((profile) => profile.isDefault)?.id || profiles.data?.[0]?.id || '';
  const confirmed = Boolean(posting.company.trim() && posting.role.trim());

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
    // Drop stale response if user switched URL/role/company while this request was in flight.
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
      const byName = new Map(res.results.map((r) => [r.name.toLowerCase(), r]));
      const applyResult = (c: ApplicationOutreachContact): ApplicationOutreachContact => {
        const hit = byName.get(c.name.toLowerCase());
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
    // When no contacts are loaded yet (right after pasting a job URL), auto-load up to 2 best verified/published contacts
    // (Founders first, then top HR/Careers/Founders inbox) so drafts are immediately ready for 1-click email!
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
          reason: 'Public Founder',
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
        `Checked ${res.domain}: ${res.publicFounders.length} founder(s), ${res.companyInboxes.length} company inbox(es)${res.pattern ? `, pattern ${res.pattern}` : ''}.`,
      );
    });

  const addFounderContact = (founder: CareerPublicFounder) => {
    setError('');
    if (contacts.some((c) => c.name.toLowerCase() === founder.name.toLowerCase())) {
      setNotice(`${founder.name} is already in your drafts below.`);
      return;
    }
    const hiring = contacts.filter((c) => c.track === 'HIRING');
    if (hiring.length >= 4) {
      setError('Remove one hiring contact before adding another (max 4).');
      return;
    }
    setContacts((curr) => [
      ...curr,
      {
        id: `founder-${founder.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24)}`,
        name: founder.name,
        title: founder.title || 'Founder',
        track: 'HIRING',
        workEmail: founder.email,
        emailStatus: founder.emailStatus,
        emailEvidence: founder.emailEvidence,
        emailAlternates: founder.emailAlternates,
        emailConfidence: founder.emailConfidence,
        source: 'Company website',
        reason: 'Public Founder',
      },
    ]);
    record('Founder added to drafts', `${founder.name}${founder.email ? ` · ${founder.email}` : ''}`);
  };

  const addCompanyInboxContact = (inbox: CareerCompanyInbox) => {
    setError('');
    if (contacts.some((c) => c.workEmail?.toLowerCase() === inbox.email.toLowerCase())) {
      setNotice(`${inbox.email} is already in your drafts below.`);
      return;
    }
    const hiring = contacts.filter((c) => c.track === 'HIRING');
    if (hiring.length >= 4) {
      setError('Remove one hiring contact before adding another (max 4).');
      return;
    }
    setContacts((curr) => [
      ...curr,
      {
        id: `inbox-${inbox.email.replace(/[^a-z0-9]+/g, '-').slice(0, 28)}`,
        name: `${posting.company} ${inbox.label.replace(/\s*\(.*\)\s*$/, '')}`,
        title: inbox.label.replace(/\s*\(.*\)\s*$/, ''),
        track: 'HIRING',
        workEmail: inbox.email,
        emailStatus: inbox.status,
        emailEvidence: inbox.sourceUrl ? `Published on ${inbox.sourceUrl}` : `Company inbox on ${enrichment?.domain || companyDomain}`,
        emailConfidence: inbox.confidence,
        source: 'Company website',
        reason: 'Direct company inbox',
      },
    ]);
    record('Company inbox added', inbox.email);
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
      record(
        plan.usedAi ? 'AI outreach guide ready' : 'Outreach guide ready',
        plan.summary,
      );
      setNotice('AI guide updated below with exact pages to click and who to reach out to.');
    });

  const autoScanChrome = () =>
    run('Planning search with AI & scanning Chrome tabs…', async () => {
      if (!userId) throw new Error('Sign in first.');
      setScanPausedForAuth(false);

      // Step 1: Ask AI Brain for optimal hiring & referral keywords for this role before opening Chrome tabs!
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

      // Step 2: Feed real scanned company candidates + people back to AI Brain for exact Click Map & Who-to-Message advice!
      const postPlan = await requestAiPlan({
        companyLinkedin: result.companyLinkedin || posting.companyLinkedin,
        candidates: result.companyCandidates ?? [],
        people: result.scannedPeople ?? [],
      });
      if (postPlan) {
        record(
          postPlan.usedAi ? 'AI outreach decision ready' : 'Outreach decision ready',
          postPlan.summary,
        );
      }

      if (result.contacts.length) {
        setContacts(result.contacts);
        setAlternates(result.alternateHiringContacts);
        setAltReferrals(result.alternateReferralContacts);
        setDraftSnapshots({});
        setSentOverrides({});
        // Enrich ALL scanned CEO/CTO/HR/Technical HR/Hiring Manager/Referral contacts (up to 30) in one batched run!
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
            ? `Found ${hCount} hiring & ${rCount} referral contacts so far. Complete sign-in/verification in the open tab, then scan again.`
            : `Shortlisted ${hCount} hiring & ${rCount} referral contacts and checked their work emails!`,
        );
      } else if (result.pausedForAuth) {
        setNotice('Sign in or complete the verification check in the open Chrome tab, then click Resume Auto-scan.');
      } else {
        await enrichEmails({
          contactsOverride: [],
          domainOverride: result.companyDomain,
          websiteOverride: result.companyWebsite,
        });
        setNotice('Check the AI Guide & Company inboxes below — pick the exact company page or add discovered founders.');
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
          ? 'Review the shortlist below. Look up work emails only for contacts you want to email.'
          : 'No matching contacts were found. Try Auto-scan Chrome tabs or add someone manually.',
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
      if (!opened) throw new Error('Chrome could not open the search tabs. Use the individual search links below.');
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
          (item.name.toLowerCase() === name.toLowerCase() && item.title.toLowerCase() === title.toLowerCase()),
      )
    ) {
      setError('This contact is already in the shortlist.');
      return;
    }
    const max = manual.track === 'HIRING' ? 4 : 2; // Up to 4 hiring (CEO/CTO/Tech HR/HR/Hiring Manager) + 2 referral contacts.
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
    if (field === 'description') setDescriptionRevision((revision) => revision + 1);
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
      setChromeSteps([]);
      setDraftSnapshots({});
      setSentOverrides({});
    }
  };

  const swapContact = (track: 'HIRING' | 'REFERRAL', id: string) => {
    const pool = track === 'HIRING' ? alternates : altReferrals;
    const replacement = pool.find((c) => c.id === id);
    if (!replacement) return;
    const group = contacts.filter((c) => c.track === track);
    const others = contacts.filter((c) => c.track !== track);
    const trackMax = track === 'HIRING' ? 4 : 2;
    const evicted = group.length >= trackMax ? group[group.length - 1] : undefined;
    const kept = evicted ? group.slice(0, -1) : group;
    setContacts(track === 'HIRING' ? [...kept, replacement, ...others] : [...others, ...kept, replacement]);
    const nextPool = [...pool.filter((c) => c.id !== id), ...(evicted ? [evicted] : [])];
    if (track === 'HIRING') setAlternates(nextPool);
    else setAltReferrals(nextPool);
  };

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
          `${contact.name} (${snap.address.trim()})${result.attached ? ' · Resume attached' : ''}.`,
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

  const copyAllDiscoveredEmails = async () => {
    const emails = Array.from(
      new Set(
        [
          ...contacts.map((c) => c.workEmail),
          ...alternates.map((c) => c.workEmail),
          ...altReferrals.map((c) => c.workEmail),
          ...(enrichment?.publicFounders.map((f) => f.email) ?? []),
          ...(enrichment?.companyInboxes.map((i) => i.email) ?? []),
        ]
          .filter((e): e is string => Boolean(e && emailValid(e)))
          .map((e) => e.toLowerCase()),
      ),
    );
    if (!emails.length) {
      setNotice('No verified or ready emails to copy yet.');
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
    const rows: Array<string[]> = [['Name', 'Title', 'Track', 'Email', 'Status', 'Evidence', 'LinkedIn']];
    const seen = new Set<string>();
    const addRow = (name: string, title: string, track: string, email?: string, status?: string, evidence?: string, li?: string) => {
      const k = `${name.toLowerCase()}|${(email || '').toLowerCase()}`;
      if (seen.has(k)) return;
      seen.add(k);
      rows.push([name, title, track, email || '', status || '', evidence || '', li || '']);
    };
    for (const c of [...contacts, ...alternates, ...altReferrals]) {
      addRow(c.name, c.title, c.track, c.workEmail, c.emailStatus, c.emailEvidence, c.linkedinUrl);
    }
    for (const f of enrichment?.publicFounders ?? []) {
      addRow(f.name, f.title, 'FOUNDER', f.email, f.emailStatus, f.emailEvidence, '');
    }
    for (const i of enrichment?.companyInboxes ?? []) {
      addRow(`${posting.company} ${i.label}`, i.label, 'INBOX', i.email, i.status, i.sourceUrl || '', '');
    }
    const csv = rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(posting.company || 'company').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-outreach.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setNotice(`Exported ${rows.length - 1} contacts/inboxes to CSV.`);
  };

  const hiringCount = contacts.filter((c) => c.track === 'HIRING').length;
  const referralCount = contacts.filter((c) => c.track === 'REFERRAL').length;
  const emailReadyCount = contacts.filter((c) => {
    const addr = draftSnapshots[c.id]?.address ?? c.workEmail ?? '';
    return emailValid(addr);
  }).length;

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <header className="rounded-xl border border-border bg-card px-5 py-6 sm:px-7">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 rounded-lg bg-primary/10 p-2 text-primary">
            <FileSearch className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Career Outreach</h1>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
              Paste a startup career page or job apply link. JobSpirit extracts the company &amp; role, scans your logged-in LinkedIn &amp; RocketReach tabs for HR/CTO/CEO + 2 closest referral contacts, drafts tailored role-wise emails &amp; LinkedIn messages, and lets you send every email &amp; type every LinkedIn note with review.
            </p>
          </div>
        </div>
        <form
          className="mt-5 max-w-3xl"
          onSubmit={(e) => {
            e.preventDefault();
            void loadCareerPage();
          }}
        >
          <label htmlFor="career-page-url" className="text-sm font-medium">
            Career page or job link
          </label>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
            <Input
              id="career-page-url"
              type="url"
              className="min-w-0 flex-1"
              value={careerUrl}
              disabled={Boolean(busy) || batchSending}
              maxLength={2000}
              onChange={(e) => setCareerUrl(e.target.value)}
              placeholder="https://apply.workable.com/company/j/... or https://company.com/careers"
              required
            />
            <Button type="submit" className="shrink-0" disabled={Boolean(busy) || batchSending || !careerUrl.trim()}>
              Start career outreach <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </form>
      </header>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_19rem]">
        <aside className="xl:order-2">
          <CareerRunActivity events={activity} busy={busy || (batchSending ? 'Sending reviewed emails…' : '')} />
        </aside>

        <div className="min-w-0 space-y-5 xl:order-1">
          {error && (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}

          {hasScanned && (
            <Card className="space-y-4 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-semibold">1. Company and role</h2>
                  {posting.company && (
                    <p className="mt-1 text-sm text-muted-foreground">
                      {posting.company}
                      {posting.role ? ` · ${posting.role}` : ''}
                    </p>
                  )}
                </div>
                {scan?.roles.length ? (
                  <Badge tone="blue">
                    {scan.roles.length} {scan.roles.length === 1 ? 'role' : 'roles'} found
                  </Badge>
                ) : null}
              </div>
              {scan?.roles.length ? (
                <label className="block space-y-1 text-sm">
                  Role to pursue
                  <select
                    className={select}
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
                </label>
              ) : null}
              {confirmed && (
                <div className="flex flex-wrap items-center gap-4">
                  {safeHref(posting.url) && (
                    <a className={linkStyle} href={safeHref(posting.url)} target="_blank" rel="noreferrer">
                      Open posting <ExternalLink className="ml-1 inline h-3 w-3" aria-hidden="true" />
                    </a>
                  )}
                  {safeHref(posting.companyWebsite || enrichment?.websiteUrl || (companyDomain.trim() ? `https://${companyDomain.trim().replace(/^https?:\/\//i, '')}` : '')) && (
                    <a
                      className={linkStyle}
                      href={safeHref(posting.companyWebsite || enrichment?.websiteUrl || `https://${companyDomain.trim().replace(/^https?:\/\//i, '')}`)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Company website{companyDomain ? ` (${companyDomain})` : ''} <ExternalLink className="ml-1 inline h-3 w-3" aria-hidden="true" />
                    </a>
                  )}
                  <a
                    className={linkStyle}
                    href={safeHref(posting.companyLinkedin || enrichment?.companyLinkedin) || linkedInSearch('companies', posting.company)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {posting.companyLinkedin || enrichment?.companyLinkedin ? 'Company LinkedIn page ✓' : 'Find company on LinkedIn'}
                    <ExternalLink className="ml-1 inline h-3 w-3" aria-hidden="true" />
                  </a>
                  {safeHref(posting.companyLinkedin || enrichment?.companyLinkedin) && (
                    <a
                      className={linkStyle}
                      href={`${safeHref(posting.companyLinkedin || enrichment?.companyLinkedin)!.replace(/\/+$/, '')}/people/`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      LinkedIn members (People) <ExternalLink className="ml-1 inline h-3 w-3" aria-hidden="true" />
                    </a>
                  )}
                </div>
              )}
              <details open={!busy && (!scan || scan.source === 'manual' || (roleIndex !== null && !posting.company)) || undefined}>
                <summary className="cursor-pointer text-sm font-medium">Edit company, role or candidate profile</summary>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <label className="block space-y-1 text-sm">
                    Company
                    <Input value={posting.company} maxLength={160} disabled={Boolean(busy)} onChange={(e) => editPosting('company', e.target.value)} />
                  </label>
                  <label className="block space-y-1 text-sm">
                    Role
                    <Input value={posting.role} maxLength={160} disabled={Boolean(busy)} onChange={(e) => editPosting('role', e.target.value)} />
                  </label>
                  <label className="block space-y-1 text-sm">
                    Company website / domain
                    <Input
                      value={companyDomain}
                      maxLength={200}
                      disabled={Boolean(busy)}
                      placeholder="e.g. getlokalapp.com (auto-detected)"
                      onChange={(e) => setCompanyDomain(e.target.value)}
                    />
                  </label>
                  <label className="block space-y-1 text-sm">
                    Candidate profile
                    <select className={select} value={profileId} onChange={(e) => setSelectedProfile(e.target.value)}>
                      <option value="">Choose a profile</option>
                      {profiles.data?.map((profile) => (
                        <option key={profile.id} value={profile.id}>
                          {profile.fullName}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block space-y-1 text-sm sm:col-span-2">
                    Job description
                    <Textarea
                      rows={4}
                      maxLength={10000}
                      disabled={Boolean(busy)}
                      value={posting.description}
                      onChange={(e) => editPosting('description', e.target.value)}
                      placeholder="Paste requirements from the listing if the page could not be read."
                    />
                  </label>
                </div>
              </details>
            </Card>
          )}

          {(confirmed || browserSelection) && (
            <Card className="space-y-4 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-semibold">2. Find contacts (CEO / CTO / Technical HR / HR / Hiring Manager + 2 referrals)</h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Automatically scans your logged-in Chrome tabs for company LinkedIn, hiring contacts, referral peers, and visible RocketReach work emails. Stops cleanly if login or verification appears.
                  </p>
                </div>
              </div>

              {confirmed && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" disabled={Boolean(busy) || !userId} onClick={() => void autoScanChrome()}>
                    {busy.startsWith('Planning search') ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Sparkles className="h-4 w-4" aria-hidden="true" />
                    )}
                    {scanPausedForAuth ? 'Resume Auto-scan Chrome tabs' : 'Auto-scan Chrome tabs'}
                  </Button>
                  <Button type="button" variant="secondary" disabled={Boolean(busy)} onClick={() => void findAndVerifyEmails()}>
                    {busy.startsWith('Discovering domain') ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Mail className="h-4 w-4" aria-hidden="true" />
                    )}
                    Find &amp; verify emails
                  </Button>
                  <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void askAiGuide()}>
                    AI: Where to click &amp; who to message
                  </Button>
                  <Button type="button" variant="secondary" disabled={Boolean(busy) || !userId} onClick={() => void openSearchTabs()}>
                    Open search tabs only
                  </Button>
                </div>
              )}

              {enrichment && (
                <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Mail className="h-4 w-4 text-primary" aria-hidden="true" />
                      <h3 className="text-sm font-semibold">
                        Email discovery {enrichment.domain ? `· ${enrichment.domain}` : ''}
                      </h3>
                      {enrichment.pattern && <Badge tone="blue">Pattern: {enrichment.pattern}</Badge>}
                      {enrichment.acceptAll === false && <Badge tone="green">Non-catch-all ✓</Badge>}
                      {enrichment.acceptAll === true && <Badge tone="amber">Catch-all</Badge>}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Button type="button" size="sm" variant="outline" onClick={() => void copyAllDiscoveredEmails()}>
                        Copy emails
                      </Button>
                      <Button type="button" size="sm" variant="outline" onClick={exportContactsCsv}>
                        Export CSV
                      </Button>
                    </div>
                  </div>
                  {enrichment.domainEvidence && (
                    <p className="text-xs text-muted-foreground">{enrichment.domainEvidence}</p>
                  )}

                  {enrichment.publicFounders.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-xs font-semibold">Founders discovered from public website</p>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {enrichment.publicFounders.map((f) => {
                          const badge = emailStatusMeta(f.emailStatus);
                          return (
                            <div
                              key={f.name}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-2 text-xs"
                            >
                              <div className="min-w-0">
                                <p className="font-medium text-foreground">
                                  {f.name} <span className="font-normal text-muted-foreground">· {f.title}</span>
                                </p>
                                <p className="truncate text-[11px] text-muted-foreground">
                                  {f.email || 'No email found'}
                                </p>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {badge && <Badge tone={badge.tone}>{badge.label}</Badge>}
                                <Button type="button" size="sm" variant="outline" onClick={() => addFounderContact(f)}>
                                  + Draft
                                </Button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {enrichment.companyInboxes.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-xs font-semibold">Company hiring &amp; founder inboxes</p>
                      <div className="flex flex-wrap gap-2">
                        {enrichment.companyInboxes.map((inbox) => {
                          const badge = emailStatusMeta(inbox.status);
                          return (
                            <button
                              key={inbox.email}
                              type="button"
                              onClick={() => addCompanyInboxContact(inbox)}
                              title={`${inbox.label} — click to add to drafts`}
                              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1 text-xs hover:border-primary/50"
                            >
                              <span className="font-medium">{inbox.email}</span>
                              {badge && (
                                <span
                                  className={`text-[10px] font-medium ${
                                    badge.tone === 'green' ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                                  }`}
                                >
                                  {badge.label}
                                </span>
                              )}
                              <span className="text-primary">+</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {alternates.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-xs font-semibold">More scraped CEO / CTO / Technical HR / HR / Hiring Managers</p>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {alternates.slice(0, 12).map((alt) => {
                          const badge = emailStatusMeta(alt.emailStatus);
                          return (
                            <div
                              key={alt.id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-2 text-xs"
                            >
                              <div className="min-w-0">
                                <p className="truncate font-medium text-foreground">
                                  {alt.name} <span className="font-normal text-muted-foreground">· {alt.reason || alt.title}</span>
                                </p>
                                <p className="truncate text-[11px] text-muted-foreground">
                                  {alt.workEmail || alt.title}
                                </p>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {badge && <Badge tone={badge.tone}>{badge.label}</Badge>}
                                <Button type="button" size="sm" variant="outline" onClick={() => swapContact('HIRING', alt.id)}>
                                  + Draft
                                </Button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {enrichment.notes.length > 0 && (
                    <ul className="space-y-0.5 text-[11px] text-muted-foreground">
                      {enrichment.notes.map((n, i) => (
                        <li key={i}>• {n}</li>
                      ))}
                    </ul>
                  )}
                  {(enrichment.acceptAll === true || enrichment.blockedReason === 'ip_policy') && (
                    <p className="text-[11px] text-muted-foreground">
                      Want exact mailbox confirmation on catch-all or blocked domains? Connect a Hunter, ZeroBounce, or self-hosted Reacher key in{' '}
                      <a href="/settings" className="font-medium text-primary underline underline-offset-2">Settings →</a>
                    </p>
                  )}
                </div>
              )}

              {aiPlan && (
                <div className="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
                      <h3 className="text-sm font-semibold">AI Outreach Mind — Where to Click &amp; Who to Message</h3>
                    </div>
                    <Badge tone={aiPlan.usedAi ? 'blue' : 'neutral'}>
                      {aiPlan.usedAi ? 'AI planned' : 'Smart guide'}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">{aiPlan.summary}</p>

                  {companyCandidates.length > 0 && !posting.companyLinkedin && (
                    <div className="space-y-1.5">
                      <p className="text-xs font-semibold">Pick the right LinkedIn company page (then click Auto-scan again):</p>
                      <div className="flex flex-wrap gap-1.5">
                        {companyCandidates.slice(0, 5).map((cand) => (
                          <button
                            key={cand.url}
                            type="button"
                            onClick={() => {
                              setPosting((curr) => ({ ...curr, companyLinkedin: cand.url }));
                              record('Company page selected', `${cand.label} (${cand.url})`);
                              setNotice(`Selected ${cand.label}. Click "Auto-scan Chrome tabs" to scan its People tab directly.`);
                            }}
                            className="rounded-full border border-border bg-background px-2.5 py-1 text-xs font-medium hover:border-primary/50 hover:text-primary"
                            title={cand.subtitle || cand.url}
                          >
                            {cand.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <p className="text-xs font-semibold">Exact click plan:</p>
                    <ol className="space-y-1.5 text-xs">
                      {aiPlan.whereToClick.map((step) => (
                        <li key={step.step} className="flex flex-wrap items-start justify-between gap-2 rounded-md bg-background px-3 py-2 border border-border">
                          <div className="min-w-0">
                            <p className="font-medium text-foreground">
                              {step.step}. {step.label}
                            </p>
                            <p className="text-[11px] text-muted-foreground">{step.reason}</p>
                          </div>
                          {safeHref(step.url) && (
                            <a
                              href={safeHref(step.url)}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary hover:underline"
                            >
                              Open <ExternalLink className="h-3 w-3" aria-hidden="true" />
                            </a>
                          )}
                        </li>
                      ))}
                    </ol>
                  </div>

                  {aiPlan.whoToContact.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-semibold">Who to cold-message vs ask for referral:</p>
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
                              setNotice(`Loaded ${picked.length} AI-recommended contacts into personalized drafts below.`);
                            }
                          }}
                        >
                          Use AI picks in drafts
                        </Button>
                      </div>
                      <ul className="space-y-1.5 text-xs">
                        {aiPlan.whoToContact.slice(0, 8).map((d, idx) => (
                          <li
                            key={`${d.name}-${idx}`}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-1.5"
                          >
                            <div className="min-w-0">
                              <span className="font-medium text-foreground">{d.name}</span>{' '}
                              <span className="text-muted-foreground">· {d.title}</span>
                              <p className="text-[11px] text-muted-foreground">{d.reason}</p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <Badge tone={d.action === 'APPLY_COLD' ? 'blue' : d.action === 'REFERRAL' ? 'green' : 'neutral'}>
                                {d.action === 'APPLY_COLD' ? 'Cold apply' : d.action === 'REFERRAL' ? 'Referral' : 'Skip'}
                              </Badge>
                              {d.channel !== 'NONE' && (
                                <Badge tone="amber">
                                  {d.channel === 'EMAIL_AND_LINKEDIN'
                                    ? 'Email + LinkedIn'
                                    : d.channel === 'LINKEDIN_DM'
                                      ? 'DM'
                                      : 'Connect note'}
                                </Badge>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {chromeSteps.length > 0 && (
                <div className="grid gap-2 sm:grid-cols-2">
                  {chromeSteps.map((s) => (
                    <div
                      key={s.step}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium">{s.label}</p>
                        {s.message && <p className="truncate text-[11px] text-muted-foreground">{s.message}</p>}
                      </div>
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
                        {s.state === 'DONE' ? `${s.found} found` : s.state.replace('_', ' ').toLowerCase()}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap gap-3 text-xs">
                <a className={linkStyle} href="https://rocketreach.co/" target="_blank" rel="noreferrer">
                  Open RocketReach
                </a>
                {confirmed &&
                  applicationContactSearches(posting.company, posting.role).map((search) => (
                    <a key={search.url} className={linkStyle} href={search.url} target="_blank" rel="noreferrer">
                      {search.label}
                    </a>
                  ))}
              </div>
              <p className="text-xs text-muted-foreground">
                Tip: Highlight any single contact in Chrome → right-click → <strong>JobSpirit: Review selected contact</strong>.
              </p>

              {browserSelection && (
                <div className="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-3">
                  <h3 className="text-sm font-medium">Selected on {browserSelection.source}</h3>
                  <p className="max-h-32 overflow-y-auto whitespace-pre-wrap break-words text-sm">{browserSelection.text}</p>
                  {browserSelection.workEmails.length > 1 && (
                    <label className="block max-w-sm space-y-1 text-sm">
                      Work email from selection
                      <select className={select} value={browserEmail} onChange={(e) => setBrowserEmail(e.target.value)}>
                        <option value="">Choose an email</option>
                        {browserSelection.workEmails.map((email) => (
                          <option key={email}>{email}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" onClick={reviewBrowserContact}>
                      Review contact details
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={dismissBrowserContact}>
                      Dismiss
                    </Button>
                  </div>
                </div>
              )}

              <details>
                <summary className="cursor-pointer text-sm font-medium">RocketReach API lookup · optional</summary>
                <div className="mt-3 flex flex-wrap items-end gap-2">
                  <label className="min-w-56 flex-1 space-y-1 text-sm">
                    RocketReach API key
                    <Input
                      type="password"
                      value={key}
                      maxLength={256}
                      autoComplete="off"
                      disabled={Boolean(busy)}
                      onChange={(e) => setKey(e.target.value)}
                    />
                  </label>
                  <Button type="button" disabled={Boolean(busy) || !confirmed || !key.trim()} onClick={() => void findContactsApi()}>
                    Find via API
                  </Button>
                </div>
              </details>

              <details open={manualOpen} onToggle={(e) => setManualOpen(e.currentTarget.open)}>
                <summary className="cursor-pointer text-sm font-medium">Add a contact manually</summary>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <label className="block space-y-1 text-sm">
                    Name
                    <Input value={manual.name} maxLength={120} onChange={(e) => setManual({ ...manual, name: e.target.value })} />
                  </label>
                  <label className="block space-y-1 text-sm">
                    Their current role
                    <Input value={manual.title} maxLength={160} onChange={(e) => setManual({ ...manual, title: e.target.value })} />
                  </label>
                  <label className="block space-y-1 text-sm">
                    Work email (optional)
                    <Input
                      type="email"
                      value={manual.workEmail ?? ''}
                      onChange={(e) => setManual({ ...manual, workEmail: e.target.value })}
                    />
                  </label>
                  <label className="block space-y-1 text-sm">
                    LinkedIn profile link
                    <Input
                      type="url"
                      placeholder="https://www.linkedin.com/in/..."
                      value={manual.linkedinUrl ?? ''}
                      onChange={(e) => setManual({ ...manual, linkedinUrl: e.target.value })}
                    />
                  </label>
                  <label className="block space-y-1 text-sm">
                    Contact type
                    <select
                      className={select}
                      value={manual.track}
                      onChange={(e) =>
                        setManual({ ...manual, track: e.target.value === 'HIRING' ? 'HIRING' : 'REFERRAL' })
                      }
                    >
                      <option value="HIRING">Hiring contact (CEO / CTO / Tech HR / HR / HM)</option>
                      <option value="REFERRAL">Referral contact (peer)</option>
                    </select>
                  </label>
                </div>
                <Button className="mt-3" type="button" variant="outline" disabled={!confirmed || Boolean(busy)} onClick={addContact}>
                  Add contact
                </Button>
              </details>
              {(busy || notice) && (
                <p role="status" className="text-sm text-muted-foreground">
                  {busy || notice}
                </p>
              )}
            </Card>
          )}

          {(contacts.length > 0 || alternates.length > 0 || altReferrals.length > 0) && (
            <div className="space-y-4">
              <Card className="p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <h2 className="font-semibold">3. Personalized emails &amp; LinkedIn outreach</h2>
                    <p className="text-xs text-muted-foreground">
                      {hiringCount} hiring · {referralCount} referral · {emailReadyCount} with work email ·{' '}
                      {gmail.data?.connected ? `Gmail: ${gmail.data.email}` : 'Gmail not connected'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {!gmail.data?.connected ? (
                      <button type="button" onClick={() => void connectGmailHere()} className={linkStyle}>
                        Connect Gmail →
                      </button>
                    ) : (
                      <Button
                        type="button"
                        disabled={Boolean(busy) || batchSending || readyEmails.length === 0}
                        onClick={() => setShowBatchConfirm((v) => !v)}
                      >
                        <Mail className="h-4 w-4" aria-hidden="true" />
                        Send all reviewed emails ({readyEmails.length})
                      </Button>
                    )}
                  </div>
                </div>

                {showBatchConfirm && readyEmails.length > 0 && gmail.data?.email && (
                  <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-3">
                    <p className="text-xs font-semibold">
                      Review before sending {selectedBatchEmails.length} of {readyEmails.length} separate email{selectedBatchEmails.length === 1 ? '' : 's'} from {gmail.data.email}
                    </p>
                    <ul className="space-y-1.5 text-xs">
                      {readyEmails.map(({ contact, snap }) => {
                        const checked = !excludedBatchIds.includes(contact.id);
                        return (
                          <li key={contact.id} className="flex flex-wrap items-center justify-between gap-2 rounded bg-background px-2.5 py-1.5">
                            <label className="flex items-center gap-2 cursor-pointer">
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
                            <span className="truncate max-w-xs text-muted-foreground">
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
                        <select className={select} value="" onChange={(e) => { if (e.target.value) swapContact('HIRING', e.target.value); }}>
                          <option value="">Choose alternate CEO / CTO / Tech HR / HR / HM…</option>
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
                        <select className={select} value="" onChange={(e) => { if (e.target.value) swapContact('REFERRAL', e.target.value); }}>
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
          )}
        </div>
      </div>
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

  // Sync verified work email & status when background enrichment updates after render.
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

  // Report latest email draft upward for "Send all reviewed emails".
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

  // Automatically prepare crisp grounded starter drafts across Email + DM + Connection Note.
  // Depend on stable primitives so background email/domain enrichment never triggers redundant re-drafting.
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
      const format = isEmail
        ? intent === 'REFERRAL'
          ? 'Referral email'
          : 'Application email'
        : medium === 'NOTE'
          ? 'Connection note'
          : 'LinkedIn DM';
      onActivity(`${format} drafted`, `${contact.name} · Ready for review`);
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
      setNotice(`Saved role-wise template "${fullName}".`);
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
      onActivity('Email sent through Gmail', `${contact.name}${result.attached ? ' · Resume attached' : ''}.`);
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
      onActivity(medium === 'NOTE' ? 'Connection note copied' : 'LinkedIn draft copied', `${contact.name}`);
    });

  const hasEmail = emailValid(address);
  const priorSent = hasEmail ? sentHistoryByEmail.get(address.trim().toLowerCase()) : undefined;

  return (
    <Card className="space-y-4 p-5" aria-label={`${contact.name} outreach`}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone={intent === 'REFERRAL' ? 'neutral' : 'blue'}>
              {intent === 'REFERRAL' ? 'Referral contact' : 'Hiring contact'}
            </Badge>
            {contact.reason && <Badge tone="amber">{contact.reason}</Badge>}
            {contact.source && <Badge>{contact.source}</Badge>}
            {effectiveSentTo ? (
              <Badge tone="green">
                <CheckCircle2 className="mr-1 h-3 w-3" /> Sent
              </Badge>
            ) : priorSent ? (
              <Badge tone="amber">
                Already emailed{priorSent.sentAt ? ` · ${new Date(priorSent.sentAt).toLocaleDateString()}` : ''}
              </Badge>
            ) : hasEmail ? (
              <Badge tone="green">Email ready</Badge>
            ) : (
              <Badge tone="amber">No email · LinkedIn ready</Badge>
            )}
          </div>
          <h3 className="font-semibold">{contact.name}</h3>
          <p className="text-sm text-muted-foreground">
            {contact.title} · {posting.company}
          </p>
        </div>
        <Button type="button" variant="ghost" size="sm" disabled={Boolean(busy)} onClick={onRemove}>
          Remove
        </Button>
      </header>

      <div className="flex flex-wrap gap-2" aria-label="Draft channel">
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
            {choice === 'EMAIL' ? 'Email' : choice === 'DM' ? 'LinkedIn DM' : 'Connection note'}
          </Button>
        ))}
      </div>

      {isEmail && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-56 flex-1 space-y-1 text-sm">
              <span className="flex flex-wrap items-center gap-2">
                <span>Work email</span>
                {emailStatusMeta(liveStatus) && (
                  <Badge tone={emailStatusMeta(liveStatus)!.tone}>
                    {emailStatusMeta(liveStatus)!.label}
                  </Badge>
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
            {!effectiveSentTo && emailValid(address) && (
              <Button type="button" variant="outline" className="h-10" disabled={Boolean(busy) || validating} onClick={() => void validateTypedEmail()}>
                {validating ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
                Validate
              </Button>
            )}
            {!address && apiKey && /^\d+$/.test(contact.id) && (
              <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void lookupEmail()}>
                {lookupPending ? 'Check lookup status' : 'Look up work email'}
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
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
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
                      : 'border-border bg-background text-muted-foreground hover:border-primary/40 hover:text-foreground'
                  }`}
                >
                  {alt}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Role-wise Custom & Starter Template Studio */}
      <details>
        <summary className="cursor-pointer text-sm font-medium">Role-wise templates &amp; your own wording</summary>
        <div className="mt-3 space-y-3 rounded-lg border border-border bg-muted/30 p-3">
          {matchingStarters.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-muted-foreground">Load a strong preset</p>
              <div className="flex flex-wrap gap-1.5">
                {matchingStarters.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    className="rounded-full border border-border bg-background px-2.5 py-1 text-xs font-medium hover:border-primary/50 hover:text-primary"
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
            </div>
          )}

          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-52 flex-1 space-y-1 text-xs">
              Saved templates ({intent === 'REFERRAL' ? 'Referral' : 'Application'})
              <select
                className={select}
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
                <option value="">Choose saved or write custom below</option>
                {matchingSaved.map((item) => {
                  const parsed = parseRoleTemplateName(item.name);
                  return (
                    <option key={item.id} value={item.id}>
                      {parsed.roleTag ? `[${parsed.roleTag}] ${parsed.label}` : parsed.label}
                    </option>
                  );
                })}
              </select>
            </label>
            {selectedSaved && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-10"
                disabled={Boolean(busy)}
                onClick={() => void deleteSavedTemplate(selectedSaved.id)}
              >
                <Trash2 className="h-3.5 w-3.5" /> Delete
              </Button>
            )}
          </div>

          {isEmail && (
            <label className="block space-y-1 text-xs">
              Template subject
              <Input maxLength={200} disabled={Boolean(busy)} value={templateSubject} onChange={(e) => setTemplateSubject(e.target.value)} />
            </label>
          )}
          <label className="block space-y-1 text-xs">
            Your template or rough draft
            <Textarea
              rows={4}
              maxLength={4000}
              disabled={Boolean(busy)}
              value={templateBody}
              placeholder="Write in your own voice using variables like {{recruiter_first_name}}, {{recipient_role}}, {{company}}, {{role}}, {{top_experience}}, {{top_project}}, {{top_skills}}, {{application_url}}."
              onChange={(e) => setTemplateBody(e.target.value)}
            />
          </label>
          <p className="text-[11px] text-muted-foreground">
            Variables: {'{{recruiter_first_name}}'}, {'{{recipient_role}}'}, {'{{company}}'}, {'{{role}}'}, {'{{top_experience}}'}, {'{{top_project}}'}, {'{{top_skills}}'}, {'{{top_match}}'}, {'{{application_url}}'}, {'{{resume_note}}'}.
          </p>
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="block space-y-1 text-xs">
              Role tag
              <Input
                disabled={Boolean(busy)}
                placeholder="e.g. Product Analyst"
                maxLength={40}
                value={templateRoleTag}
                onChange={(e) => setTemplateRoleTag(e.target.value)}
              />
            </label>
            <label className="block space-y-1 text-xs">
              Template name
              <Input
                disabled={Boolean(busy)}
                placeholder={`${intent === 'REFERRAL' ? 'Referral' : 'Application'} v1`}
                maxLength={50}
                value={templateName}
                onChange={(e) => setTemplateName(e.target.value)}
              />
            </label>
            <label className="block space-y-1 text-xs">
              Use wording
              <select
                className={select}
                disabled={Boolean(busy)}
                value={templateMode}
                onChange={(e) => setTemplateMode(e.target.value === 'asis' ? 'asis' : 'improve')}
              >
                <option value="improve">Adapt to role &amp; person</option>
                <option value="asis">Fill details only</option>
              </select>
            </label>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={Boolean(busy) || !templateName.trim() || templateBody.trim().length < 10}
            onClick={() => void saveTemplate()}
          >
            Save role-wise template
          </Button>
        </div>
      </details>

      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="secondary"
          disabled={!profileId || Boolean(busy) || preparing || Boolean(isEmail && effectiveSentTo)}
          onClick={() => void generate()}
        >
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          Write {isEmail ? 'personalized email' : medium === 'NOTE' ? 'connection note' : 'LinkedIn DM'}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={!profileId || Boolean(busy) || preparing || Boolean(isEmail && effectiveSentTo)}
          onClick={() => void generate('FOLLOW_UP')}
        >
          Write follow-up
        </Button>
        {isEmail && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={attach}
              disabled={Boolean(busy) || Boolean(effectiveSentTo)}
              onChange={(e) => setAttach(e.target.checked)}
            />
            Include my resume
          </label>
        )}
        {isEmail && attach && draft.resume && (
          <span className="text-xs text-muted-foreground">{draft.resume.fileName}</span>
        )}
      </div>

      {isEmail && (
        <label className="block space-y-1 text-sm">
          Subject
          <Input
            maxLength={200}
            value={draft.subject}
            disabled={Boolean(busy) || Boolean(effectiveSentTo)}
            onChange={(e) => setDraft({ ...draft, subject: e.target.value })}
          />
        </label>
      )}

      <label className="block space-y-1 text-sm">
        <span className="flex items-center justify-between">
          <span>{isEmail ? 'Email' : medium === 'NOTE' ? 'Connection note' : 'LinkedIn message'}</span>
          {!isEmail && (
            <span className={`text-xs tabular-nums ${draft.body.length > limit ? 'text-destructive' : 'text-muted-foreground'}`}>
              {draft.body.length}/{limit}
            </span>
          )}
        </span>
        <Textarea
          rows={isEmail ? 7 : 4}
          maxLength={limit}
          value={draft.body}
          disabled={Boolean(busy) || Boolean(isEmail && effectiveSentTo)}
          onChange={(e) => setDraft({ ...draft, body: e.target.value })}
        />
      </label>

      {draft.userClaimWarnings?.length ? (
        <ul className="list-disc space-y-1 pl-5 text-xs text-amber-600 dark:text-amber-400">
          {draft.userClaimWarnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      ) : null}

      {isEmail ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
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
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-sm font-medium hover:border-primary/50 hover:text-primary"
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
          {!gmail?.email && (
            <a href="/outreach" target="_blank" rel="noreferrer" className="text-xs font-medium text-primary underline underline-offset-4">
              Connect Gmail to send directly →
            </a>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {contact.linkedinUrl && (
            <Button
              type="button"
              disabled={!userId || !draft.body.trim() || Boolean(busy)}
              onClick={() => void typeOnLinkedIn()}
            >
              {busy.startsWith('Opening LinkedIn') ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              Open &amp; type {medium === 'NOTE' ? 'connection note' : 'DM'} on LinkedIn
            </Button>
          )}
          <Button type="button" variant="outline" disabled={!draft.body.trim() || Boolean(busy)} onClick={() => void copy()}>
            Copy {medium === 'NOTE' ? 'note' : 'DM'}
          </Button>
          <a
            className={linkStyle}
            href={safeHref(contact.linkedinUrl) || linkedInSearch('people', `${contact.name} ${posting.company}`)}
            target="_blank"
            rel="noreferrer"
          >
            {contact.linkedinUrl ? 'Open profile' : 'Find on LinkedIn'}
          </a>
        </div>
      )}

      {(busy || preparing || notice) && (
        <p role="status" className="text-xs text-muted-foreground">
          {busy || (preparing ? 'Preparing Email, DM & Connection note starters…' : notice)}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </Card>
  );
}
