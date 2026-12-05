// T23 AC1: the API client refreshes once after a 401, then gives up and logs out.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, setOnSessionExpired } from '../src/lib/api-client.ts';
import { authStore } from '../src/lib/auth-store.ts';
import { USER, mockFetch } from './helpers.ts';

afterEach(() => vi.unstubAllGlobals());

describe('apiClient', () => {
  it('sends the access token and returns JSON', async () => {
    authStore.set({ user: USER.customer, accessToken: 'tok-1' });
    const { calls } = mockFetch(({ path }) =>
      path === '/api/v1/me' ? { status: 200, body: { user: USER.customer } } : undefined,
    );
    await expect(api.get('/me')).resolves.toEqual({ user: USER.customer });
    expect(calls[0]!.headers['authorization']).toBe('Bearer tok-1');
  });

  it('on 401 refreshes once and retries with the new token', async () => {
    authStore.set({ user: USER.customer, accessToken: 'old' });
    const { calls } = mockFetch(({ path, headers }) => {
      if (path === '/api/v1/auth/refresh') return { status: 200, body: { accessToken: 'new' } };
      if (path === '/api/v1/orders/mine')
        return headers['authorization'] === 'Bearer new'
          ? { status: 200, body: { items: [] } }
          : { status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'expired' } } };
      return undefined;
    });
    await expect(api.get('/orders/mine')).resolves.toEqual({ items: [] });
    expect(calls.map((c) => c.path)).toEqual(['/api/v1/orders/mine', '/api/v1/auth/refresh', '/api/v1/orders/mine']);
    expect(authStore.token()).toBe('new');
  });

  it('if the refresh fails: clears the session, calls onSessionExpired, throws — and does not loop', async () => {
    authStore.set({ user: USER.customer, accessToken: 'old' });
    const expired = vi.fn();
    setOnSessionExpired(expired);
    const { calls } = mockFetch(({ path }) =>
      path === '/api/v1/auth/refresh'
        ? { status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'refresh revoked' } } }
        : { status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'Session expired' } } },
    );
    await expect(api.get('/me')).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
    expect(calls).toHaveLength(2); // the call + one refresh, never a second retry
    expect(authStore.get()).toBeNull();
    expect(expired).toHaveBeenCalledOnce();
  });

  it('concurrent 401s share ONE refresh call', async () => {
    authStore.set({ user: USER.customer, accessToken: 'old' });
    const { calls } = mockFetch(({ path, headers }) => {
      if (path === '/api/v1/auth/refresh') return { status: 200, body: { accessToken: 'new' } };
      return headers['authorization'] === 'Bearer new'
        ? { status: 200, body: { ok: true } }
        : { status: 401, body: {} };
    });
    await Promise.all([api.get('/a'), api.get('/b'), api.get('/c')]);
    expect(calls.filter((c) => c.path.endsWith('/auth/refresh'))).toHaveLength(1);
  });

  it('maps the error envelope to ApiError with the server message and details', async () => {
    authStore.set({ user: USER.customer, accessToken: 't' });
    mockFetch(() => ({
      status: 409,
      body: {
        error: { code: 'INVALID_TRANSITION', message: 'Order cannot be cancelled now', details: { from: 'ASSIGNED' } },
      },
    }));
    const err = await api.post('/orders/x/cancel').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({
      status: 409,
      code: 'INVALID_TRANSITION',
      message: 'Order cannot be cancelled now',
      details: { from: 'ASSIGNED' },
    });
  });

  it('a non-JSON error (proxy page) still becomes an ApiError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>Bad gateway</html>', { status: 502 })),
    );
    await expect(api.get('/x')).rejects.toMatchObject({ status: 502, code: 'INTERNAL' });
  });
});
