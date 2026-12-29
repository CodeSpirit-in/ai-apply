import type { AuthTokensResponse } from '@applypilot/shared-types';

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';

const ACCESS_KEY = 'applypilot_access_token';
const REFRESH_KEY = 'applypilot_refresh_token';

export function getStoredTokens() {
  if (typeof window === 'undefined') return { accessToken: null, refreshToken: null };
  return {
    accessToken: localStorage.getItem(ACCESS_KEY),
    refreshToken: localStorage.getItem(REFRESH_KEY),
  };
}

export function setStoredTokens(accessToken: string, refreshToken: string) {
  if (typeof window === 'undefined') return;
  localStorage.setItem(ACCESS_KEY, accessToken);
  localStorage.setItem(REFRESH_KEY, refreshToken);
}

export function clearStoredTokens() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(ACCESS_KEY);
  localStorage.removeItem(REFRESH_KEY);
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly details?: unknown,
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

async function refreshStoredTokens(failedToken?: string | null): Promise<string | null> {
  const { accessToken, refreshToken } = getStoredTokens();
  if (failedToken && accessToken && accessToken !== failedToken) {
    return tokenUserId(accessToken) === tokenUserId(failedToken) ? accessToken : null;
  }
  if (!refreshToken) return null;

  try {
    const res = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ApplyPilot-Client': 'web' },
      body: JSON.stringify({ refreshToken }),
    });
    const currentRefresh = getStoredTokens().refreshToken;
    if (res.ok) {
      const data = (await res.json()) as AuthTokensResponse;
      if (currentRefresh !== refreshToken) return null;
      clockIsWrong = looksExpired(data.accessToken);
      setStoredTokens(data.accessToken, data.refreshToken);
      return data.accessToken;
    }
    // Keep tokens on transient 5xx/rate-limit errors; only clear when the server rejects the refresh token itself.
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      if (currentRefresh === refreshToken) clearStoredTokens();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Single-flight, cross-tab locked token refresh so parallel requests or tabs never send the same rotating
 * refresh token twice (which would trigger reuse detection and revoke every session).
 */
async function refreshTokens(failedToken?: string | null): Promise<string | null> {
  refreshInFlight ??= (async () => {
    if (typeof navigator !== 'undefined' && navigator.locks?.request) {
      return navigator.locks.request('jobspirit-web-token-refresh', () => refreshStoredTokens(failedToken));
    }
    return refreshStoredTokens(failedToken);
  })().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { skipAuth?: boolean } = {},
): Promise<T> {
  let { accessToken } = getStoredTokens();
  const headers = new Headers(options.headers);
  headers.set('X-ApplyPilot-Client', 'web');
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (!options.skipAuth && accessToken) {
    if (!clockIsWrong && looksExpired(accessToken)) {
      accessToken = await refreshTokens(accessToken);
    }
    if (accessToken) {
      headers.set('Authorization', `Bearer ${accessToken}`);
    }
  }

  let res = await fetch(`${API_BASE}${path}`, { ...options, headers });

  if (res.status === 401 && !options.skipAuth && accessToken) {
    const newToken = await refreshTokens(accessToken);
    if (newToken) {
      headers.set('Authorization', `Bearer ${newToken}`);
      res = await fetch(`${API_BASE}${path}`, { ...options, headers });
    }
  }

  if (!res.ok) {
    const payload = await res.json().catch(() => ({}));
    const msg =
      typeof payload?.message === 'string'
        ? payload.message
        : Array.isArray(payload?.message)
          ? payload.message.join(', ')
          : `Request failed (${res.status})`;
    throw new ApiError(res.status, msg, payload);
  }

  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}
