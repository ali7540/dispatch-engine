// Sign in / out and session bootstrap. Pages call these; they keep the auth store and socket in step.
import type { AuthResponse, LoginRequest, MeResponse, RegisterRequest, Role } from '@de/shared';
import { API_BASE, api, refreshAccessToken } from './api-client.ts';
import { authStore } from './auth-store.ts';
import { closeSocket } from './socket.ts';

export async function login(input: LoginRequest): Promise<AuthResponse> {
  const res = await api.post<AuthResponse>('/auth/login', input, { noRefresh: true });
  authStore.set({ user: res.user, accessToken: res.accessToken });
  return res;
}

export async function register(input: RegisterRequest): Promise<AuthResponse> {
  const res = await api.post<AuthResponse>('/auth/register', input, { noRefresh: true });
  authStore.set({ user: res.user, accessToken: res.accessToken });
  return res;
}

export async function logout(): Promise<void> {
  try {
    await api.post('/auth/logout', {}, { noRefresh: true });
  } finally {
    closeSocket();
    authStore.clear();
  }
}

/** On page load: if the refresh cookie is still valid, restore the session without asking for a password. */
export async function bootstrapSession(): Promise<void> {
  const accessToken = await refreshAccessToken();
  if (!accessToken) return authStore.markReady();
  try {
    const res = await fetch(`${API_BASE}/me`, {
      headers: { authorization: `Bearer ${accessToken}` },
      credentials: 'include',
    });
    if (!res.ok) return authStore.markReady();
    const { user } = (await res.json()) as MeResponse;
    authStore.set({ user, accessToken });
  } catch {
    authStore.markReady();
  }
}

/** Where each role lands after login. */
export const HOME_FOR_ROLE: Record<Role, string> = {
  customer: '/customer',
  restaurant: '/restaurant',
  rider: '/rider',
  ops: '/ops',
};
