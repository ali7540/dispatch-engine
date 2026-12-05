// T23 AC3 (token never in web storage) and route guards (AC2's redirect rules, without a browser).
import { render, screen } from '@testing-library/react';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { login, logout } from '../src/lib/auth.ts';
import { authStore } from '../src/lib/auth-store.ts';
import { routes } from '../src/app/router.tsx';
import { USER, mockFetch } from './helpers.ts';

afterEach(() => vi.unstubAllGlobals());

describe('session storage (AC3)', () => {
  it("regression: E010 web storage globals are jsdom's Storage, not Node 26's built-in", () => {
    expect(localStorage, 'Node webstorage shadowed jsdom localStorage').toBeInstanceOf(window.Storage);
    expect(sessionStorage).toBeInstanceOf(window.Storage);
  });

  it('login keeps the access token in memory only: localStorage, sessionStorage and cookies stay empty', async () => {
    mockFetch(({ path }) =>
      path === '/api/v1/auth/login'
        ? { status: 200, body: { user: USER.customer, accessToken: 'secret-access-token' } }
        : { status: 204 },
    );
    await login({ email: USER.customer.email, password: 'whatever-123' });
    expect(authStore.token()).toBe('secret-access-token');
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(document.cookie).not.toContain('secret-access-token');
    await logout();
    expect(authStore.get()).toBeNull();
  });
});

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}

describe('role guards', () => {
  it('signed out → /login', async () => {
    authStore.markReady();
    const router = renderAt('/ops');
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
  });

  it('wrong role → redirected to their own area', async () => {
    authStore.set({ user: USER.customer, accessToken: 't' });
    const router = renderAt('/ops/orders');
    expect(await screen.findByRole('heading', { name: 'Restaurants' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/customer');
  });

  it('right role → the page renders', async () => {
    authStore.set({ user: USER.ops, accessToken: 't' });
    renderAt('/ops/orders');
    expect(await screen.findByRole('heading', { name: 'Orders' })).toBeInTheDocument();
  });

  it('/ sends a signed-in user to their home', async () => {
    authStore.set({ user: USER.ops, accessToken: 't' });
    const router = renderAt('/');
    expect(await screen.findByRole('heading', { name: 'Live map' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/ops');
  });
});
