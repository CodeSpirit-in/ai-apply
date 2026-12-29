import type { AuthTokensResponse } from '@applypilot/shared-types';

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';

const ADMIN_ACCESS_KEY = 'applypilot_admin_access_token';
const ADMIN_REFRESH_KEY = 'applypilot_admin_refresh_token';

export function getAdminTokens() {
  if (typeof window === 'undefined') return { accessToken: null, refreshToken: null };
  return {
    accessToken: localStorage.getItem(ADMIN_ACCESS_KEY),
    refreshToken: localStorage.getItem(ADMIN_REFRESH_KEY),
  };
}

export function setAdminTokens(accessToken: string, refreshToken: string) {
  if (typeof window === 'undefined') return;
  localStorage.setItem(ADMIN_ACCESS_KEY, accessToken);
  localStorage.setItem(ADMIN_REFRESH_KEY, refreshToken);
}

export function clearAdminTokens() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(ADMIN_ACCESS_KEY);
  localStorage.removeItem(ADMIN_REFRESH_KEY);
}

export class AdminApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function jwtPayload(token?: string | null): { sub?: string; exp?: number } {
  if (typeof token !== 'string' || !token.includes('.')) return {};
  try {
    return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) ?? {};
  } catch {
    return {};
  }
}

function tokenUserId(token?: string | null): string | null {
  return jwtPayload(token).sub ?? null;
}

function looksExpired(token?: string | null): boolean {
  const { exp } = jwtPayload(token);
  return Boolean(exp && exp * 1000 <= Date.now());
}

let refreshInFlight: Promise<string | null> | null = null;
let clockIsWrong = false;

async function refreshStoredAdminToken(failedToken?: string | null): Promise<string | null> {
  const { accessToken, refreshToken } = getAdminTokens();
  if (failedToken && accessToken && accessToken !== failedToken) {
    return tokenUserId(accessToken) === tokenUserId(failedToken) ? accessToken : null;
  }
  if (!refreshToken) return null;

  try {
    const res = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ApplyPilot-Client': 'admin' },
      body: JSON.stringify({ refreshToken }),
    });
    const currentRefresh = getAdminTokens().refreshToken;
    if (res.ok) {
      const data = (await res.json()) as AuthTokensResponse;
      if (currentRefresh !== refreshToken) return null;
      clockIsWrong = looksExpired(data.accessToken);
      setAdminTokens(data.accessToken, data.refreshToken);
      return data.accessToken;
    }
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      if (currentRefresh === refreshToken) clearAdminTokens();
    }
    return null;
  } catch {
    return null;
  }
}

async function refreshAdminToken(failedToken?: string | null): Promise<string | null> {
  refreshInFlight ??= (async () => {
    if (typeof navigator !== 'undefined' && navigator.locks?.request) {
      return navigator.locks.request('jobspirit-admin-token-refresh', () => refreshStoredAdminToken(failedToken));
    }
    return refreshStoredAdminToken(failedToken);
  })().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

export async function adminFetch<T>(
  path: string,
  options: RequestInit & { skipAuth?: boolean } = {},
): Promise<T> {
  const { skipAuth, headers, ...rest } = options;
  const reqHeaders = new Headers(headers);
  if (!reqHeaders.has('Content-Type') && !(rest.body instanceof FormData)) {
    reqHeaders.set('Content-Type', 'application/json');
  }

  let accessToken: string | null = null;
  if (!skipAuth) {
    accessToken = getAdminTokens().accessToken;
    if (accessToken && !clockIsWrong && looksExpired(accessToken)) {
      accessToken = await refreshAdminToken(accessToken);
    }
    if (accessToken) {
      reqHeaders.set('Authorization', `Bearer ${accessToken}`);
    }
  }

  let res = await fetch(`${API_BASE}${path}`, { ...rest, headers: reqHeaders });

  if (res.status === 401 && !skipAuth && accessToken) {
    const renewed = await refreshAdminToken(accessToken);
    if (renewed) {
      reqHeaders.set('Authorization', `Bearer ${renewed}`);
      res = await fetch(`${API_BASE}${path}`, { ...rest, headers: reqHeaders });
    }
  }

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const errJson = (await res.json()) as { message?: string | string[] };
      if (Array.isArray(errJson.message)) message = errJson.message.join(', ');
      else if (errJson.message) message = errJson.message;
    } catch {
      // ignore parse failure
    }
    throw new AdminApiError(res.status, message);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}
