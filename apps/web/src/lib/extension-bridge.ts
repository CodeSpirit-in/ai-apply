import type { JobFilter } from '@applypilot/config';
import type {
  ApplicationOutreachBrowserSelection,
  AuthTokensResponse,
  CareerChromeScanResult,
  LinkedInComposeTabResult,
  RocketReachEmailFetchResult,
} from '@applypilot/shared-types';
import { apiFetch, getStoredTokens } from './api';

export interface ExtensionBatchItemProgress {
  itemId: string;
  jobTitle: string;
  companyName: string;
  status: string;
  message?: string;
}

export interface ExtensionBatchStatus {
  running: boolean;
  stopRequested: boolean;
  total: number;
  completed: number;
  currentIndex: number;
  currentItemId?: string | null;
  currentJobLabel?: string | null;
  currentStep?: string | null;
  verificationPending?: boolean;
  verificationAnnouncement?: string;
  startedAt?: string | null;
  finishedAt?: string | null;
  results: ExtensionBatchItemProgress[];
  lastError?: string | null;
}

const WEB_SOURCE = 'APPLYPILOT_WEB';
const EXT_SOURCE = 'APPLYPILOT_EXTENSION';

function sendToExtension<T>(action: string, payload?: unknown, timeoutMs = 2000): Promise<T> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Browser window unavailable'));
  }

  const requestId = `ap_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', handler);
      reject(new Error('JobSpirit Chrome Extension did not respond. Make sure it is installed and reloaded.'));
    }, timeoutMs);

    const handler = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const msg = event.data as {
        source?: string;
        requestId?: string;
        ok?: boolean;
        data?: T;
        error?: string;
      } | null;
      if (!msg || msg.source !== EXT_SOURCE || msg.requestId !== requestId) return;

      window.clearTimeout(timer);
      window.removeEventListener('message', handler);
      if (msg.ok === false) {
        const rawErr = msg.error || 'Extension error';
        reject(
          new Error(
            /unsupported bridge action/i.test(rawErr)
              ? 'An older JobSpirit extension copy is running in Chrome. In chrome://extensions, reload the extension loaded from apps/extension/dist (disable any duplicate copy), then refresh this page.'
              : /extension context invalidated/i.test(rawErr)
                ? 'The JobSpirit extension was just reloaded. Refresh this page (F5 / Ctrl+R) and try again.'
                : rawErr,
          ),
        );
      } else {
        resolve(msg.data as T);
      }
    };

    window.addEventListener('message', handler);
    window.postMessage(
      {
        source: WEB_SOURCE,
        requestId,
        action,
        payload,
      },
      window.location.origin,
    );
  });
}

export async function readOutreachContactSelection(userId: string): Promise<ApplicationOutreachBrowserSelection | null> {
  const result = await sendToExtension<{ selection: ApplicationOutreachBrowserSelection | null }>('GET_OUTREACH_CONTACT_SELECTION', { userId });
  return result?.selection ?? null;
}

export async function dismissOutreachContactSelection(userId: string, id: string): Promise<void> {
  await sendToExtension('DISMISS_OUTREACH_CONTACT_SELECTION', { userId, id });
}

export function openOutreachContactSearches(userId: string, company: string, role: string): Promise<{ opened: number }> {
  return sendToExtension('OPEN_OUTREACH_CONTACT_SEARCHES', { userId, company, role });
}

export function scanCareerContactsViaExtension(
  userId: string,
  company: string,
  role: string,
  options?: {
    companyLinkedin?: string;
    companyWebsite?: string;
    companyDomain?: string;
    hiringQuery?: string;
    referralQuery?: string;
  },
): Promise<CareerChromeScanResult> {
  return sendToExtension(
    'SCAN_CAREER_CONTACTS',
    {
      userId,
      company,
      role,
      ...(options?.companyLinkedin ? { companyLinkedin: options.companyLinkedin } : {}),
      ...(options?.companyWebsite ? { companyWebsite: options.companyWebsite } : {}),
      ...(options?.companyDomain ? { companyDomain: options.companyDomain } : {}),
      ...(options?.hiringQuery ? { hiringQuery: options.hiringQuery } : {}),
      ...(options?.referralQuery ? { referralQuery: options.referralQuery } : {}),
    },
    95_000,
  );
}

export function composeLinkedInViaExtension(
  userId: string,
  linkedinUrl: string,
  text: string,
): Promise<LinkedInComposeTabResult> {
  return sendToExtension('COMPOSE_LINKEDIN_DRAFT', { userId, linkedinUrl, text }, 25_000);
}

export function fetchRocketReachEmailViaExtension(
  userId: string,
  input: { name?: string; roleQuery?: string; company: string; companyDomain?: string; excludeEmails?: string[] },
): Promise<RocketReachEmailFetchResult> {
  return sendToExtension('FETCH_ROCKETREACH_EMAIL', { userId, ...input }, 85_000);
}

export function findLeadershipContactViaExtension(
  userId: string,
  input: { roleQuery: string; company: string; companyDomain?: string; excludeEmails?: string[] },
): Promise<RocketReachEmailFetchResult> {
  return sendToExtension('FIND_LEADERSHIP_CONTACT', { userId, ...input }, 95_000);
}

export function subscribeOutreachContactSelection(listener: () => void): () => void {
  const handler = (event: MessageEvent) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    if (event.data?.source === EXT_SOURCE && ['OUTREACH_CONTACT_SELECTION_READY', 'BRIDGE_READY'].includes(event.data.type)) listener();
  };
  window.addEventListener('message', handler);
  window.addEventListener('focus', listener);
  return () => {
    window.removeEventListener('message', handler);
    window.removeEventListener('focus', listener);
  };
}

export async function pingExtension(
  expectedUserId?: string,
): Promise<{ connected: boolean; version?: string; matchesUser?: boolean }> {
  try {
    const res = await sendToExtension<{ ok: boolean; version?: string; matchesUser?: boolean }>(
      'PING',
      expectedUserId ? { userId: expectedUserId } : undefined,
      800,
    );
    return {
      connected: Boolean(res?.ok),
      version: res?.version,
      matchesUser: typeof res?.matchesUser === 'boolean' ? res.matchesUser : undefined,
    };
  } catch {
    return { connected: false };
  }
}

/**
 * Syncs an INDEPENDENT refresh-token session to the Chrome extension (via POST /auth/extension-session).
 * Never shares the web app's own rotating refresh token with the extension, preventing cross-client reuse logout.
 */
export async function syncTokensToExtension(options?: { userId?: string; force?: boolean }): Promise<boolean> {
  const { accessToken } = getStoredTokens();
  if (!accessToken) return false;

  const status = await pingExtension(options?.userId);
  if (!status.connected) return false;
  if (!options?.force && options?.userId && status.matchesUser === true) {
    return true;
  }

  try {
    const extTokens = await apiFetch<AuthTokensResponse>('/auth/extension-session', {
      method: 'POST',
    });
    if (!extTokens?.accessToken || !extTokens?.refreshToken) return false;
    await sendToExtension(
      'SYNC_AUTH_TOKENS',
      { accessToken: extTokens.accessToken, refreshToken: extTokens.refreshToken },
      1200,
    );
    return true;
  } catch {
    return false;
  }
}

export async function startExtensionBatchApply(options: {
  itemIds?: string[];
  fallbackToNormal: boolean;
  openTabsInBackground?: boolean;
}): Promise<ExtensionBatchStatus> {
  await syncTokensToExtension();
  return sendToExtension<ExtensionBatchStatus>('START_BATCH_APPLY', options, 3500);
}

export async function stopExtensionBatchApply(): Promise<ExtensionBatchStatus> {
  return sendToExtension<ExtensionBatchStatus>('STOP_BATCH_APPLY', undefined, 2000);
}

export async function getExtensionBatchStatus(): Promise<ExtensionBatchStatus | null> {
  try {
    return await sendToExtension<ExtensionBatchStatus>('GET_BATCH_STATUS', undefined, 1000);
  } catch {
    return null;
  }
}

export async function openExtensionVerificationTab(): Promise<void> {
  await sendToExtension('OPEN_VERIFICATION_TAB');
}

export interface DiscoveryPlatformInfo {
  id: string;
  name: string;
  category: 'startup' | 'vc-board' | 'remote' | 'custom';
}

export interface DiscoveredJobDto {
  id: string;
  title: string;
  company: string;
  location: string;
  url: string;
  platformId: string;
  platformName: string;
  query: string;
  foundAt: string;
  jobType?: string;
  careerLevel?: string;
  minExperience?: number | null;
  maxExperience?: number | null;
  fresherFriendly?: boolean;
}

export interface DiscoveryStatusDto {
  running: boolean;
  stopRequested: boolean;
  query: string;
  location: string;
  startedAt: string | null;
  finishedAt: string | null;
  platforms: Array<{
    id: string;
    name: string;
    state: 'PENDING' | 'RUNNING' | 'DONE' | 'EMPTY' | 'NEEDS_LOGIN' | 'FAILED';
    found: number;
    message?: string;
  }>;
}

export async function getDiscoveryPlatforms(): Promise<DiscoveryPlatformInfo[]> {
  const res = await sendToExtension<{ platforms: DiscoveryPlatformInfo[] }>('GET_DISCOVERY_PLATFORMS', undefined, 1500);
  return res.platforms;
}

export function startDiscovery(input: {
  query: string;
  location?: string;
  platformIds: string[];
  customUrls?: string[];
  jobFilter?: JobFilter;
}): Promise<DiscoveryStatusDto> {
  return sendToExtension<DiscoveryStatusDto>('START_DISCOVERY', input, 3000);
}

export function getDiscovery(): Promise<{ status: DiscoveryStatusDto; jobs: DiscoveredJobDto[] }> {
  return sendToExtension('GET_DISCOVERY', undefined, 3000);
}

export function stopDiscovery(): Promise<DiscoveryStatusDto> {
  return sendToExtension<DiscoveryStatusDto>('STOP_DISCOVERY', undefined, 2000);
}

export function clearDiscovery(): Promise<{ ok: boolean }> {
  return sendToExtension<{ ok: boolean }>('CLEAR_DISCOVERY', undefined, 2000);
}

export function subscribeExtensionBatchProgress(
  listener: (status: ExtensionBatchStatus) => void,
): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const handler = (event: MessageEvent) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const msg = event.data as {
      source?: string;
      type?: string;
      status?: ExtensionBatchStatus;
    } | null;
    if (msg?.source === EXT_SOURCE && msg.type === 'BATCH_PROGRESS' && msg.status) {
      listener(msg.status);
    }
  };
  window.addEventListener('message', handler);
  return () => window.removeEventListener('message', handler);
}
