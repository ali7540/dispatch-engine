// The ONLY way the web app talks to the API (frontend.md). It:
//  - prefixes /api/v1 and sends the in-memory access token,
//  - on 401 refreshes ONCE via the httpOnly cookie and retries; if that fails it logs out,
//  - turns the error envelope into an ApiError with the server's message.
import { authStore } from './auth-store.ts';

export const API_BASE = '/api/v1';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface RequestOptions {
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** Skip the refresh-and-retry dance (used by the auth calls themselves). */
  noRefresh?: boolean;
}

/** Called after a refresh fails: the session is over. Set by the app (navigate to /login). */
let onSessionExpired: () => void = () => undefined;
export function setOnSessionExpired(fn: () => void) {
  onSessionExpired = fn;
}

// Several requests can 401 at the same moment; they share one refresh call.
let refreshing: Promise<string | null> | null = null;

/** Gets a new access token from the refresh cookie. Returns it (and stores it on the session), or null. */
export async function refreshAccessToken(): Promise<string | null> {
  refreshing ??= (async () => {
    try {
      const res = await fetch(`${API_BASE}/auth/refresh`, { method: 'POST', credentials: 'include' });
      if (!res.ok) return null;
      const { accessToken } = (await res.json()) as { accessToken: string };
      authStore.setToken(accessToken);
      return accessToken;
    } catch {
      return null;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

async function send(method: string, path: string, o: RequestOptions): Promise<Response> {
  const token = authStore.token();
  const init: RequestInit = {
    method,
    credentials: 'include',
    headers: {
      ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...o.headers,
    },
  };
  if (o.body !== undefined) init.body = JSON.stringify(o.body);
  if (o.signal) init.signal = o.signal;
  return fetch(`${API_BASE}${path}`, init);
}

async function toError(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as { error?: { code: string; message: string; details?: Record<string, unknown> } };
    if (body.error) return new ApiError(res.status, body.error.code, body.error.message, body.error.details);
  } catch {
    // not JSON (proxy error page, network) — fall through
  }
  return new ApiError(res.status, 'INTERNAL', `Request failed (${res.status})`);
}

export async function request<T>(method: string, path: string, o: RequestOptions = {}): Promise<T> {
  let res = await send(method, path, o);
  if (res.status === 401 && !o.noRefresh) {
    if (await refreshAccessToken()) res = await send(method, path, o);
    else {
      authStore.clear();
      onSessionExpired();
      throw await toError(res);
    }
  }
  if (!res.ok) throw await toError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  get: <T>(path: string, o?: RequestOptions) => request<T>('GET', path, o),
  post: <T>(path: string, body?: unknown, o: RequestOptions = {}) =>
    request<T>('POST', path, { ...o, body: body ?? {} }),
  patch: <T>(path: string, body?: unknown, o: RequestOptions = {}) =>
    request<T>('PATCH', path, { ...o, body: body ?? {} }),
  put: <T>(path: string, body?: unknown, o: RequestOptions = {}) => request<T>('PUT', path, { ...o, body: body ?? {} }),
  delete: <T>(path: string, o?: RequestOptions) => request<T>('DELETE', path, o),
};

/** A fresh Idempotency-Key for one user action (reuse the same key when retrying that action). */
export const newIdempotencyKey = (): string => crypto.randomUUID();
